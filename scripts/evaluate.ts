/**
 * scripts/evaluate.ts — Benchmark headless AI bằng đối thủ cố định, seed cố định.
 *
 * Cách chạy:
 *   npx tsx scripts/evaluate.ts --brain reports/checkpoints/base-s1/gen-150.json
 *   npx tsx scripts/evaluate.ts --brain champ.json --legacy reports/legacy/old-champ.json --matches 200
 *
 * Kết quả: bảng ASCII + JSON reports/eval-<timestamp>.json.
 * Mọi contestant đấu vòng tròn (round-robin) với nhau và với 4 đối thủ cố định:
 *   instinct (instinctBrain), turret (đứng ngắm+bắn), chaser (đuổi rồi bắn), random.
 * Mỗi cặp đấu `--matches` trận (mặc định 200) trên cùng bộ scenario seed cố định.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  EVAL_MATCHES_DEFAULT,
  EVAL_SEED_DEFAULT,
  FIXED_OPPONENT_NAMES,
  brainFingerprint,
  brainFromObject,
  formatReportTable,
  formatVsTable,
  makeFixedOpponents,
  neuralContestant,
  runRoundRobin,
  type Contestant,
  type LoadedBrain,
} from './lib/evalCore.ts';

interface CliOptions {
  brains: string[];
  legacyFiles: string[];
  legacyDir: string;
  noLegacy: boolean;
  matches: number;
  seed: number;
  outDir: string;
  outFile: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    brains: [],
    legacyFiles: [],
    legacyDir: 'reports/legacy',
    noLegacy: false,
    matches: EVAL_MATCHES_DEFAULT,
    seed: EVAL_SEED_DEFAULT,
    outDir: 'reports',
    outFile: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Thiếu giá trị cho ${arg}`);
      return argv[i];
    };
    if (arg === '--brain' || arg === '--champion') opts.brains.push(next());
    else if (arg === '--legacy') opts.legacyFiles.push(next());
    else if (arg === '--legacy-dir') opts.legacyDir = next();
    else if (arg === '--no-legacy') opts.noLegacy = true;
    else if (arg === '--matches' || arg === '-n') opts.matches = Number(next());
    else if (arg === '--seed') opts.seed = Number(next());
    else if (arg === '--out-dir') opts.outDir = next();
    else if (arg === '--out') opts.outFile = next();
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: tsx scripts/evaluate.ts [--brain file.json]... [--legacy file.json]... ' +
          '[--legacy-dir dir] [--no-legacy] [--matches 200] [--seed 20261227] [--out-dir reports]'
      );
      process.exit(0);
    } else {
      throw new Error(`Tham số không hỗ trợ: ${arg}`);
    }
  }
  if (!Number.isFinite(opts.matches) || opts.matches < 1) throw new Error('--matches phải >= 1');
  if (!Number.isFinite(opts.seed)) throw new Error('--seed không hợp lệ');
  opts.matches = Math.floor(opts.matches);
  opts.seed = Math.floor(opts.seed) >>> 0;
  if (opts.matches < 200) {
    console.warn(`[evaluate] Cảnh báo: --matches=${opts.matches} < 200 (benchmark chuẩn dùng >= 200).`);
  }
  return opts;
}

function loadBrainFile(filePath: string, kind: LoadedBrain['kind'] = 'neural'): LoadedBrain {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
  const baseName = path.basename(filePath).replace(/\.json$/i, '');
  const meta = raw as { name?: unknown; label?: unknown; generation?: unknown } | null;
  if (meta && typeof meta === 'object' && typeof meta.name !== 'string' && typeof meta.label === 'string' && meta.label.trim()) {
    const genSuffix = typeof meta.generation === 'number' ? `-g${meta.generation}` : '';
    return brainFromObject({ ...(meta as Record<string, unknown>), name: `${meta.label.trim()}${genSuffix}` }, baseName, { kind });
  }
  return brainFromObject(raw, baseName, { kind });
}

function collectLegacyBrains(opts: CliOptions): LoadedBrain[] {
  const out: LoadedBrain[] = [];
  if (opts.noLegacy) return out;

  for (const file of opts.legacyFiles) {
    try {
      out.push(loadBrainFile(file, 'legacy'));
    } catch (err) {
      console.warn(`[evaluate] Bỏ qua legacy ${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (opts.legacyDir && fs.existsSync(opts.legacyDir) && fs.statSync(opts.legacyDir).isDirectory()) {
    for (const name of fs.readdirSync(opts.legacyDir).sort()) {
      if (!name.toLowerCase().endsWith('.json')) continue;
      const file = path.join(opts.legacyDir, name);
      if (opts.legacyFiles.includes(file)) continue;
      try {
        out.push(loadBrainFile(file, 'legacy'));
      } catch (err) {
        console.warn(`[evaluate] Bỏ qua legacy ${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Nếu script được nhúng vào môi trường có localStorage (hoặc test mock), nạp champion đã lưu.
  const g = globalThis as typeof globalThis & { localStorage?: { getItem(key: string): string | null } };
  if (g.localStorage) {
    try {
      const raw = g.localStorage.getItem('mr_thank_ai_brain_v2');
      if (raw) {
        const loaded = brainFromObject(JSON.parse(raw), 'legacy-localStorage', { kind: 'legacy' });
        out.push(loaded);
      }
    } catch (err) {
      console.warn('[evaluate] Bỏ qua legacy localStorage:', err instanceof Error ? err.message : String(err));
    }
  }
  return out;
}

function makeCandidate(filePath: string): LoadedBrain {
  return loadBrainFile(filePath, 'neural');
}

function uniqueName(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}#${i}`)) i += 1;
  return `${base}#${i}`;
}

function formatTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

export function buildParticipantsForCli(opts: CliOptions): Contestant[] {
  const loaded: LoadedBrain[] = [];
  for (const file of opts.brains) loaded.push(makeCandidate(file));
  if (loaded.length === 0) console.warn('[evaluate] Không có --brain: chỉ đánh giá các đối thủ cố định.');
  for (const legacy of collectLegacyBrains(opts)) loaded.push(legacy);

  const usedNames = new Set<string>();
  const usedFingerprints = new Set<string>();
  const contestants: Contestant[] = [];
  for (const entry of loaded) {
    const fp = `${entry.brain.weights.length}:${brainFingerprint(entry.brain)}`;
    if (usedFingerprints.has(fp)) {
      console.warn(`[evaluate] Bỏ qua brain trùng trọng số: ${entry.name}`);
      continue;
    }
    usedFingerprints.add(fp);
    const name = uniqueName(entry.name, usedNames);
    usedNames.add(name);
    contestants.push(
      neuralContestant(name, entry.brain, { fixed: false, kind: entry.kind === 'legacy' ? 'legacy' : 'neural' })
    );
  }
  for (const fixed of makeFixedOpponents(true)) {
    const name = uniqueName(fixed.name, usedNames);
    usedNames.add(name);
    contestants.push({ ...fixed, name, fixed: true });
  }
  return contestants;
}

function main() {
  const startedAt = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const contestants = buildParticipantsForCli(opts);
  const report = runRoundRobin(contestants, { matches: opts.matches, seed: opts.seed });
  report.timestamp = new Date().toISOString();

  console.log(
    `\n[evaluate] ${report.totalMatches} trận | ${report.participants.length} đối thủ | ` +
      `${opts.matches} trận/cặp | seed=${opts.seed} | ${EVAL_MATCHES_DEFAULT === 200 ? 'chuẩn >=200' : ''}`
  );
  console.log('\n' + formatReportTable(report, [...FIXED_OPPONENT_NAMES]));
  console.log('\nTỉ lệ thắng theo từng đối thủ cố định:');
  console.log(formatVsTable(report, [...FIXED_OPPONENT_NAMES]));
  console.log(
    '\nGhi chú: cột * = đối thủ cố định. Win% tính trên mọi trận (hoà chia nửa cho Elo). ' +
      'Passive/M, Orbit/M = tick/trận; chưa tính ân hạn (passiveTicks thô).'
  );

  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = opts.outFile
    ? path.resolve(opts.outFile)
    : path.join(outDir, `eval-${formatTimestamp(new Date(report.timestamp))}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const payload = {
    format: 'tank-ai-eval-v1',
    ...report,
    args: {
      brains: opts.brains,
      legacyFiles: opts.legacyFiles,
      legacyDir: opts.legacyDir,
      noLegacy: opts.noLegacy,
      matches: opts.matches,
      seed: opts.seed,
    },
    fixedOpponents: [...FIXED_OPPONENT_NAMES],
    elapsedSec: Math.round(((Date.now() - startedAt) / 1000) * 100) / 100,
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2));
  console.log(`\nĐã lưu báo cáo: ${outFile} (${payload.elapsedSec}s)`);
}

main();

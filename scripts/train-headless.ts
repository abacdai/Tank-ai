/**
 * scripts/train-headless.ts — Chạy Trainer không giao diện, lưu checkpoint & log số liệu.
 *
 * Cách chạy:
 *   npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label base-s1
 *   npx tsx scripts/train-headless.ts --gens 150 --seed 1337 --label patch-s1 --patch-v2 on --eval-every 10
 *
 * Mỗi 10 thế hệ:
 *  - log lastBest, lastAvg, killRate, winRate
 *  - trung bình top 8 của orbitTicks, passiveTicks, shotsFired, hitsLanded, stillTicks
 *  - lưu checkpoint brain vào reports/checkpoints/<label>/gen-NNN.json
 *  - nếu --eval-every N > 0 và champion đổi: đánh giá champion trước instinctBrain (N trận cố định)
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { Trainer, type Agent } from '../src/ai/trainer.js';
import { instinctBrain } from '../src/ai/brain.js';
import {
  EVAL_MATCHES_DEFAULT,
  EVAL_SEED_DEFAULT,
  brainFingerprint,
  evaluateVersus,
  makeFixedOpponents,
  mulberry32,
  neuralContestant,
} from './lib/evalCore.ts';

interface HeadlessConfig {
  gens: number;
  seed: number;
  label: string;
  outDir: string;
  popSize: number;
  evalEvery: number;
  evalMatches: number;
  evalSeed: number;
  checkpointEvery: number;
  quiet: boolean;
  patchV2?: boolean;
  hybridAssist?: boolean;
  hybridMode?: string;
  netV2?: boolean;
  strictBasics?: boolean;
  episodes?: number;
}

interface Top8Metrics {
  orbitTicks: number;
  passiveTicks: number;
  shotsFired: number;
  hitsLanded: number;
  stillTicks: number;
}

const ZERO_TOP8: Top8Metrics = {
  orbitTicks: 0,
  passiveTicks: 0,
  shotsFired: 0,
  hitsLanded: 0,
  stillTicks: 0,
};

type LooseStats = Agent['stats'] & { passiveTicks?: number };
type LooseTrainer = Trainer & {
  evolve(p: unknown): void;
  lastTop8Metrics?: Top8Metrics;
};

/** Ghi đè evolve để chụp top 8 NGAY TRƯỚC khi Trainer thay quần thể bằng thế hệ kế tiếp. */
class InstrumentedTrainer extends Trainer {
  lastTop8Metrics: Top8Metrics = { ...ZERO_TOP8 };

  evolve(p: unknown): void {
    const top8 = [...this.agents].sort((a, b) => b.fitness - a.fitness).slice(0, Math.min(8, this.agents.length));
    const n = Math.max(1, top8.length);
    const sum = { ...ZERO_TOP8 };
    for (const a of top8) {
      const s = a.stats as LooseStats;
      sum.orbitTicks += s.orbitTicks ?? 0;
      sum.passiveTicks += s.passiveTicks ?? 0;
      sum.shotsFired += s.shotsFired ?? 0;
      sum.hitsLanded += s.hitsLanded ?? 0;
      sum.stillTicks += s.stillTicks ?? 0;
    }
    this.lastTop8Metrics = {
      orbitTicks: sum.orbitTicks / n,
      passiveTicks: sum.passiveTicks / n,
      shotsFired: sum.shotsFired / n,
      hitsLanded: sum.hitsLanded / n,
      stillTicks: sum.stillTicks / n,
    };
    (Trainer.prototype as unknown as { evolve(this: Trainer, p: unknown): void }).evolve.call(this, p);
  }
}

function parseBool(raw: string, name: string): boolean {
  const v = raw.trim().toLowerCase();
  if (['on', 'true', '1', 'yes', 'bat'].includes(v)) return true;
  if (['off', 'false', '0', 'no', 'tat'].includes(v)) return false;
  throw new Error(`${name} cần on/off (nhận: ${raw})`);
}

function parseArgs(argv: string[]): HeadlessConfig {
  const cfg: HeadlessConfig = {
    gens: 150,
    seed: 1337,
    label: '',
    outDir: 'reports/checkpoints',
    popSize: 128,
    evalEvery: 10,
    evalMatches: EVAL_MATCHES_DEFAULT,
    evalSeed: EVAL_SEED_DEFAULT,
    checkpointEvery: 10,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`Thiếu giá trị cho ${arg}`);
      return argv[i];
    };
    if (arg === '--gens') cfg.gens = Math.max(1, Math.floor(Number(next())));
    else if (arg === '--seed') cfg.seed = Math.floor(Number(next())) >>> 0;
    else if (arg === '--label') cfg.label = next().trim();
    else if (arg === '--out') cfg.outDir = next();
    else if (arg === '--pop-size') cfg.popSize = Math.max(8, Math.floor(Number(next())));
    else if (arg === '--eval-every') cfg.evalEvery = Math.max(0, Math.floor(Number(next())));
    else if (arg === '--eval-matches') cfg.evalMatches = Math.max(1, Math.floor(Number(next())));
    else if (arg === '--eval-seed') cfg.evalSeed = Math.floor(Number(next())) >>> 0;
    else if (arg === '--checkpoint-every') cfg.checkpointEvery = Math.max(1, Math.floor(Number(next())));
    else if (arg === '--quiet') cfg.quiet = true;
    else if (arg === '--patch-v2') cfg.patchV2 = parseBool(next(), '--patch-v2');
    else if (arg === '--hybrid-assist') cfg.hybridAssist = parseBool(next(), '--hybrid-assist');
    else if (arg === '--hybrid-mode') cfg.hybridMode = next().trim().toLowerCase();
    else if (arg === '--net-v2') cfg.netV2 = parseBool(next(), '--net-v2');
    else if (arg === '--strict-basics') cfg.strictBasics = parseBool(next(), '--strict-basics');
    else if (arg === '--episodes') cfg.episodes = Math.max(1, Math.floor(Number(next())));
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: tsx scripts/train-headless.ts [--gens 150] [--seed 1337] [--label name] [--out reports/checkpoints]\n' +
          '  [--pop-size 128] [--eval-every 10] [--eval-matches 200] [--eval-seed 20261227]\n' +
          '  [--checkpoint-every 10] [--patch-v2 on|off] [--hybrid-assist on|off] [--hybrid-mode override|observe|both|off]\n' +
          '  [--net-v2 on|off] (NET_V2: mạng [input,48,24,4], input 33/40 theo chế độ hybrid)\n' +
          '  [--strict-basics on|off] (Cơ bản khắt khe: map 1 hướng bắn trúng, 5 viên/lượt, 6 bản sao phải 5/5 mới qua map)\n' +
          '  [--episodes N] [--quiet]'
      );
      process.exit(0);
    } else {
      throw new Error(`Tham số không hỗ trợ: ${arg}`);
    }
  }
  if (!Number.isFinite(cfg.gens) || !Number.isFinite(cfg.seed)) throw new Error('--gens/--seed không hợp lệ');
  if (!cfg.label) {
    const flagTag =
      cfg.patchV2 === undefined
        ? 'default'
        : [cfg.patchV2 ? 'p2' : 'legacy', cfg.hybridAssist ? `hyb-${cfg.hybridMode ?? 'override'}` : '', cfg.netV2 ? 'net2' : '', cfg.strictBasics ? 'strict' : '']
            .filter(Boolean)
            .join('-');
    cfg.label = `s${cfg.seed}-${flagTag}`;
  }
  return cfg;
}

function round(v: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function main() {
  const cfg = parseArgs(process.argv.slice(2));
  const startedAt = Date.now();

  // Seed toàn bộ Math.random để mỗi lần chạy tái lập được (Trainer + generateMaze đều dùng Math.random).
  Math.random = mulberry32(cfg.seed);

  const trainerOptions: Record<string, unknown> = {
    popSize: cfg.popSize,
    resume: false,
    instinct: true,
    profileName: cfg.label,
    onSave: () => {},
  };
  if (cfg.patchV2 !== undefined) trainerOptions.patchV2 = cfg.patchV2;
  if (cfg.hybridAssist !== undefined) trainerOptions.hybridAssist = cfg.hybridAssist;
  if (cfg.hybridMode !== undefined) trainerOptions.hybridMode = cfg.hybridMode;
  if (cfg.netV2 !== undefined) trainerOptions.netV2 = cfg.netV2;
  if (cfg.strictBasics !== undefined) trainerOptions.strictBasics = cfg.strictBasics;
  if (cfg.episodes !== undefined) trainerOptions.episodes = cfg.episodes;

  const trainer = new InstrumentedTrainer(trainerOptions as unknown as ConstructorParameters<typeof Trainer>[0]);
  const looseTrainer = trainer as unknown as LooseTrainer;

  if (cfg.quiet) {
    const origLog = console.log;
    console.log = (...args: unknown[]) => {
      const first = typeof args[0] === 'string' ? args[0] : '';
      if (first.startsWith('[') && !first.startsWith('[headless') && !first.startsWith('[eval]')) return;
      origLog(...args);
    };
  }

  const runDir = path.resolve(cfg.outDir, cfg.label);
  fs.mkdirSync(runDir, { recursive: true });
  const summaryPath = path.join(runDir, 'summary.json');

  const summary = {
    format: 'tank-ai-train-headless-v1',
    config: cfg,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: null as string | null,
    elapsedSec: 0,
    msPerGen: 0,
    metricsLog: [] as Array<Record<string, unknown>>,
    evalLog: [] as Array<Record<string, unknown>>,
    checkpoints: [] as string[],
    final: null as Record<string, unknown> | null,
  };
  const flushSummary = () => {
    summary.elapsedSec = round((Date.now() - startedAt) / 1000, 2);
    const done = Math.max(1, summary.metricsLog.length ? Number(summary.metricsLog[summary.metricsLog.length - 1].generation) : 0);
    summary.msPerGen = summary.metricsLog.length ? round(summary.elapsedSec * 1000 / done, 1) : 0;
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  };

  const instinctOpponent = makeFixedOpponents(true)[0];
  let lastEvalFp: string | null = null;
  let completed = 0;
  let nextLog = 1;

  console.log(
    `[headless] label=${cfg.label} gens=${cfg.gens} seed=${cfg.seed} evalEvery=${cfg.evalEvery} ` +
      `flags=${JSON.stringify({
        patchV2: cfg.patchV2,
        hybridAssist: cfg.hybridAssist,
        hybridMode: cfg.hybridMode,
        netV2: cfg.netV2,
        strictBasics: cfg.strictBasics,
        episodes: cfg.episodes,
      })}`
  );

  while (completed < cfg.gens) {
    let done = false;
    while (!done) done = trainer.update();
    completed = trainer.generation - 1;

    const metrics = trainer.lastMetrics;
    const top8 = looseTrainer.lastTop8Metrics ?? { ...ZERO_TOP8 };
    const genElapsedSec = (Date.now() - startedAt) / 1000;
    const genEntry = {
      generation: completed,
      stage: trainer.stage,
      level: trainer.level,
      strictMapIndex: trainer.strictBasics && trainer.level === 0 ? trainer.strictMapIndex : null,
      episodes: trainer.episodes,
      lastBest: round(trainer.lastBest, 1),
      lastAvg: round(trainer.lastAvg, 1),
      killRate: round(metrics.killRate, 3),
      winRate: round(metrics.winRate, 3),
      top8: {
        orbitTicks: round(top8.orbitTicks, 1),
        passiveTicks: round(top8.passiveTicks, 1),
        shotsFired: round(top8.shotsFired, 1),
        hitsLanded: round(top8.hitsLanded, 1),
        stillTicks: round(top8.stillTicks, 1),
      },
      elapsedSec: round(genElapsedSec, 2),
    };

    const shouldLog = completed % 10 === 0 || completed === cfg.gens;
    if (shouldLog) {
      summary.metricsLog.push(genEntry);
      nextLog += 1;
      void nextLog;
      console.log(
        `[headless] gen ${String(completed).padStart(3, '0')} (${trainer.stage}) ` +
          `best=${genEntry.lastBest} avg=${genEntry.lastAvg} killRate=${genEntry.killRate} winRate=${genEntry.winRate} ` +
          `top8{orbit=${genEntry.top8.orbitTicks} passive=${genEntry.top8.passiveTicks} ` +
          `shots=${genEntry.top8.shotsFired} hits=${genEntry.top8.hitsLanded} still=${genEntry.top8.stillTicks}} ` +
          `t=${genElapsedSec.toFixed(1)}s`
      );
    }

    const shouldCheckpoint = completed % cfg.checkpointEvery === 0 || completed === cfg.gens;
    const checkpointName = `gen-${String(completed).padStart(3, '0')}.json`;
    if (shouldCheckpoint) {
      const champion = trainer.champion;
      const brainData = champion
        ? { ...champion.toJSON(), generation: completed, fitness: Math.round(trainer.lastBest), level: trainer.level }
        : null;
      const checkpoint = {
        format: 'tank-ai-checkpoint-v1',
        ...brainData,
        stage: trainer.stage,
        seed: cfg.seed,
        label: cfg.label,
        flags: {
          patchV2: cfg.patchV2,
          hybridAssist: cfg.hybridAssist,
          hybridMode: cfg.hybridMode,
          netV2: cfg.netV2,
          strictBasics: cfg.strictBasics,
          episodes: cfg.episodes,
        },
        metrics: genEntry,
        savedAt: new Date().toISOString(),
      };
      const ckptPath = path.join(runDir, checkpointName);
      fs.writeFileSync(ckptPath, JSON.stringify(checkpoint, null, 2));
      summary.checkpoints.push(checkpointName);
    }

    // Đánh giá champion mới (nếu có) trước instinctBrain theo lịch --eval-every.
    const champion = trainer.champion;
    if (champion) {
      const fp = brainFingerprint(champion);
      const isEvalTick = cfg.evalEvery > 0 && completed % cfg.evalEvery === 0;
      const isFinalTick = completed === cfg.gens;
      if (cfg.evalEvery > 0 && (isEvalTick || isFinalTick) && fp !== lastEvalFp) {
        const evalStarted = Date.now();
        const result = evaluateVersus(
          neuralContestant('champion', champion, {
            fixed: false,
            hybridAssist: trainer.hybridAssist,
            hybridMode: trainer.hybridMode,
          }),
          instinctOpponent,
          { matches: cfg.evalMatches, seed: cfg.evalSeed }
        );
        lastEvalFp = fp;
        const cand = result.candidate;
        const evalEntry = {
          generation: completed,
          championFingerprint: fp,
          vs: 'instinct',
          matches: cand.matches,
          wins: cand.wins,
          draws: cand.draws,
          losses: cand.losses,
          winRate: round(cand.winRate, 4),
          scoreRate: round(cand.scoreRate, 4),
          killsPerMatch: round(cand.killsPerMatch, 3),
          hitRate: round(cand.hitRate, 4),
          passivePerMatch: round(cand.passivePerMatch, 2),
          orbitPerMatch: round(cand.orbitPerMatch, 2),
          avgLifetimeSec: round(cand.avgLifetimeSec, 2),
          evaWins: cand.wins,
          elo: cand.elo,
          evalSec: round((Date.now() - evalStarted) / 1000, 2),
        };
        summary.evalLog.push(evalEntry);
        console.log(
          `[eval] gen ${completed} champion=${fp} vs instinct: winRate=${(cand.winRate * 100).toFixed(1)}% ` +
            `(${cand.wins}W-${cand.losses}L-${cand.draws}D, ${cand.matches} trận) ` +
            `kills/M=${cand.killsPerMatch.toFixed(2)} hit%=${(cand.hitRate * 100).toFixed(1)} ` +
            `passive/M=${cand.passivePerMatch.toFixed(1)} orbit/M=${cand.orbitPerMatch.toFixed(1)} ` +
            `elo=${cand.elo} (${evalEntry.evalSec}s)`
        );
      } else if (cfg.evalEvery > 0 && isEvalTick) {
        console.log(`[eval] gen ${completed}: champion không đổi (${fp}), bỏ qua đánh giá lại.`);
      }
    }

    if (shouldCheckpoint) flushSummary();
  }

  const finalChampion = trainer.champion;
  summary.finishedAt = new Date().toISOString();
  summary.final = {
    generation: completed,
    stage: trainer.stage,
    level: trainer.level,
    strictMapIndex: trainer.strictBasics && trainer.level === 0 ? trainer.strictMapIndex : null,
    lastBest: round(trainer.lastBest, 1),
    lastAvg: round(trainer.lastAvg, 1),
    lastMetrics: trainer.lastMetrics,
    championFingerprint: finalChampion ? brainFingerprint(finalChampion) : null,
    totalElapsedSec: round((Date.now() - startedAt) / 1000, 2),
    msPerGen: round(((Date.now() - startedAt) / 1000) * 1000 / cfg.gens, 1),
  };
  flushSummary();
  console.log(
    `[headless] Xong ${cfg.gens} gen sau ${((Date.now() - startedAt) / 1000).toFixed(1)}s ` +
      `(${summary.final.msPerGen} ms/gen). Summary: ${summaryPath} | checkpoints: ${summary.checkpoints.length}`
  );
}

main();

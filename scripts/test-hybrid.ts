/**
 * scripts/test-hybrid.ts — Unit/integration test cho Phase 2 HYBRID_ASSIST:
 *  - mạng tổng quát nhiều lớp: forward/clone/crossover/mutation/JSON + lỗi rõ ràng
 *  - instinct gốc giữ nguyên (fingerprint), instinct mở rộng 40 input
 *  - resize/adapt kiến trúc input 33↔40 + từ chối kiến trúc khác rõ ràng
 *  - lưu trữ v3 + migrate v2 (cảnh báo 1 lần, ưu tiên v3, clear cả hai khóa)
 *  - observe 40 đặc trưng khớp trực tiếp dodgeAdvice/leadAim/fireSafety; 33 đầu giữ nguyên
 *  - decide override (né nguy hiểm, chặn bắn nguy hiểm, cho phép bắn đón) + chế độ observe/off
 *  - createPilot dùng feature 33..39 và override trên engine thật
 *  - Trainer chọn đúng kích thước mạng theo cờ hybrid
 *  - Cơ bản khắt khe (strictBasics): map 1 hướng bắn trúng, 5 viên/lượt, 6 bản sao phải 5/5 mới qua map
 * Chạy: npx tsx scripts/test-hybrid.ts  (hoặc npm run test:hybrid)
 */
import {
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_TTL,
  CELL,
  DT,
  TURN_SPEED,
  WALL_T,
  buildWalls,
  createTank,
} from '../src/game/engine.ts';
import type { BulletState, MazeData } from '../src/shared/gameTypes.ts';
import {
  BASE_INPUTS,
  DECISION_TICKS,
  HYBRID_INPUTS,
  LEGACY_STORAGE_KEY,
  NeuralNet,
  SIZES,
  STORAGE_KEY,
  STORAGE_VERSION,
  adaptBrainToSizes,
  clearBest,
  computeHybridSkills,
  createHybridSkills,
  createPilot,
  decide,
  exportBrain,
  importBrain,
  instinctBrain,
  loadBest,
  normalizeHybridMode,
  observe,
  resizeBrainInputs,
  resolveHybrid,
  resolveNetSizes,
  saveBest,
} from '../src/ai/brain.js';
import {
  HYBRID_DODGE_DANGER_MIN,
  HYBRID_FIRE_SAFETY_MIN,
  HYBRID_LEAD_CONFIDENCE_MIN,
  HYBRID_LEAD_ERROR_MAX,
} from '../src/ai/config.ts';
import { dodgeAdvice, fireSafety, leadAim } from '../src/ai/skills.ts';
import { PROFILES_STORAGE_KEY, loadProfiles, resolveTrainingStart } from '../src/ai/profiles.ts';
import {
  Trainer,
  STRICT_BASICS_BULLETS,
  STRICT_BASICS_MAPS,
  analyzeStrictBasicsMap,
  getStrictBasicsMap,
} from '../src/ai/trainer.js';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
}
function near(a: number, b: number, eps = 1e-6): boolean {
  return Math.abs(a - b) <= eps;
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
function expectThrow(fn: () => unknown, pattern: RegExp, msg: string): void {
  let err: unknown = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert(err instanceof Error, `${msg} (không throw)`);
  assert(pattern.test(err.message), `${msg} (message: ${err.message})`);
}
function captureWarns<T>(fn: () => T): { result: T; warnings: string[] } {
  const orig = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((a) => String(a)).join(' '));
  };
  try {
    return { result: fn(), warnings };
  } finally {
    console.warn = orig;
  }
}

function weightCount(sizes: number[]): number {
  let n = 0;
  for (let l = 1; l < sizes.length; l += 1) n += (sizes[l - 1] + 1) * sizes[l];
  return n;
}
function layerOffsets(sizes: number[]): number[] {
  const offs = new Array<number>(sizes.length).fill(0);
  let k = 0;
  for (let l = 1; l < sizes.length; l += 1) {
    offs[l] = k;
    k += (sizes[l - 1] + 1) * sizes[l];
  }
  return offs;
}
function blankNet(sizes: number[]): NeuralNet {
  return new NeuralNet(new Float32Array(weightCount(sizes)), sizes);
}
function makeArena(
  cols: number,
  rows: number,
  addWalls?: (hWalls: boolean[][], vWalls: boolean[][]) => void
): MazeData {
  const hWalls = Array.from({ length: rows + 1 }, (_, r) =>
    Array.from({ length: cols }, () => r === 0 || r === rows)
  );
  const vWalls = Array.from({ length: rows }, () =>
    Array.from({ length: cols + 1 }, (_, c) => c === 0 || c === cols)
  );
  addWalls?.(hWalls, vWalls);
  const walls = buildWalls(cols, rows, hWalls, vWalls);
  return {
    cols,
    rows,
    cellSize: CELL,
    wallThickness: WALL_T,
    width: cols * CELL,
    height: rows * CELL,
    hWalls,
    vWalls,
    walls,
    theme: 'classic',
  };
}
function makeBullet(
  ownerId: string,
  x: number,
  y: number,
  vx: number,
  vy: number,
  extra: Partial<BulletState> = {}
): BulletState {
  return {
    id: extra.id ?? 'b_test',
    ownerId,
    color: 'cobalt',
    kind: 'standard',
    x,
    y,
    vx,
    vy,
    radius: BULLET_RADIUS,
    ttl: BULLET_TTL,
    maxTtl: BULLET_TTL,
    bounces: 0,
    selfGrace: 0,
    ...extra,
  };
}
function stubBrain(out: number[]): NeuralNet {
  return { forward: () => Float32Array.from(out) } as unknown as NeuralNet;
}

class MockStorage {
  map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
}

interface GlobalWithStorage {
  localStorage?: MockStorage | undefined;
}
const g = globalThis as unknown as GlobalWithStorage;
const hadLocalStorage = 'localStorage' in globalThis;
const originalLocalStorage = g.localStorage;

/* ───────────── 1. Mạng tổng quát nhiều lớp ───────────── */

function testGenericNet(): void {
  // forward tay cho mạng [3,2,2]
  const sizes = [3, 2, 2];
  const w = Float32Array.from([
    0.1, 0.2, -0.3, 0.4, 0.5, 0.6, -0.7, 0.8, -0.1, 0.25, 0.35, 0.45, -0.55, 0.65,
  ]);
  const net = new NeuralNet(w, sizes);
  assert(net.sizes.length === 3 && net.output.length === 2 && net.hidden.length === 2, 'net buffers');
  const inp = Float32Array.from([0.5, -0.25, 0.75]);
  const out = net.forward(inp);
  const h0 = Math.tanh(0.1 + 0.2 * 0.5 - 0.3 * -0.25 + 0.4 * 0.75);
  const h1 = Math.tanh(0.5 + 0.6 * 0.5 - 0.7 * -0.25 + 0.8 * 0.75);
  const o0 = Math.tanh(-0.1 + 0.25 * h0 + 0.35 * h1);
  const o1 = Math.tanh(0.45 - 0.55 * h0 + 0.65 * h1);
  assert(near(out[0], o0, 1e-6) && near(out[1], o1, 1e-6), `forward tay sai: ${out[0]}/${o0}, ${out[1]}/${o1}`);

  // mạng nhiều lớp ẩn [40,48,24,4]
  const deep = new NeuralNet(null, [40, 48, 24, 4]);
  assert(deep.sizes.join('-') === '40-48-24-4' && deep.output.length === 4, 'deep sizes');
  const deepOut = deep.forward(new Float32Array(40).fill(0.01));
  assert(deepOut.length === 4 && [...deepOut].every((v) => Number.isFinite(v) && Math.abs(v) <= 1), 'deep forward');

  // clone độc lập, cloneMutated thay trọng số
  const cl = net.clone();
  assert(cl !== net && cl.weights !== net.weights && cl.weights.every((v, i) => v === net.weights[i]), 'clone');
  cl.weights[0] = 5;
  assert(net.weights[0] !== 5, 'clone phải độc lập');
  const mut = net.cloneMutated(1, 0.25);
  assert(mut.sizes.join('-') === net.sizes.join('-') && mut.weights.some((v, i) => v !== net.weights[i]), 'cloneMutated');

  // crossover: Math.random cố định chọn toàn bộ nơ-ron từ 1 phía
  const other = new NeuralNet(Float32Array.from(w.map((v) => v + 1)), sizes);
  const origRandom = Math.random;
  try {
    Math.random = () => 0;
    const fromOther = net.crossover(other);
    assert(fromOther.weights.every((v, i) => v === other.weights[i]), 'crossover (<0.5) phải lấy other');
    Math.random = () => 0.99;
    const fromSelf = net.crossover(other);
    assert(fromSelf.weights.every((v, i) => v === net.weights[i]), 'crossover (>=0.5) phải lấy self');
  } finally {
    Math.random = origRandom;
  }
  expectThrow(
    () => net.crossover(new NeuralNet(null, [3, 3, 2])),
    /khác kiến trúc/i,
    'crossover khác sizes phải báo lỗi rõ'
  );

  // toJSON/fromJSON roundtrip (output 4) + giữ sizes
  const ser = new NeuralNet(Float32Array.from(new Array(weightCount([4, 3, 4])).fill(0).map((_, i) => (i % 7) * 0.125 - 0.25)), [4, 3, 4]);
  const data = ser.toJSON();
  assert(data.sizes.join('-') === '4-3-4' && data.weights.length === weightCount([4, 3, 4]), 'toJSON');
  const restored = NeuralNet.fromJSON(JSON.stringify(data));
  assert(restored.sizes.join('-') === '4-3-4', 'fromJSON sizes');
  const serOut = ser.forward(Float32Array.from([0.1, -0.2, 0.3, -0.4]));
  const resOut = restored.forward(Float32Array.from([0.1, -0.2, 0.3, -0.4]));
  assert([...serOut].every((v, i) => near(v, resOut[i], 1e-5)), 'fromJSON forward');

  // lỗi rõ ràng
  expectThrow(() => new NeuralNet(new Float32Array(1), [3, 2, 2]), /không khớp/i, 'constructor thiếu trọng số');
  expectThrow(() => new NeuralNet(null, [3, 1.5, 4]), /không hợp lệ/i, 'constructor sizes lẻ');
  expectThrow(() => NeuralNet.fromJSON('{bad'), /JSON lỗi/i, 'fromJSON JSON lỗi');
  expectThrow(
    () => NeuralNet.fromJSON({} as unknown as Parameters<typeof NeuralNet.fromJSON>[0]),
    /sizes/i,
    'fromJSON thiếu sizes'
  );
  expectThrow(() => NeuralNet.fromJSON({ sizes: [33], weights: [] }), /2\.\.8 lớp/i, 'fromJSON quá ít lớp');
  expectThrow(
    () => NeuralNet.fromJSON({ sizes: [33, 4, 4, 4, 4, 4, 4, 4, 4], weights: [] }),
    /2\.\.8 lớp/i,
    'fromJSON quá nhiều lớp'
  );
  expectThrow(
    () => NeuralNet.fromJSON({ sizes: [33, 0, 4], weights: [] }),
    /1\.\.512/i,
    'fromJSON hidden 0'
  );
  expectThrow(
    () => NeuralNet.fromJSON({ sizes: [33, 24, 3], weights: [] }),
    /output.*4/i,
    'fromJSON output khác 4'
  );
  expectThrow(
    () => NeuralNet.fromJSON({ sizes: [33, 24, 4], weights: [] }),
    /không khớp sizes/i,
    'fromJSON thiếu weights'
  );
  const nanWeights: number[] = new Array(weightCount([33, 2, 4])).fill(0);
  nanWeights[3] = Number.NaN;
  expectThrow(
    () => NeuralNet.fromJSON({ sizes: [33, 2, 4], weights: nanWeights }),
    /không phải số hữu hạn/i,
    'fromJSON NaN weight'
  );
  console.log('[ok] mạng tổng quát nhiều lớp + kiểm tra lỗi JSON/sizes');
}

/* ───────────── 2. Instinct gốc & mở rộng ───────────── */

function testInstinct(): void {
  const inst = instinctBrain();
  assert(inst.sizes.join('-') === SIZES.join('-') && inst.weights.length === 916, 'instinct legacy sizes/len');
  let h = 2166136261 >>> 0;
  const bits = new Uint32Array(inst.weights.buffer, inst.weights.byteOffset, inst.weights.length);
  for (let i = 0; i < bits.length; i += 1) h = Math.imul(h ^ bits[i], 16777619) >>> 0;
  assert(h === 0x203d0fc8, `instinct fingerprint đổi: ${h.toString(16)} (phải 203d0fc8)`);

  const inst40 = instinctBrain([40, 24, 4]);
  const grown = resizeBrainInputs(inst, 40, { warn: false });
  assert(inst40.sizes.join('-') === '40-24-4' && inst40.weights.length === weightCount([40, 24, 4]), 'instinct 40 sizes');
  assert(
    inst40.weights.every((v, i) => v === grown.weights[i]),
    'instinctBrain([40,24,4]) phải bằng resize instinct [33,24,4]→40'
  );

  const deep = instinctBrain([40, 48, 24, 4]);
  const inputs = new Float32Array(40);
  for (let i = 0; i < 40; i += 1) inputs[i] = Math.sin(i * 0.7) * 0.5;
  const a = instinctBrain([40, 48, 24, 4]).forward(inputs);
  const b = deep.forward(inputs);
  assert(a.length === 4 && [...a].every((v, i) => near(v, b[i], 1e-6) && Number.isFinite(v)), 'instinct nhiều lớp ẩn forward');

  expectThrow(() => instinctBrain([33, 2, 4]), /ẩn >= 3/i, 'instinct hidden <3');
  expectThrow(() => instinctBrain([32, 24, 4]), /input >= 33/i, 'instinct input <33');
  console.log('[ok] instinct gốc giữ fingerprint 203d0fc8 + instinct 40/multi-hidden');
}

/* ───────────── 3. Resize/adapt & resolve flags ───────────── */

function testResizeAndResolve(): void {
  const inst = instinctBrain();
  const out33 = new Float32Array(33).fill(0.05);
  const warnResize = captureWarns(() => resizeBrainInputs(inst, 40));
  assert(
    warnResize.warnings.some((w) => /mở rộng input 33→40/.test(w)),
    'resize 33→40 phải cảnh báo'
  );
  const resized = warnResize.result;
  assert(resized.sizes.join('-') === '40-24-4', 'resize sizes');
  const in40 = new Float32Array(40);
  in40.set(out33);
  const outs33 = inst.forward(out33);
  const resOut = resized.forward(in40);
  assert([...outs33].every((v, i) => near(v, resOut[i], 1e-6)), 'resize giữ forward trên 33 feature đầu');
  // 7 input mới = 0 → không ảnh hưởng dù có giá trị
  in40.fill(0.9, 33);
  const resOut40 = resized.forward(in40);
  assert([...outs33].every((v, i) => near(v, resOut40[i], 1e-6)), 'input mới zero-weight không đổi output');

  const back = resizeBrainInputs(resized, 33, { warn: false });
  assert(back.weights.length === inst.weights.length && back.weights.every((v, i) => v === inst.weights[i]), 'roundtrip 40→33');
  assert(adaptBrainToSizes(inst, [33, 24, 4]) === inst, 'adapt cùng sizes trả nguyên object');
  const grownAdapt = captureWarns(() => adaptBrainToSizes(inst, [40, 24, 4]));
  assert(grownAdapt.result.sizes.join('-') === '40-24-4' && grownAdapt.warnings.length === 1, 'adapt 33→40 có cảnh báo');
  expectThrow(
    () => adaptBrainToSizes(inst, [40, 48, 24, 4]),
    /không tương thích/i,
    'adapt khác lớp ẩn phải báo lỗi rõ'
  );
  expectThrow(
    () => adaptBrainToSizes(inst, [33, 16, 4]),
    /không tương thích/i,
    'adapt khác hidden/output phải báo lỗi rõ'
  );
  expectThrow(() => resizeBrainInputs(inst, 0, { warn: false }), /input không hợp lệ/i, 'resize input 0');
  expectThrow(() => resizeBrainInputs(inst, 513, { warn: false }), /input không hợp lệ/i, 'resize input 513');

  assert(normalizeHybridMode('ON') === 'override', 'normalize ON → override');
  assert(normalizeHybridMode('') === 'override' && normalizeHybridMode('default') === 'override', 'normalize default');
  const badMode = captureWarns(() => normalizeHybridMode('xyz'));
  assert(badMode.result === 'override' && badMode.warnings.length === 1, 'mode lạ fallback override + cảnh báo');

  const resOff = resolveHybrid(false, 'observe');
  assert(!resOff.active && resOff.mode === 'off' && !resOff.observe && !resOff.override, 'assist off → off');
  const resObs = resolveHybrid(true, 'observe');
  assert(resObs.active && resObs.mode === 'observe' && resObs.observe && !resObs.override, 'observe mode');
  const resOvr = resolveHybrid(true, 'override');
  assert(resOvr.active && resOvr.mode === 'override' && !resOvr.observe && resOvr.override, 'override mode');
  const resBoth = resolveHybrid(true, 'both');
  assert(resBoth.active && resBoth.observe && resBoth.override, 'both mode');
  const resModeOff = resolveHybrid(true, 'off');
  assert(!resModeOff.active && resModeOff.mode === 'off', 'mode off → tắt');

  assert(resolveNetSizes({ hybridAssist: false, hybridMode: 'observe' })[0] === BASE_INPUTS, 'net off input 33');
  assert(resolveNetSizes({ hybridAssist: true, hybridMode: 'override' })[0] === 33, 'net override input 33');
  assert(resolveNetSizes({ hybridAssist: true, hybridMode: 'observe' })[0] === HYBRID_INPUTS, 'net observe input 40');
  assert(resolveNetSizes({ hybridAssist: true, hybridMode: 'both' })[0] === 40, 'net both input 40');
  assert(resolveNetSizes({ hybridAssist: true, hybridMode: 'off' })[0] === 33, 'net mode off input 33');
  console.log('[ok] resize 33↔40 + adapt từ chối kiến trúc khác + resolveHybrid/resolveNetSizes');
}

/* ───────────── 4. Lưu trữ v3 + migrate v2 ───────────── */

function testStorage(): void {
  const mock = new MockStorage();
  g.localStorage = mock;
  try {
    // migrate v2 → v3, cảnh báo 1 lần, giữ khóa cũ
    const legacyBrain = instinctBrain();
    mock.setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify({ ...legacyBrain.toJSON(), generation: 42, fitness: 123, level: 2 })
    );
    const first = captureWarns(() => loadBest());
    assert(first.result !== null, 'loadBest migrate v2 phải trả brain');
    assert(first.result!.brain.sizes.join('-') === '33-24-4', 'brain migrate sizes');
    assert(first.result!.meta.version === STORAGE_VERSION, 'meta.version = 3');
    assert(first.result!.meta.generation === 42 && first.result!.meta.fitness === 123, 'giữ metadata');
    assert(first.warnings.some((w) => /chuyển bộ não đã lưu.*v2.*v3/i.test(w)), 'cảnh báo migrate');
    assert(mock.getItem(STORAGE_KEY) !== null, 'đã ghi khóa v3');
    assert(mock.getItem(LEGACY_STORAGE_KEY) !== null, 'khóa v2 cũ phải được giữ');
    const storedV3 = JSON.parse(mock.getItem(STORAGE_KEY)!) as { version: number; sizes: number[]; generation: number };
    assert(storedV3.version === 3 && storedV3.sizes.join('-') === '33-24-4' && storedV3.generation === 42, 'JSON v3');

    // xóa v3 thủ công → nạp lại từ v2 không cảnh báo lần nữa
    mock.removeItem(STORAGE_KEY);
    const second = captureWarns(() => loadBest());
    assert(second.result !== null && second.warnings.length === 0, 'migrate lần 2 không cảnh báo lại');
    assert(mock.getItem(STORAGE_KEY) !== null, 'migrate lần 2 ghi lại v3');

    // ưu tiên v3 khi cả hai khóa tồn tại
    const brain40 = instinctBrain([40, 24, 4]);
    const saved = saveBest(brain40, { generation: 99, fitness: 12, level: 2 });
    assert(saved.version === 3 && saved.sizes.join('-') === '40-24-4', 'saveBest v3 sizes/version');
    const savedRaw = JSON.parse(mock.getItem(STORAGE_KEY)!) as { version: number; sizes: number[]; generation: number };
    assert(savedRaw.version === 3 && savedRaw.sizes.join('-') === '40-24-4' && savedRaw.generation === 99, 'saveBest JSON');
    const third = captureWarns(() => loadBest());
    assert(third.result !== null && third.result!.brain.sizes.join('-') === '40-24-4', 'ưu tiên v3');
    assert(third.result!.meta.generation === 99 && third.warnings.length === 0, 'v3 không cảnh báo migrate');

    // import/export/clear
    clearBest();
    assert(mock.getItem(STORAGE_KEY) === null && mock.getItem(LEGACY_STORAGE_KEY) === null, 'clearBest xóa cả v3+v2');
    assert(loadBest() === null, 'clearBest → null');
    const imported = importBrain({
      ...instinctBrain([40, 24, 4]).toJSON(),
      generation: 7,
      fitness: 55,
      level: 2,
    });
    assert(imported.version === 3 && imported.generation === 7 && imported.sizes.join('-') === '40-24-4', 'importBrain');
    const exported = exportBrain();
    assert(exported !== null, 'exportBrain');
    const expObj = JSON.parse(exported!) as { version: number; generation: number; sizes: number[] };
    assert(expObj.version === 3 && expObj.generation === 7 && expObj.sizes.join('-') === '40-24-4', 'exportBrain JSON');

    // profiles fallback legacy v2 (khi chưa có danh sách profiles)
    mock.clear();
    mock.setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify({ ...instinctBrain().toJSON(), generation: 5, fitness: 77, level: 2 })
    );
    const profiles = loadProfiles();
    assert(profiles.length === 1 && profiles[0].name === 'AI Legacy', 'loadProfiles migrate brain v2');
    assert(profiles[0].generation === 5 && profiles[0].bestFitness === 77, 'profile metadata');
    assert(profiles[0].brain?.sizes.join('-') === '33-24-4', 'profile brain sizes');
    assert(mock.getItem(PROFILES_STORAGE_KEY) !== null, 'profile được lưu');

    // môi trường không có localStorage không được ném lỗi
    g.localStorage = undefined;
    const noStorage = captureWarns(() => {
      const none = loadBest();
      const data = saveBest(instinctBrain(), { generation: 1 });
      clearBest();
      return { none, data };
    });
    assert(noStorage.result.none === null && noStorage.result.data.version === 3, 'không có localStorage vẫn chạy');
    assert(noStorage.warnings.length === 0, 'không có localStorage không spam cảnh báo');
  } finally {
    if (hadLocalStorage) g.localStorage = originalLocalStorage;
    else delete g.localStorage;
  }
  console.log('[ok] lưu trữ v3 + migrate v2 (warn 1 lần) + ưu tiên v3 + clear/import/export + profiles fallback');
}

/* ───────────── 5. Observe 40 features & skills ───────────── */

interface Scenario {
  maze: MazeData;
  tank: ReturnType<typeof createTank>;
  enemy: ReturnType<typeof createTank>;
  tanks: ReturnType<typeof createTank>[];
  bullets: BulletState[];
}

function makeIncomingScenario(): Scenario {
  const maze = makeArena(10, 6);
  const tank = createTank('me', 300, 200, 0, { invulnerableTimer: 0 });
  const enemy = createTank('foe', 500, 200, Math.PI, { invulnerableTimer: 0 });
  enemy.vx = 50;
  enemy.vy = -15;
  const tanks = [tank, enemy];
  const bullets = [
    makeBullet('foe', 386, 198, -BULLET_SPEED, 0, { id: 'b1' }),
    makeBullet('foe', 380, 208, -BULLET_SPEED * 0.8, 0, { id: 'b2' }),
  ];
  return { maze, tank, enemy, tanks, bullets };
}

function testObserveAndSkills(): void {
  const sc = makeIncomingScenario();
  const directDodge = dodgeAdvice(sc.maze, sc.tank, sc.tanks, sc.bullets);
  const directLead = leadAim(sc.maze, sc.tank, sc.enemy);
  const directSafety = fireSafety(sc.maze, sc.tank);
  const snap = createHybridSkills();
  const out40 = observe(sc.maze, sc.tank, sc.tanks, sc.bullets, new Float32Array(40), snap);

  const eps = 1e-6; // feature lưu trong Float32Array
  assert(near(out40[33], directDodge.danger, eps), `feature 33 danger (${out40[33]} vs ${directDodge.danger})`);
  const evSin = directDodge.danger > 0 ? Math.sin(directDodge.evadeAngle) : 0;
  const evCos = directDodge.danger > 0 ? Math.cos(directDodge.evadeAngle) : 0;
  assert(near(out40[34], evSin, eps) && near(out40[35], evCos, eps), 'feature 34-35 evade sin/cos');
  const leadSin = directLead.valid ? Math.sin(directLead.error) : 0;
  const leadCos = directLead.valid ? Math.cos(directLead.error) : 0;
  assert(near(out40[36], leadSin, eps) && near(out40[37], leadCos, eps), 'feature 36-37 lead sin/cos');
  assert(near(out40[38], directSafety, eps), `feature 38 fireSafety (${out40[38]} vs ${directSafety})`);
  assert(
    near(out40[39], directLead.valid ? directLead.confidence : 0, eps),
    'feature 39 leadConfidence'
  );

  assert(near(snap.danger, directDodge.danger, 1e-6), 'snap danger');
  assert(snap.dodgeThrottle === directDodge.throttle && snap.dodgeTurn === directDodge.turn, 'snap dodge control');
  assert(snap.evadeAngle === directDodge.evadeAngle, 'snap evadeAngle');
  assert(near(snap.evadeSin, evSin, 1e-6) && near(snap.evadeCos, evCos, 1e-6), 'snap evade sin/cos');
  assert(snap.leadValid === directLead.valid && snap.leadLos === directLead.los, 'snap lead flags');
  assert(near(snap.leadError, directLead.valid ? directLead.error : 0, 1e-6), 'snap leadError');
  assert(near(snap.leadConfidence, directLead.valid ? directLead.confidence : 0, 1e-6), 'snap confidence');
  assert(near(snap.fireSafety, directSafety, 1e-6), 'snap fireSafety');

  // computeHybridSkills trực tiếp trùng snapshot
  const viaCompute = computeHybridSkills(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(near(viaCompute.danger, snap.danger, 1e-12) && near(viaCompute.fireSafety, snap.fireSafety, 1e-12), 'computeHybridSkills');

  // 33 input gốc giữ nguyên từng bit; 7 feature mới không đụng 33 đầu
  const out33 = observe(sc.maze, sc.tank, sc.tanks, sc.bullets, new Float32Array(33));
  const out33WithSkills = observe(sc.maze, sc.tank, sc.tanks, sc.bullets, new Float32Array(33), createHybridSkills());
  for (let i = 0; i < 33; i += 1) {
    assert(out40[i] === out33[i] && out33[i] === out33WithSkills[i], `feature gốc ${i} thay đổi`);
  }

  // không có đạn: danger=0 → sin/cos né = 0
  const emptySnap = observe(sc.maze, sc.tank, sc.tanks, [], new Float32Array(40), createHybridSkills());
  assert(emptySnap[33] === 0 && emptySnap[34] === 0 && emptySnap[35] === 0, 'không đạn danger=0, evade sin/cos=0');
  void emptySnap;

  // skipSkills: 33 đầu giữ nguyên, 7 feature kỹ năng giữ 0 (dùng cho basics/navigation)
  const skipped = observe(sc.maze, sc.tank, sc.tanks, sc.bullets, new Float32Array(40), null, { skipSkills: true });
  for (let i = 0; i < 33; i += 1) assert(skipped[i] === out40[i], `skipSkills đổi feature gốc ${i}`);
  for (let i = 33; i < 40; i += 1) assert(skipped[i] === 0, `skipSkills feature ${i} phải = 0`);
  const noSnap = observe(sc.maze, sc.tank, sc.tanks, sc.bullets, new Float32Array(40));
  assert(noSnap[33] > 0 && noSnap[38] === 1, 'observe 40 mặc định vẫn tính kỹ năng');
  console.log('[ok] observe 40 features khớp dodgeAdvice/leadAim/fireSafety + 33 đầu giữ nguyên + skipSkills');
}

/* ───────────── 6. Decide override ───────────── */

function testDecideOverride(): void {
  const base = (out: number[], extra: Partial<ReturnType<typeof createHybridSkills>> = {}) => ({
    ...createHybridSkills(),
    fireSafety: 1,
    ...extra,
  });
  const raw = stubBrain([1, 0.9, 0, 1]);
  // tham chiếu: khi không có hybrid/observe giữ nguyên hành vi mạng
  const plain = decide(raw, new Float32Array(33), 0);
  assert(plain.throttle === 1 && near(plain.turn, 0.9, 1e-6) && plain.fire === true, 'raw decide');

  // danger >= ngưỡng → dùng lệnh né (clamp turn)
  const dangerCtx = {
    hybridAssist: true,
    hybridMode: 'override',
    skills: base([], { danger: HYBRID_DODGE_DANGER_MIN, dodgeThrottle: -0.72, dodgeTurn: 0.4 }),
  };
  const dodged = decide(raw, new Float32Array(33), 0, dangerCtx);
  assert(dodged.throttle === -0.72 && near(dodged.turn, 0.4, 1e-6) && dodged.fire === true, 'danger override lệnh né');
  const clamped = decide(raw, new Float32Array(33), 0, {
    ...dangerCtx,
    skills: base([], { danger: 0.9, dodgeThrottle: 1, dodgeTurn: 2.5 }),
  });
  assert(near(clamped.turn, 1, 1e-6), 'dodgeTurn clamp [-1,1]');
  const lowDanger = decide(raw, new Float32Array(33), 0, {
    ...dangerCtx,
    skills: base([], { danger: HYBRID_DODGE_DANGER_MIN - 0.01, dodgeThrottle: -0.72, dodgeTurn: 0.4 }),
  });
  assert(lowDanger.throttle === 1 && near(lowDanger.turn, 0.9, 1e-6), 'danger dưới ngưỡng không override');

  // chặn bắn khi fireSafety thấp
  const lowSafety = decide(raw, new Float32Array(33), 0, {
    hybridAssist: true,
    hybridMode: 'override',
    skills: base([], { fireSafety: HYBRID_FIRE_SAFETY_MIN - 0.01 }),
  });
  assert(lowSafety.fire === false, 'fireSafety thấp phải chặn bắn');

  const quiet = stubBrain([0, 0, 0, 0]);
  const leadGood = {
    leadValid: true,
    leadLos: true,
    leadConfidence: HYBRID_LEAD_CONFIDENCE_MIN,
    leadError: HYBRID_LEAD_ERROR_MAX,
    fireSafety: HYBRID_FIRE_SAFETY_MIN,
  };
  const allowed = decide(quiet, new Float32Array(33), 0, {
    hybridAssist: true,
    hybridMode: 'override',
    skills: base([], leadGood),
  });
  assert(allowed.fire === true, 'đủ điều kiện bắn đón + an toàn phải cho bắn');
  const denyCases = [
    { ...leadGood, leadValid: false },
    { ...leadGood, leadLos: false },
    { ...leadGood, leadConfidence: HYBRID_LEAD_CONFIDENCE_MIN - 0.01 },
    { ...leadGood, leadError: HYBRID_LEAD_ERROR_MAX + 0.01 },
    { ...leadGood, fireSafety: HYBRID_FIRE_SAFETY_MIN - 0.01, leadValid: false },
  ];
  for (const [i, sk] of denyCases.entries()) {
    const res = decide(quiet, new Float32Array(33), 0, {
      hybridAssist: true,
      hybridMode: 'override',
      skills: base([], sk),
    });
    assert(res.fire === false, `điều kiện bắn đón thiếu (case ${i}) không được cho bắn`);
  }
  // chặn bắn thắng cho phép bắn
  const lowSafetyWithLead = decide(quiet, new Float32Array(33), 0, {
    hybridAssist: true,
    hybridMode: 'override',
    skills: base([], { ...leadGood, fireSafety: HYBRID_FIRE_SAFETY_MIN - 0.01 }),
  });
  assert(lowSafetyWithLead.fire === false, 'fireSafety thấp thắng cả điều kiện bắn đón');

  // observe/off/hybridAssist=false: giữ nguyên hành vi mạng
  const unscathed = [
    { hybridAssist: true, hybridMode: 'observe', skills: dangerCtx.skills },
    { hybridAssist: true, hybridMode: 'off', skills: dangerCtx.skills },
    { hybridAssist: false, hybridMode: 'override', skills: dangerCtx.skills },
  ];
  for (const ctx of unscathed) {
    const res = decide(raw, new Float32Array(33), 0, ctx);
    assert(res.throttle === 1 && near(res.turn, 0.9, 1e-6) && res.fire === true, 'không override ngoài override/both');
  }

  // context thô (maze/tank/tanks/bullets) tự tính skills
  const sc = makeIncomingScenario();
  const expectedSkills = computeHybridSkills(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(expectedSkills.danger >= HYBRID_DODGE_DANGER_MIN, 'scenario phải có danger >= ngưỡng');
  const rawFallback = decide(raw, new Float32Array(33), 0, {
    hybridAssist: true,
    hybridMode: 'override',
    maze: sc.maze,
    tank: sc.tank,
    tanks: sc.tanks,
    bullets: sc.bullets,
  });
  assert(rawFallback.throttle === expectedSkills.dodgeThrottle, 'raw context dùng dodgeThrottle');
  assert(near(rawFallback.turn, clamp(expectedSkills.dodgeTurn, -1, 1), 1e-6), 'raw context dùng dodgeTurn');
  assert(rawFallback.fire === true, 'raw context scenario an toàn vẫn cho bắn');
  console.log('[ok] decide override né/chặn bắn/cho bắn + chế độ khác giữ nguyên + fallback context thô');
}

/* ───────────── 7. createPilot & engine thật ───────────── */

function testCreatePilot(): void {
  // A. Brain 40 input tiêu thụ feature 33 (danger) khi hybrid tắt
  const featureBrain = blankNet([40, 1, 4]);
  featureBrain.weights[1 + 33] = 10; // hidden0 ← input[33]
  featureBrain.weights[layerOffsets([40, 1, 4])[2] + 0 * 2 + 1] = 10; // output0 ← hidden0
  const sc = makeIncomingScenario();
  const dangerSnap = computeHybridSkills(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(dangerSnap.danger >= 0.5 && dangerSnap.danger > HYBRID_DODGE_DANGER_MIN, `danger scenario ${dangerSnap.danger}`);
  const pilotDanger = createPilot(featureBrain);
  const ctlDanger = pilotDanger(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(ctlDanger.throttle === 1, `feature danger phải đẩy throttle=1, nhận ${JSON.stringify(ctlDanger)}`);
  const pilotSafe = createPilot(featureBrain);
  const ctlSafe = pilotSafe(sc.maze, sc.tank, sc.tanks, []);
  assert(ctlSafe.throttle === 0, `không đạn feature 33=0 → throttle=0, nhận ${JSON.stringify(ctlSafe)}`);

  // B. Brain 33 input toàn 0 + override: né đạn + chặn bắn/cho bắn
  const zero33 = blankNet([33, 1, 4]);
  const obsOff = createPilot(zero33, { hybridAssist: true, hybridMode: 'observe' });
  const ctlObs = obsOff(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(ctlObs.throttle === 0 && ctlObs.turn === 0 && ctlObs.fire === false, 'observe không override hành động');
  const obsNone = createPilot(zero33);
  const ctlNone = obsNone(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(ctlNone.throttle === 0 && ctlNone.turn === 0 && ctlNone.fire === false, 'tắt hybrid giữ raw');

  const ovr = createPilot(zero33, { hybridAssist: true, hybridMode: 'override' });
  const ctlOvr = ovr(sc.maze, sc.tank, sc.tanks, sc.bullets);
  assert(ctlOvr.throttle === dangerSnap.dodgeThrottle, 'pilot override áp dodgeThrottle');
  assert(near(ctlOvr.turn, clamp(dangerSnap.dodgeTurn, -1, 1), 1e-6), 'pilot override áp dodgeTurn');

  // C. Chặn bắn gần tường (fireSafety < ngưỡng), kể cả evilMode
  const wallMaze = makeArena(5, 3, (_h, v) => {
    v[1][2] = true;
  });
  const wallTank = createTank('me', 70, 100, 0, { invulnerableTimer: 0 });
  const safety = fireSafety(wallMaze, wallTank);
  assert(safety < HYBRID_FIRE_SAFETY_MIN, `near-wall safety phải < ngưỡng, nhận ${safety}`);
  const fireBrain = blankNet([33, 1, 4]);
  fireBrain.weights[layerOffsets([33, 1, 4])[2] + 3 * 2] = 4; // output3 bias +4 → raw fire true
  const rawFire = createPilot(fireBrain);
  const ctlRawFire = rawFire(wallMaze, wallTank, [wallTank], []);
  assert(ctlRawFire.fire === true, 'raw brain fire true khi chưa override');
  const safeFire = createPilot(fireBrain, { hybridAssist: true, hybridMode: 'override' });
  const ctlSafeFire = safeFire(wallMaze, wallTank, [wallTank], []);
  assert(ctlSafeFire.fire === false, 'override phải chặn bắn khi fireSafety thấp');

  const evilSafe = createPilot(zero33, { evilMode: true, hybridAssist: true, hybridMode: 'override' });
  const ctlEvilSafe = evilSafe(wallMaze, wallTank, [wallTank], []);
  assert(ctlEvilSafe.fire === false, 'evilMode vẫn phải tôn trọng chặn bắn của override');

  // D. Cho phép bắn đón khi an toàn + lead hợp lệ dù mạng muốn không bắn
  const openMaze = makeArena(14, 8);
  const shooter = createTank('me', 476, 272, 0, { invulnerableTimer: 0 });
  const target = createTank('foe', 626, 272, Math.PI, { invulnerableTimer: 0 });
  const leadSnap = computeHybridSkills(openMaze, shooter, [shooter, target], []);
  assert(
    leadSnap.leadValid &&
      leadSnap.leadLos &&
      leadSnap.leadConfidence >= HYBRID_LEAD_CONFIDENCE_MIN &&
      Math.abs(leadSnap.leadError) <= HYBRID_LEAD_ERROR_MAX &&
      leadSnap.fireSafety >= HYBRID_FIRE_SAFETY_MIN,
    `scenario bắn đón phải đạt điều kiện: ${JSON.stringify(leadSnap)}`
  );
  const rawQuiet = createPilot(zero33);
  const ctlRawQuiet = rawQuiet(openMaze, shooter, [shooter, target], []);
  assert(ctlRawQuiet.fire === false, 'mạng 0 raw không bắn');
  const allowed = createPilot(zero33, { hybridAssist: true, hybridMode: 'override' });
  const ctlAllowed = allowed(openMaze, shooter, [shooter, target], []);
  assert(ctlAllowed.fire === true, 'override phải cho phép bắn đón khi đủ điều kiện');
  console.log('[ok] createPilot: feature 33/40 input, override né, chặn bắn gần tường (kể cả evil), cho bắn đón');
}

/* ───────────── 8. Trainer wiring theo cờ ───────────── */

function testTrainerWiring(): void {
  // Dùng initialBrain + initialLevel=2 để vào thẳng combat (tránh sinh bản đồ basics trong unit test)
  const tOff = new Trainer({
    popSize: 8,
    resume: true,
    initialBrain: instinctBrain(),
    initialLevel: 2,
    onSave: () => {},
  });
  assert(tOff.netSizes.join('-') === '33-24-4' && tOff.inputs.length === 33, 'Trainer off sizes 33');
  assert(tOff.champion?.sizes.join('-') === '33-24-4' && tOff.agents[0].brain.sizes.join('-') === '33-24-4', 'Trainer off brain sizes');
  assert(tOff.hardInstinct?.sizes.join('-') === '33-24-4', 'Trainer hardInstinct 33 sau khi dựng combat');

  const tObs = new Trainer({
    popSize: 8,
    resume: true,
    initialBrain: instinctBrain([40, 24, 4]),
    initialLevel: 2,
    onSave: () => {},
    hybridAssist: true,
    hybridMode: 'observe',
  });
  assert(tObs.hybrid.active && tObs.hybrid.observe && !tObs.hybrid.override, 'Trainer hybrid observe resolution');
  assert(tObs.netSizes.join('-') === '40-24-4' && tObs.inputs.length === 40, 'Trainer observe sizes 40');
  assert(tObs.champion?.sizes.join('-') === '40-24-4', 'Trainer observe champion 40');
  assert(tObs.agents.every((a) => a.brain.sizes.join('-') === '40-24-4'), 'Trainer observe agents 40');
  assert(tObs.getHardInstinctBrain().sizes.join('-') === '40-24-4', 'Trainer hard instinct 40');

  // inject brain 33 vào Trainer 40: tự nới input (có cảnh báo), trả về brain đã chuyển
  const toInject = instinctBrain();
  const injected = captureWarns(() => tObs.inject(toInject));
  assert(injected.result.sizes.join('-') === '40-24-4', 'inject 33→40 trả brain đã đổi');
  assert(injected.warnings.some((w) => /input 33→40/.test(w)), 'inject 33→40 cảnh báo');
  assert(tObs.champion?.sizes.join('-') === '40-24-4', 'champion sau inject 40');
  assert(tObs.agents.every((a) => a.brain.sizes.join('-') === '40-24-4'), 'agents sau inject 40');

  // inject kiến trúc không tương thích phải báo lỗi rõ và không phá champion
  const champBefore = tOff.champion;
  const wrongArch = new NeuralNet(new Float32Array(weightCount([33, 16, 4])), [33, 16, 4]);
  expectThrow(() => tOff.inject(wrongArch), /không tương thích/i, 'inject khác lớp ẩn');
  assert(tOff.champion === champBefore, 'inject lỗi không đổi champion');

  // Trainer override: mạng 33 input + override bật
  const tOvr = new Trainer({
    popSize: 8,
    resume: true,
    initialBrain: instinctBrain(),
    initialLevel: 2,
    onSave: () => {},
    hybridAssist: true,
    hybridMode: 'override',
  });
  assert(tOvr.hybrid.override && tOvr.netSizes.join('-') === '33-24-4', 'Trainer override 33 + override');
  console.log('[ok] Trainer chọn sizes/inputs theo cờ + inject chuyển 33↔40, từ chối kiến trúc lạ');
}

/* ───────────── 9. Phase 3 NET_V2 ───────────── */

function testNetV2(): void {
  // resolveNetSizes theo netV2 + lớp ẩn tuỳ chọn
  assert(resolveNetSizes({ netV2: true }).join('-') === '33-48-24-4', 'netV2 mặc định 33-48-24-4');
  assert(resolveNetSizes({ netV2: true, hybridAssist: true, hybridMode: 'both' }).join('-') === '40-48-24-4', 'netV2 both 40-48-24-4');
  assert(resolveNetSizes({ netV2: true, hybridAssist: true, hybridMode: 'observe' }).join('-') === '40-48-24-4', 'netV2 observe 40-48-24-4');
  assert(resolveNetSizes({ netV2: true, hybridAssist: true, hybridMode: 'override' }).join('-') === '33-48-24-4', 'netV2 override 33-48-24-4');
  assert(resolveNetSizes({ netV2: true, hybridAssist: false, hybridMode: 'both' }).join('-') === '33-48-24-4', 'netV2 tắt hybrid → 33-48-24-4');
  assert(resolveNetSizes({ netV2: false, hybridAssist: true, hybridMode: 'both' }).join('-') === '40-24-4', 'netV2 tắt giữ 40-24-4');
  assert(resolveNetSizes({ netV2: true, netV2Hidden: [64, 32] }).join('-') === '33-64-32-4', 'netV2Hidden tuỳ chọn');
  assert(resolveNetSizes({ netV2: true, netV2Hidden: [16] }).join('-') === '33-16-4', 'netV2 1 lớp ẩn');
  // netV2Hidden bị bỏ qua khi netV2 tắt
  assert(resolveNetSizes({ netV2: false, netV2Hidden: [999] }).join('-') === '33-24-4', 'netV2 tắt bỏ qua netV2Hidden');
  expectThrow(() => resolveNetSizes({ netV2: true, netV2Hidden: [] }), /netV2Hidden/i, 'netV2Hidden rỗng');
  expectThrow(() => resolveNetSizes({ netV2: true, netV2Hidden: [24, 0] }), /netV2Hidden/i, 'netV2Hidden có 0');
  expectThrow(() => resolveNetSizes({ netV2: true, netV2Hidden: [24, 1.5] }), /netV2Hidden/i, 'netV2Hidden không nguyên');
  expectThrow(() => resolveNetSizes({ netV2: true, netV2Hidden: [8, 8, 8, 8, 8, 8, 8] }), /netV2Hidden/i, 'netV2Hidden quá nhiều lớp');

  // Mạng [40,48,24,4]: forward/clone/crossover/mutation/JSON
  const big = instinctBrain([40, 48, 24, 4]);
  const bigW = weightCount([40, 48, 24, 4]);
  assert(big.sizes.join('-') === '40-48-24-4' && big.weights.length === bigW, 'instinct [40,48,24,4]');
  const input40 = Float32Array.from(new Array(40).fill(0).map((_, i) => Math.sin(i * 0.37)));
  const outBig = big.forward(input40);
  assert(outBig.length === 4 && Array.from(outBig).every((v) => Number.isFinite(v)), 'forward [40,48,24,4] hữu hạn');
  const bigClone = big.clone();
  assert(bigClone.sizes.join('-') === '40-48-24-4' && bigClone.weights.every((v, i) => v === big.weights[i]), 'clone [40,48,24,4]');
  const outClone = bigClone.forward(input40);
  assert(outClone.every((v, i) => v === outBig[i]), 'clone forward khớp');
  const mutated = big.cloneMutated(0.5, 0.5);
  assert(mutated.sizes.join('-') === '40-48-24-4' && mutated.weights.some((v, i) => v !== big.weights[i]), 'mutation [40,48,24,4] đổi trọng số');
  const otherBig = instinctBrain([40, 48, 24, 4]).cloneMutated(1, 1);
  const childBig = big.crossover(otherBig);
  assert(childBig.sizes.join('-') === '40-48-24-4' && childBig.weights.length === bigW, 'crossover cùng sizes [40,48,24,4]');
  assert(
    childBig.weights.every((v, i) => v === big.weights[i] || v === otherBig.weights[i]),
    'crossover [40,48,24,4] lấy trọng số từ bố mẹ'
  );
  expectThrow(
    () => big.crossover(new NeuralNet(null, [40, 24, 4])),
    /kiến trúc|sizes|khác/i,
    'crossover NET_V2 với mạng Phase 2 phải báo lỗi'
  );
  const bigJson = big.toJSON();
  assert(bigJson.sizes.join('-') === '40-48-24-4' && bigJson.weights.length === bigW, 'toJSON lưu sizes [40,48,24,4]');
  const bigBack = NeuralNet.fromJSON(JSON.stringify(bigJson));
  assert(bigBack.sizes.join('-') === '40-48-24-4', 'fromJSON khôi phục sizes [40,48,24,4]');
  assert(bigBack.weights.every((v, i) => near(v, big.weights[i], 1e-6)), 'fromJSON khôi phục trọng số [40,48,24,4]');
  const outBack = bigBack.forward(input40);
  assert(outBack.every((v, i) => near(v, outBig[i], 1e-6)), 'fromJSON forward khớp');

  // Chuyển đổi: từ chối rõ brain Phase 2 ↔ NET_V2; vẫn cho 33↔40 khi giữ lớp ẩn NET_V2
  const phase2Brain = instinctBrain([40, 24, 4]);
  const rejected = captureWarns(() => {
    let msg = '';
    try {
      adaptBrainToSizes(phase2Brain, [40, 48, 24, 4], 'phase2');
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    return msg;
  });
  assert(/không tương thích/i.test(rejected.result), 'adapt brain Phase 2 vào NET_V2 báo lỗi không tương thích');
  assert(/NET_V2/.test(rejected.result) && /train lại/.test(rejected.result), 'thông báo lỗi nêu rõ NET_V2 + hướng train lại');
  assert(/40-24-4/.test(rejected.result) && /40-48-24-4/.test(rejected.result), 'thông báo lỗi nêu cả hai kiến trúc');
  expectThrow(() => adaptBrainToSizes(big, [40, 24, 4], 'netv2'), /không tương thích/i, 'không tự thu nhỏ NET_V2 về Phase 2');
  const netV2_33 = instinctBrain([33, 48, 24, 4]);
  const grown = captureWarns(() => adaptBrainToSizes(netV2_33, [40, 48, 24, 4], 'netv2'));
  assert(grown.result.sizes.join('-') === '40-48-24-4', 'adapt 33→40 giữ lớp ẩn 48-24');
  assert(grown.warnings.some((w) => /input 33→40/.test(w)), 'adapt 33→40 (NET_V2) cảnh báo');
  assert(grown.result.weights.length === bigW, 'kích thước trọng số [40,48,24,4]');

  // Trainer NET_V2: sizes/inputs/agents/hard instinct
  const tNet = new Trainer({
    popSize: 8,
    resume: true,
    initialBrain: big,
    initialLevel: 2,
    onSave: () => {},
    hybridAssist: true,
    hybridMode: 'both',
    netV2: true,
  });
  assert(tNet.netV2 && tNet.netSizes.join('-') === '40-48-24-4' && tNet.inputs.length === 40, 'Trainer netV2 sizes 40-48-24-4');
  assert(tNet.champion?.sizes.join('-') === '40-48-24-4', 'Trainer netV2 champion 40-48-24-4');
  assert(tNet.agents.every((a) => a.brain.sizes.join('-') === '40-48-24-4'), 'Trainer netV2 agents 40-48-24-4');
  assert(tNet.getHardInstinctBrain().sizes.join('-') === '40-48-24-4', 'Trainer netV2 hard instinct 40-48-24-4');
  assert(tNet.generation === 1 && tNet.level === 2, 'Trainer netV2 resume đúng generation/level');

  // Trainer NET_V2 với lớp ẩn tuỳ chọn
  const tCustom = new Trainer({
    popSize: 8,
    resume: true,
    initialBrain: instinctBrain([33, 64, 32, 4]),
    initialLevel: 2,
    onSave: () => {},
    netV2: true,
    netV2Hidden: [64, 32],
  });
  assert(tCustom.netSizes.join('-') === '33-64-32-4' && tCustom.champion?.sizes.join('-') === '33-64-32-4', 'Trainer netV2Hidden tuỳ chọn');

  // resume brain Phase 2 (40-24-4) trong cấu hình NET_V2 → cảnh báo rõ + train lại từ đầu
  const resumedOld = captureWarns(
    () =>
      new Trainer({
        popSize: 8,
        resume: true,
        initialBrain: instinctBrain([40, 24, 4]),
        initialLevel: 2,
        onSave: () => {},
        hybridAssist: true,
        hybridMode: 'both',
        netV2: true,
      })
  );
  assert(resumedOld.result.netSizes.join('-') === '40-48-24-4', 'resume cũ vẫn dùng sizes NET_V2');
  assert(
    resumedOld.warnings.some((w) => /Bỏ qua bộ não đã lưu/.test(w) && /không tương thích/i.test(w) && /NET_V2/.test(w)),
    'resume brain cũ với NET_V2 cảnh báo rõ ràng'
  );
  assert(resumedOld.result.generation === 1 && resumedOld.result.level === 0, 'resume brain cũ với NET_V2 → train lại từ gen 1 level 0');
  assert(resumedOld.result.champion?.sizes.join('-') === '40-48-24-4', 'champion fallback đúng NET_V2');

  // inject brain Phase 2 vào Trainer NET_V2 → ném lỗi rõ, giữ nguyên champion
  const champNet = tNet.champion;
  expectThrow(() => tNet.inject(phase2Brain), /không tương thích/i, 'inject brain Phase 2 vào Trainer NET_V2');
  assert(tNet.champion === champNet, 'inject lỗi không đổi champion NET_V2');
  // inject brain 33-48-24-4 vào Trainer 40-48-24-4 → nới input
  const injectedNet = captureWarns(() => tNet.inject(netV2_33));
  assert(injectedNet.result.sizes.join('-') === '40-48-24-4', 'inject 33-48-24-4 → 40-48-24-4');
  console.log('[ok] NET_V2: sizes [input,48,24,4] tuỳ chọn, mạng sâu forward/clone/crossover/mutation/JSON, từ chối brain Phase 2 rõ ràng, Trainer netV2');
}

/* ───────────── 10. Cơ bản khắt khe (strictBasics) ───────────── */

/** Brain kịch bản cho test: xoay tới goalAngle rồi bắn (tái dùng mảng output). */
function scriptedAimForward(goalAngle: number) {
  const out = new Float32Array(4);
  return (inputs: Float32Array) => {
    const angle = Math.atan2(inputs[16], inputs[17]);
    const diff = Math.atan2(Math.sin(goalAngle - angle), Math.cos(goalAngle - angle));
    const maxStep = TURN_SPEED * DT * DECISION_TICKS;
    out[0] = 0;
    out[1] = clamp(diff / maxStep, -1, 1);
    out[2] = 0;
    out[3] = Math.abs(diff) < 0.004 ? 1 : 0;
    return out;
  };
}

function testStrictBasics(): void {
  // 1. Mọi map dựng sẵn phải qua kiểm chứng vật lý: không LOS thẳng, đúng 1 dải trúng, nảy >= 1.
  for (let i = 0; i < STRICT_BASICS_MAPS.length; i += 1) {
    const a = analyzeStrictBasicsMap(i);
    assert(!a.los, `strict map ${i} không được có LOS thẳng`);
    assert(a.runs === 1, `strict map ${i} phải có đúng 1 dải hướng trúng (runs=${a.runs})`);
    assert(a.hitCount >= 2, `strict map ${i} phải có dải trúng >= 1° (hits=${a.hitCount})`);
    assert(a.widthDeg <= 6, `strict map ${i} dải trúng quá rộng (${a.widthDeg}°)`);
    assert(a.bouncesMin >= 1, `strict map ${i} phải nảy >= 1 lần`);
    assert(a.solutionAngle !== null, `strict map ${i} phải có góc lời giải`);
  }
  assert(getStrictBasicsMap(STRICT_BASICS_MAPS.length).index === 0, 'strict map cuộn vòng về map 0');
  console.log(`[ok] strict basics: ${STRICT_BASICS_MAPS.length} map dựng sẵn chỉ có 1 dải hướng bắn trúng, không LOS, nảy >= 1`);

  // 2. Cấu trúc Trainer strict: 6 bản sao/genome, cùng map, mỗi tank tối đa 5 viên.
  const t = new Trainer({ popSize: 4, resume: false, instinct: false, strictBasics: true, onSave: () => {} });
  assert(t.strictBasics && t.level === 0 && t.stage === 'basics', 'strict trainer bắt đầu ở Cơ bản');
  assert(t.matches.length === t.agents.length * 6, 'strict: 6 bản sao song song mỗi genome');
  assert(t.agents.length === 4, 'strict: popSize 4 giữ đúng 4 genome');
  assert(t.matches.every((m) => m.strict && m.stage === 'basics' && m.mapIndex === 0), 'strict: mọi trận dùng map 0');
  assert(t.matches.every((m) => m.tanks[0].maxBullets === STRICT_BASICS_BULLETS), 'strict: mỗi tank tối đa 5 viên');
  assert(t.matches.every((m) => m.maze === t.matches[0].maze), 'strict: cả 6 bản sao cùng một map');
  assert(t.stageEpisodeTicks === 900, 'strict: trần lượt 900 tick');

  // 3. Ngắm đúng hướng lời giải + bắn đủ 5 viên → cả 6 bản sao 5/5 → qua map 1.
  const sol = analyzeStrictBasicsMap(0).solutionAngle!;
  for (const a of t.agents) a.brain.forward = scriptedAimForward(sol);
  let guard = 0;
  while (t.episode === 0 && guard < 3000) {
    t.update();
    guard += 1;
  }
  assert(t.episode >= 1 || t.level >= 1, 'strict: episode 0 phải kết thúc');
  assert(t.strictMapIndex === 1, `strict: qua map mới sau khi cả 6 bản sao 5/5 (index=${t.strictMapIndex})`);
  assert(t.matches.every((m) => m.mapIndex === 1), 'strict: episode kế tiếp dùng map 1');
  assert(
    t.agents.every(
      (a) =>
        a.stats.strictMapClears === 1 &&
        a.stats.basicsTrials === 6 &&
        a.stats.basicsTrialHits === 6 &&
        a.stats.shotsFired === 6 * STRICT_BASICS_BULLETS &&
        a.stats.targetsHit === 6 * STRICT_BASICS_BULLETS
    ),
    'strict: mỗi genome 6/6 bản sao 5/5, bắn đúng 30 viên trúng 30'
  );

  // 4. Ngắm sai + bắn đủ 5 viên: không qua map, mỗi phát trượt bị phạt rất nặng (400).
  const tFail = new Trainer({ popSize: 2, resume: false, instinct: false, strictBasics: true, onSave: () => {} });
  const wrong = Math.atan2(Math.sin(sol + Math.PI), Math.cos(sol + Math.PI));
  for (const a of tFail.agents) a.brain.forward = scriptedAimForward(wrong);
  guard = 0;
  while (tFail.episode === 0 && guard < 3000) {
    tFail.update();
    guard += 1;
  }
  assert(tFail.episode >= 1 || tFail.level >= 1, 'strict fail: episode 0 phải kết thúc');
  assert(tFail.strictMapIndex === 0, 'strict fail: không qua map khi trượt');
  assert(
    tFail.agents.every(
      (a) =>
        a.stats.strictMapClears === 0 &&
        a.stats.basicsTrials === 6 &&
        a.stats.basicsTrialHits === 0 &&
        a.stats.shotsFired === 6 * STRICT_BASICS_BULLETS &&
        a.stats.targetsHit === 0 &&
        a.fitness <= -6 * STRICT_BASICS_BULLETS * 400
    ),
    'strict fail: 0 hit, mỗi bản sao bắn hết 5 viên trượt và bị phạt nặng'
  );

  // 5. Không bật cờ → Cơ bản cũ giữ nguyên; resume giữ đúng level 0 khi TrainScreen truyền rõ.
  const tNormal = new Trainer({ popSize: 2, resume: false, instinct: false, onSave: () => {} });
  assert(!tNormal.strictBasics && tNormal.stageEpisodeTicks === 720, 'không bật strict: Cơ bản cũ giữ trần 720 tick');
  assert(tNormal.matches.every((m) => !m.strict && m.mapIndex === undefined), 'không bật strict: không đánh dấu strict');
  const resumed = new Trainer({
    popSize: 4,
    resume: true,
    initialBrain: instinctBrain(),
    initialGeneration: 3,
    initialLevel: 0,
    strictBasics: true,
    onSave: () => {},
  });
  assert(resumed.level === 0 && resumed.generation === 4, 'resume strict giữ level 0 khi initialLevel = 0');
  const legacyResumed = new Trainer({
    popSize: 4,
    resume: true,
    initialBrain: instinctBrain(),
    initialGeneration: 3,
    onSave: () => {},
  });
  assert(legacyResumed.level === 2, 'resume không initialLevel + gen > 0 vẫn vào Chiến trường như cũ');

  // 6. Chọn strict cho hồ sơ gen 812 (level 2): đưa về level 0, giữ nguyên trọng số, gen tiếp tục 813; resume strict giữ map.
  assert(
    resolveTrainingStart({ level: 2, trainMode: 'combat', strictMapIndex: 0 }, 'strict').level === 0,
    'resolveTrainingStart: hồ sơ combat level 2 chọn strict → level 0'
  );
  assert(
    resolveTrainingStart({ level: 2, trainMode: undefined, strictMapIndex: 0 }, 'strict').strictMapIndex === 0,
    'resolveTrainingStart: vào strict lần đầu → map 0'
  );
  const resStrict = resolveTrainingStart({ level: 0, trainMode: 'strict', strictMapIndex: 3 }, 'strict');
  assert(resStrict.strictBasics && resStrict.level === 0 && resStrict.strictMapIndex === 3, 'resolveTrainingStart: đang strict → resume level/map');
  const resStrictCombat = resolveTrainingStart({ level: 2, trainMode: 'strict', strictMapIndex: 1 }, 'strict');
  assert(resStrictCombat.level === 2, 'resolveTrainingStart: strict đã qua basics → resume level 2');
  const resNormal = resolveTrainingStart({ level: 2, trainMode: 'strict', strictMapIndex: 1 }, 'combat');
  assert(!resNormal.strictBasics && resNormal.level === 2 && resNormal.trainMode === 'combat', 'resolveTrainingStart: chọn thường giữ level');
  const tForce = new Trainer({
    popSize: 4,
    resume: true,
    initialBrain: instinctBrain(),
    initialGeneration: 812,
    initialLevel: 0,
    initialStrictMapIndex: 0,
    strictBasics: true,
    onSave: () => {},
  });
  assert(tForce.level === 0 && tForce.generation === 813, 'strict trên hồ sơ gen 812: vào level 0, gen 813');
  assert(tForce.champion?.sizes.join('-') === '33-24-4', 'strict trên hồ sơ cũ giữ nguyên bộ não/kiến trúc');
  assert(tForce.matches.every((m) => m.strict && m.mapIndex === 0), 'strict hồ sơ cũ: dùng map khắt khe 0');
  const tResumeMap = new Trainer({
    popSize: 4,
    resume: true,
    initialBrain: instinctBrain(),
    initialGeneration: 812,
    initialLevel: 0,
    initialStrictMapIndex: 2,
    strictBasics: true,
    onSave: () => {},
  });
  assert(tResumeMap.strictMapIndex === 2, 'resume strict giữ strictMapIndex đã lưu');
  assert(tResumeMap.matches.every((m) => m.strict && m.mapIndex === 2), 'resume strict dùng đúng map đã lưu');
  assert(
    resolveTrainingStart({ level: 0, trainMode: 'strict', strictMapIndex: 2 }, 'strict').strictMapIndex === 2,
    'resolveTrainingStart: resume strict trả đúng map 2'
  );
  console.log('[ok] strict basics: 6 bản sao 5/5 mới qua map, sai hướng bị phạt nặng, hồ sơ cũ vào thẳng strict, lưu map');
}

/* ───────────── main ───────────── */

function main(): void {
  testGenericNet();
  testInstinct();
  testResizeAndResolve();
  testStorage();
  testObserveAndSkills();
  testDecideOverride();
  testCreatePilot();
  testTrainerWiring();
  testNetV2();
  testStrictBasics();
  console.log('HYBRID TESTS OK');
}

main();

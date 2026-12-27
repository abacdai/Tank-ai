/**
 * brain.js — Mạng nơ-ron feedforward nhỏ (JavaScript thuần, chạy CPU) + mã hoá trạng thái/hành động.
 *
 * Kiến trúc gốc (SIZES): 33 input (16 tia cảm biến tầm xa 360° + 17 tín hiệu) → 24 hidden (tanh) → 4 output (tanh).
 * Phase 2: khi bật HYBRID_ASSIST ở chế độ observe/both, observe ghi thêm 7 đặc trưng kỹ năng
 * (input 33..39) và mạng có thể dùng lớp input rộng 40; các lớp ẩn/output cấu hình qua `sizes`.
 * Lưu trữ dùng khóa v3 có version; tự chuyển dữ liệu từ khóa legacy v2 khi nạp lần đầu.
 */
import { REVERSE_MULT, TANK_SPEED, hasLineOfSight, normalizeAngle, raycast, waypoint } from '../game/engine.ts';
import {
  DEFAULT_HYBRID_MODE,
  DEFAULT_NET_V2_HIDDEN,
  HYBRID_DODGE_DANGER_MIN,
  HYBRID_FIRE_SAFETY_MIN,
  HYBRID_LEAD_CONFIDENCE_MIN,
  HYBRID_LEAD_ERROR_MAX,
  HYBRID_OBSERVE_INPUTS,
} from './config.ts';
import { createDodgeAdvice, createLeadAimResult, dodgeAdvice, fireSafety, leadAim } from './skills.ts';

export const BASE_INPUTS = 33;
export const HYBRID_INPUTS = HYBRID_OBSERVE_INPUTS; // 40
export const SIZES = [BASE_INPUTS, 24, 4];
export const DECISION_TICKS = 3; // AI ra quyết định 20 lần/giây
export const STORAGE_KEY = 'mr_thank_ai_brain_v3';
export const LEGACY_STORAGE_KEY = 'mr_thank_ai_brain_v2';
export const STORAGE_VERSION = 3;

/** 16 tia cảm biến phủ đủ 360°, cách đều 22.5°, tính tương đối so với hướng thân xe. */
export const RAY_ANGLES = Array.from({ length: 16 }, (_, i) => -Math.PI + (i * Math.PI * 2) / 16);
const RAY_MAX = 1200; // phủ hết đường chéo sân (14×9 ô ≈ 1132px)

const MAX_LAYERS = 8;
const MAX_LAYER_SIZE = 512;

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

/** Chuẩn hoá & kiểm tra mảng kích thước các lớp (input → hidden... → output). */
function normalizeSizes(sizes) {
  if (!Array.isArray(sizes) || sizes.length < 2 || sizes.length > MAX_LAYERS) {
    throw new Error(`sizes không hợp lệ: cần mảng ${2}..${MAX_LAYERS} lớp`);
  }
  const out = new Array(sizes.length);
  for (let i = 0; i < sizes.length; i += 1) {
    const n = sizes[i];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_LAYER_SIZE) {
      throw new Error(`sizes không hợp lệ: lớp ${i} = ${String(n)} (cần số nguyên 1..${MAX_LAYER_SIZE})`);
    }
    out[i] = n;
  }
  return out;
}

const weightCount = (sizes) => {
  let n = 0;
  for (let layer = 1; layer < sizes.length; layer += 1) n += (sizes[layer - 1] + 1) * sizes[layer];
  return n;
};

/** Vị trí bắt đầu (offset) của trọng số lớp `layer` (1..L-1) trong mảng weights. */
function layerOffsets(sizes) {
  const offsets = new Array(sizes.length).fill(0);
  let k = 0;
  for (let layer = 1; layer < sizes.length; layer += 1) {
    offsets[layer] = k;
    k += (sizes[layer - 1] + 1) * sizes[layer];
  }
  return offsets;
}

export class NeuralNet {
  constructor(weights = null, sizes = SIZES) {
    this.sizes = normalizeSizes(sizes);
    const n = weightCount(this.sizes);
    if (weights !== null && weights !== undefined) {
      if (weights.length !== n) {
        throw new Error(
          `Số trọng số không khớp sizes [${this.sizes.join('-')}] (cần ${n}, nhận ${weights.length})`
        );
      }
      this.weights = Float32Array.from(weights);
    } else {
      this.weights = new Float32Array(n);
      for (let i = 0; i < n; i += 1) this.weights[i] = gauss() * 0.2;
    }
    this.buffers = [];
    for (let layer = 1; layer < this.sizes.length; layer += 1) {
      this.buffers.push(new Float32Array(this.sizes[layer]));
    }
    this.hidden = this.buffers[0];
    this.output = this.buffers[this.buffers.length - 1];
    this.score = undefined;
    this.origin = undefined;
    this.originPair = undefined;
  }

  forward(input) {
    const sizes = this.sizes;
    const w = this.weights;
    const buffers = this.buffers;
    let k = 0;
    let src = input;
    for (let layer = 1; layer < sizes.length; layer += 1) {
      const dst = buffers[layer - 1];
      const prev = sizes[layer - 1];
      const out = sizes[layer];
      for (let o = 0; o < out; o += 1) {
        let sum = w[k++]; // bias
        for (let i = 0; i < prev; i += 1) sum += src[i] * w[k++];
        dst[o] = Math.tanh(sum);
      }
      src = dst;
    }
    return this.output;
  }

  clone() {
    const child = new NeuralNet(this.weights, this.sizes);
    child.score = this.score;
    child.origin = undefined;
    child.originPair = undefined;
    return child;
  }

  /** rate: xác suất đột biến mỗi trọng số; strength: độ lệch chuẩn của nhiễu. */
  cloneMutated(rate = 0.1, strength = 0.35) {
    const child = this.clone();
    child.origin = undefined;
    child.originPair = undefined;
    const w = child.weights;
    for (let i = 0; i < w.length; i += 1) {
      if (Math.random() < rate) w[i] += gauss() * strength;
    }
    return child;
  }

  /** Lai đồng đều theo từng nơ-ron (giữ nguyên "tính năng" của mỗi nơ-ron). */
  crossover(other) {
    const otherSizes = other?.sizes;
    if (
      !otherSizes ||
      otherSizes.length !== this.sizes.length ||
      otherSizes.some((v, i) => v !== this.sizes[i]) ||
      other.weights.length !== this.weights.length
    ) {
      throw new Error(
        `Không thể lai hai bộ não khác kiến trúc: [${this.sizes.join('-')}] và ` +
          `[${otherSizes ? otherSizes.join('-') : 'không rõ'}]`
      );
    }
    const child = this.clone();
    child.score = undefined;
    child.origin = undefined;
    child.originPair = undefined;
    let k = 0;
    for (let layer = 1; layer < this.sizes.length; layer += 1) {
      for (let o = 0; o < this.sizes[layer]; o += 1) {
        const n = this.sizes[layer - 1] + 1;
        if (Math.random() < 0.5) child.weights.set(other.weights.subarray(k, k + n), k);
        k += n;
      }
    }
    return child;
  }

  toJSON() {
    return {
      sizes: this.sizes.slice(),
      weights: Array.from(this.weights, (v) => Math.round(v * 1e5) / 1e5),
    };
  }

  static fromJSON(data) {
    let obj;
    try {
      obj = typeof data === 'string' ? JSON.parse(data) : data;
    } catch (err) {
      throw new Error(`Bộ não không hợp lệ: JSON lỗi (${err instanceof Error ? err.message : String(err)})`);
    }
    if (!obj || typeof obj !== 'object') {
      throw new Error('Bộ não không hợp lệ: dữ liệu rỗng hoặc sai kiểu');
    }
    let sizes;
    try {
      sizes = normalizeSizes(obj.sizes);
    } catch (err) {
      throw new Error(`Bộ não không hợp lệ: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (sizes[sizes.length - 1] !== 4) {
      throw new Error(`Bộ não không hợp lệ: lớp output phải có 4 nơ-ron (nhận ${sizes[sizes.length - 1]})`);
    }
    if (!Array.isArray(obj.weights)) {
      throw new Error('Bộ não không hợp lệ: thiếu mảng weights');
    }
    const n = weightCount(sizes);
    if (obj.weights.length !== n) {
      throw new Error(
        `Bộ não không hợp lệ: số trọng số không khớp sizes [${sizes.join('-')}] (cần ${n}, nhận ${obj.weights.length})`
      );
    }
    for (let i = 0; i < n; i += 1) {
      const v = obj.weights[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new Error(`Bộ não không hợp lệ: weights[${i}] không phải số hữu hạn`);
      }
    }
    return new NeuralNet(obj.weights, sizes);
  }
}

/* ───────────── Cấu hình hybrid & chuyển đổi kiến trúc ───────────── */

/** Chuẩn hoá chế độ hybrid: off | override | observe | both. */
export function normalizeHybridMode(mode) {
  const raw = mode === undefined || mode === null ? DEFAULT_HYBRID_MODE : String(mode).trim().toLowerCase();
  if (raw === '' || raw === 'default') return DEFAULT_HYBRID_MODE;
  if (raw === 'off' || raw === 'override' || raw === 'observe' || raw === 'both') return raw;
  if (raw === 'on' || raw === 'true' || raw === '1') return 'override';
  console.warn(`[brain] hybridMode không hợp lệ "${String(mode)}", dùng "${DEFAULT_HYBRID_MODE}".`);
  return DEFAULT_HYBRID_MODE;
}

/** Trả về cờ hiệu lực của lớp hybrid theo cặp (hybridAssist, hybridMode). */
export function resolveHybrid(hybridAssist = false, hybridMode = DEFAULT_HYBRID_MODE) {
  const requested = normalizeHybridMode(hybridMode);
  const active = Boolean(hybridAssist) && requested !== 'off';
  const mode = active ? requested : 'off';
  return {
    active,
    mode,
    observe: active && (mode === 'observe' || mode === 'both'),
    override: active && (mode === 'override' || mode === 'both'),
  };
}

/** Chuẩn hoá danh sách lớp ẩn của NET_V2: 1..6 lớp, mỗi lớp số nguyên 1..512. */
function normalizeNetV2Hidden(hidden) {
  const raw = hidden === undefined || hidden === null ? DEFAULT_NET_V2_HIDDEN : hidden;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_LAYERS - 2) {
    throw new Error(
      `netV2Hidden không hợp lệ: cần mảng 1..${MAX_LAYERS - 2} lớp ẩn (ví dụ [48, 24]), nhận ${JSON.stringify(hidden)}`
    );
  }
  const out = new Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    const n = raw[i];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_LAYER_SIZE) {
      throw new Error(
        `netV2Hidden không hợp lệ: lớp ẩn ${i} = ${String(n)} (cần số nguyên 1..${MAX_LAYER_SIZE})`
      );
    }
    out[i] = n;
  }
  return out;
}

/**
 * Kích thước mạng cho cấu hình Trainer hiện tại.
 *  - Mặc định: [input, 24, 4] với input = 40 khi observe/both, 33 khi còn lại.
 *  - Phase 3 NET_V2 bật: [input, ...netV2Hidden, 4] (mặc định [input, 48, 24, 4]).
 */
export function resolveNetSizes(options = {}) {
  const hybrid = resolveHybrid(Boolean(options.hybridAssist), options.hybridMode);
  const inputs = hybrid.observe ? HYBRID_INPUTS : BASE_INPUTS;
  if (options.netV2) {
    const hidden = normalizeNetV2Hidden(options.netV2Hidden);
    return [inputs, ...hidden, 4];
  }
  return [inputs, 24, 4];
}

/**
 * Đổi độ rộng lớp input (giữ nguyên lớp ẩn/output): input mới thêm được khởi tạo 0,
 * input bị bỏ sẽ bị cắt; trọng số các lớp sau giữ nguyên.
 */
export function resizeBrainInputs(brain, newInputSize, options = {}) {
  const newIn = Number(newInputSize);
  if (!Number.isInteger(newIn) || newIn < 1 || newIn > MAX_LAYER_SIZE) {
    throw new Error(`Kích thước input không hợp lệ: ${String(newInputSize)}`);
  }
  const oldSizes = brain?.sizes;
  if (!Array.isArray(oldSizes) || oldSizes.length < 2) throw new Error('Bộ não không hợp lệ: thiếu sizes');
  if (oldSizes[0] === newIn) return brain;

  const targetSizes = [newIn, ...oldSizes.slice(1)];
  const oldIn = oldSizes[0];
  const hidden = oldSizes[1];
  const oldRow = oldIn + 1;
  const newRow = newIn + 1;
  const oldLayerEnd = hidden * oldRow;
  const newLayerEnd = hidden * newRow;
  const w = brain.weights;
  const nextWeights = new Float32Array(weightCount(targetSizes));
  const copy = Math.min(oldIn, newIn);
  for (let h = 0; h < hidden; h += 1) {
    const oldBase = h * oldRow;
    const newBase = h * newRow;
    nextWeights[newBase] = w[oldBase]; // bias
    for (let i = 0; i < copy; i += 1) {
      nextWeights[newBase + 1 + i] = w[oldBase + 1 + i];
    }
  }
  nextWeights.set(w.subarray(oldLayerEnd), newLayerEnd);

  const out = new NeuralNet(nextWeights, targetSizes);
  out.score = brain.score;
  out.origin = brain.origin;
  out.originPair = brain.originPair;
  if (options.warn !== false) {
    const tag = options.label ? `${options.label}: ` : '';
    const action =
      newIn > oldIn
        ? `mở rộng input ${oldIn}→${newIn} (trọng số input mới = 0)`
        : `thu gọn input ${oldIn}→${newIn} (bỏ input ${newIn}..${oldIn - 1})`;
    console.warn(
      `[brain] ${tag}đã ${action}; giữ nguyên lớp ẩn/output [${oldSizes.slice(1).join('-')}].`
    );
  }
  return out;
}

/** Chuyển brain sang kiến trúc đích; chỉ chấp nhận khác độ rộng input (33↔40), còn lại báo lỗi rõ. */
export function adaptBrainToSizes(brain, targetSizes, label = '') {
  if (!brain || !Array.isArray(brain.sizes) || !(brain.weights instanceof Float32Array)) {
    throw new Error(`Bộ não${label ? ` (${label})` : ''} không hợp lệ: thiếu sizes/weights`);
  }
  const target = normalizeSizes(targetSizes);
  const src = brain.sizes;
  if (src.length === target.length && src.every((v, i) => v === target[i])) return brain;
  const sameTail =
    src.length === target.length && src.slice(1).every((v, i) => v === target[i + 1]);
  if (!sameTail) {
    throw new Error(
      `Bộ não${label ? ` (${label})` : ''} có kiến trúc [${src.join('-')}] không tương thích với ` +
        `yêu cầu [${target.join('-')}]; chỉ hỗ trợ chuyển input ${BASE_INPUTS}↔${HYBRID_INPUTS} khi giữ ` +
        'nguyên lớp ẩn/output (brain 33↔40 kiểu cũ). Brain khác lớp ẩn (ví dụ NET_V2 [40-48-24-4] ' +
        'so với [40-24-4]) không chuyển tự động được: hãy train lại từ đầu hoặc nạp brain đúng kiến trúc.'
    );
  }
  return resizeBrainInputs(brain, target[0], { label });
}

/**
 * "Bản năng" viết tay (chỉ vài trọng số): đi theo hướng cần đi, ngắm trúng thì bắn.
 * Dùng để gieo một phần thế hệ đầu, GA sẽ cải tiến tiếp (né đạn, tránh tường, bắn nảy...).
 * Với mạng nhiều lớp, tín hiệu hidden 0..2 được chuyển tiếp qua các lớp ẩn trung gian;
 * với input rộng 40, các input kỹ năng 33..39 khởi tạo 0.
 */
export function instinctBrain(sizes = SIZES) {
  const target = normalizeSizes(sizes);
  if (target.length < 3) throw new Error('instinctBrain cần ít nhất 1 lớp ẩn (sizes.length >= 3)');
  if (target[target.length - 1] !== 4) throw new Error('instinctBrain cần lớp output có 4 nơ-ron');
  if (target[0] < BASE_INPUTS) throw new Error(`instinctBrain cần input >= ${BASE_INPUTS} (nhận ${target[0]})`);
  for (let layer = 1; layer < target.length - 1; layer += 1) {
    if (target[layer] < 3) throw new Error(`instinctBrain cần mỗi lớp ẩn >= 3 nơ-ron (lớp ${layer} = ${target[layer]})`);
  }

  const weights = new Float32Array(weightCount(target));
  const offsets = layerOffsets(target);
  const firstRow = target[0] + 1;
  const l1 = offsets[1];
  // h0 = lệch hướng tới waypoint (sin) ← input 24; h1 = đúng hướng (cos) ← input 25;
  // h2 = đã ngắm trúng ← input 32 (bias -1.5)
  weights[l1 + 0 * firstRow + 1 + 24] = 2;
  weights[l1 + 1 * firstRow + 1 + 25] = 2;
  weights[l1 + 2 * firstRow + 1 + 32] = 3;
  weights[l1 + 2 * firstRow] = -1.5;

  // Chuyển tiếp hidden 0..2 qua các lớp ẩn trung gian (nếu mạng sâu hơn 1 lớp ẩn)
  for (let layer = 2; layer < target.length - 1; layer += 1) {
    const off = offsets[layer];
    const row = target[layer - 1] + 1;
    const count = Math.min(3, target[layer]);
    for (let j = 0; j < count; j += 1) weights[off + j * row + 1 + j] = 1;
  }

  // Lớp output: throttle ← h1 (2, bias -0.8); turn ← h0 (3); fire ← h2 (4, bias -1)
  const outLayer = target.length - 1;
  const outOff = offsets[outLayer];
  const outRow = target[outLayer - 1] + 1;
  weights[outOff + 0 * outRow + 0] = -0.8;
  weights[outOff + 0 * outRow + 1 + 1] = 2;
  weights[outOff + 1 * outRow + 1 + 0] = 3;
  weights[outOff + 3 * outRow + 0] = -1;
  weights[outOff + 3 * outRow + 1 + 2] = 4;

  return new NeuralNet(weights, target);
}

/* ───────────── Lưu / nạp / xuất / nhập (v3 + migrate v2) ───────────── */

let legacyMigrationWarned = false;

function getStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function setWindowBest(data) {
  if (typeof window !== 'undefined') window.BEST_BRAIN = data;
}

function clearWindowBest() {
  if (typeof window !== 'undefined') delete window.BEST_BRAIN;
}

/** Trả về { brain, meta } hoặc null nếu chưa từng train. Tự chuyển v2 → v3 (giữ khóa cũ). */
export function loadBest() {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const brain = NeuralNet.fromJSON(parsed);
      const meta = { ...parsed, version: STORAGE_VERSION };
      setWindowBest(meta);
      return { brain, meta };
    }
    const legacyRaw = storage.getItem(LEGACY_STORAGE_KEY);
    if (!legacyRaw) return null;
    const legacyMeta = JSON.parse(legacyRaw);
    const brain = NeuralNet.fromJSON(legacyMeta);
    const migrated = { ...legacyMeta, version: STORAGE_VERSION, ...brain.toJSON() };
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(migrated));
    } catch (err) {
      console.warn('Không lưu được bộ não đã chuyển đổi sang v3:', err);
    }
    if (!legacyMigrationWarned) {
      legacyMigrationWarned = true;
      console.warn(
        `[brain] Đã chuyển bộ não đã lưu từ "${LEGACY_STORAGE_KEY}" sang "${STORAGE_KEY}" ` +
          `(version ${STORAGE_VERSION}); khóa cũ được giữ nguyên.`
      );
    }
    setWindowBest(migrated);
    return { brain, meta: migrated };
  } catch (err) {
    console.warn('Không đọc được bộ não đã lưu:', err);
    return null;
  }
}

export function saveBest(brain, info = {}) {
  const data = { ...info, version: STORAGE_VERSION, ...brain.toJSON() };
  setWindowBest(data);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('Không lưu được bộ não:', err);
    }
  }
  return data;
}

export function exportBrain() {
  const best = loadBest();
  return best ? JSON.stringify(best.meta) : null;
}

export function importBrain(json) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  const brain = NeuralNet.fromJSON(obj);
  return saveBest(brain, {
    generation: obj?.generation ?? 0,
    fitness: obj?.fitness ?? 0,
    level: obj?.level ?? 0,
  });
}

export function clearBest() {
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
      storage.removeItem(LEGACY_STORAGE_KEY);
    } catch (err) {
      console.warn('Không xoá được bộ não đã lưu:', err);
    }
  }
  clearWindowBest();
}

/** Cho phép thao tác qua DevTools: exportBrain(), importBrain(json), clearBrain(). */
export function installBrainConsole() {
  if (typeof window === 'undefined') return;
  window.exportBrain = exportBrain;
  window.importBrain = importBrain;
  window.clearBrain = clearBest;
  loadBest();
}

/* ───────────── Kỹ năng hybrid (quan sát + override) ───────────── */

export function createHybridSkills() {
  return {
    danger: 0,
    dodgeThrottle: 0,
    dodgeTurn: 0,
    evadeAngle: 0,
    evadeSin: 0,
    evadeCos: 0,
    leadValid: false,
    leadLos: false,
    leadError: 0,
    leadSin: 0,
    leadCos: 0,
    leadConfidence: 0,
    fireSafety: 1,
  };
}

const sharedDodge = createDodgeAdvice();
const sharedLead = createLeadAimResult();
const sharedObserveSkills = createHybridSkills();
const sharedDecisionSkills = createHybridSkills();

/**
 * Tính gói kỹ năng cho 1 xe tại trạng thái hiện tại (dùng chung scratch module, không lưu lại lâu dài).
 * Không mutate tank/bullets; ghi kết quả vào `out` (mặc định object mới).
 */
export function computeHybridSkills(maze, tank, tanks, bullets, out = createHybridSkills()) {
  const dodge = dodgeAdvice(maze, tank, tanks, bullets, { out: sharedDodge });
  let enemy = null;
  let enemyD = Infinity;
  for (let i = 0; i < tanks.length; i += 1) {
    const t = tanks[i];
    if (t === tank || !t.alive) continue;
    const d = Math.hypot(t.x - tank.x, t.y - tank.y);
    if (d < enemyD) {
      enemyD = d;
      enemy = t;
    }
  }
  const lead = leadAim(maze, tank, enemy, { out: sharedLead });
  const safety = fireSafety(maze, tank);

  out.danger = dodge.danger;
  out.dodgeThrottle = dodge.throttle;
  out.dodgeTurn = dodge.turn;
  out.evadeAngle = dodge.evadeAngle;
  out.evadeSin = dodge.danger > 0 ? Math.sin(dodge.evadeAngle) : 0;
  out.evadeCos = dodge.danger > 0 ? Math.cos(dodge.evadeAngle) : 0;
  out.leadValid = lead.valid;
  out.leadLos = lead.los;
  out.leadError = lead.valid ? lead.error : 0;
  out.leadSin = lead.valid ? Math.sin(lead.error) : 0;
  out.leadCos = lead.valid ? Math.cos(lead.error) : 0;
  out.leadConfidence = lead.valid ? lead.confidence : 0;
  out.fireSafety = safety;
  return out;
}

/** Ghi 7 đặc trưng kỹ năng vào input 33..39. */
function writeHybridFeatures(out, skills) {
  out[33] = skills.danger;
  out[34] = skills.evadeSin;
  out[35] = skills.evadeCos;
  out[36] = skills.leadSin;
  out[37] = skills.leadCos;
  out[38] = skills.fireSafety;
  out[39] = skills.leadConfidence;
}

/* ───────────── Trạng thái (input) và hành động (output) ───────────── */

/**
 * Lấy trạng thái trực tiếp từ toạ độ game:
 *  0-15 : 16 tia cảm biến tường 360° (gần = 1, tầm phủ hết sân)
 *  16-17: sin/cos góc thân xe (nòng gắn liền thân)
 *  18-21: địch gần nhất: khoảng cách, sin/cos góc tương đối, có đường ngắm
 *  22-23: vận tốc tương đối của địch theo đường ngắm (chuẩn hoá theo TANK_SPEED):
 *         22 = phương ngang (vuông góc đường ngắm), 23 = phương dọc (ra xa +, lại gần -)
 *  24-25: sin/cos hướng cần đi tới địch (vòng qua mê cung nếu bị tường che)
 *  26-31: 2 viên đạn nguy hiểm nhất: độ gần, sin/cos hướng tới đạn
 *  32   : đã ngắm trúng (thấy địch và nòng chỉ đúng)
 *  33   : danger của dodgeAdvice (0..1)
 *  34-35: sin/cos evadeAngle (0 nếu danger = 0)
 *  36-37: sin/cos sai lệch leadAim (0 nếu không có mục tiêu hợp lệ)
 *  38   : fireSafety (0..1)
 *  39   : leadAim.confidence (0..1)
 *
 * 7 đặc trưng 33..39 chỉ được ghi khi `out.length >= 40` hoặc khi truyền `skillsOut`.
 * `options.skipSkills = true`: bỏ qua tính kỹ năng (các feature 33..39 giữ 0) — Trainer dùng cho
 * giai đoạn Cơ bản/Tìm đường để không tốn chi phí và không can thiệp ngoài Chiến trường.
 */
export function observe(maze, tank, tanks, bullets, out = new Float32Array(BASE_INPUTS), skillsOut = null, options = null) {
  out.fill(0);
  for (let i = 0; i < RAY_ANGLES.length; i += 1) {
    out[i] = 1 - raycast(maze, tank.x, tank.y, tank.angle + RAY_ANGLES[i], RAY_MAX) / RAY_MAX;
  }
  out[16] = Math.sin(tank.angle);
  out[17] = Math.cos(tank.angle);

  let enemy = null;
  let enemyD = Infinity;
  for (const t of tanks) {
    if (t === tank || !t.alive) continue;
    const d = Math.hypot(t.x - tank.x, t.y - tank.y);
    if (d < enemyD) {
      enemyD = d;
      enemy = t;
    }
  }
  if (enemy) {
    const rel = normalizeAngle(Math.atan2(enemy.y - tank.y, enemy.x - tank.x) - tank.angle);
    out[18] = Math.min(1, enemyD / 600);
    out[19] = Math.sin(rel);
    out[20] = Math.cos(rel);
    const los = hasLineOfSight(maze, tank.x, tank.y, enemy.x, enemy.y);
    out[21] = los ? 1 : 0;
    // Vận tốc địch chiếu lên phương ngang (vuông góc) & phương dọc đường ngắm
    const invD = enemyD > 1e-6 ? 1 / enemyD : 0;
    const dirX = (enemy.x - tank.x) * invD;
    const dirY = (enemy.y - tank.y) * invD;
    const evx = enemy.vx ?? 0;
    const evy = enemy.vy ?? 0;
    const vPerp = (evx * -dirY + evy * dirX) / TANK_SPEED;
    const vAlong = (evx * dirX + evy * dirY) / TANK_SPEED;
    out[22] = Math.max(-1, Math.min(1, vPerp));
    out[23] = Math.max(-1, Math.min(1, vAlong));
    // Hướng cần đi: thẳng tới địch nếu thấy, ngược lại đi vòng theo mê cung
    const goal = los ? enemy : waypoint(maze, tank.x, tank.y, enemy.x, enemy.y);
    const way = Math.atan2(goal.y - tank.y, goal.x - tank.x) - tank.angle;
    out[24] = Math.sin(way);
    out[25] = Math.cos(way);
    out[32] = !enemy.isGoal && los && Math.abs(normalizeAngle(rel)) < 0.14 ? 1 : 0;
  }

  // Đạn nguy hiểm: đang bay tới và sẽ lướt sát, hoặc đang ở rất gần — bỏ qua đạn bị tường chắn
  let d1 = Infinity;
  let d2 = Infinity;
  let b1 = null;
  let b2 = null;
  let scanBullets = false;
  for (const b of bullets) {
    if (b.ownerId === tank.id && b.selfGrace > 0) continue;
    const dx = tank.x - b.x;
    const dy = tank.y - b.y;
    const d = Math.hypot(dx, dy);
    if (d > 260) continue;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed < 1e-6) continue;
    const along = (dx * b.vx + dy * b.vy) / speed;
    const miss = Math.abs(dx * b.vy - dy * b.vx) / speed;
    if (!(d < 70 || (along > 0 && miss < 45))) continue;
    if (along > 0) {
      const reach = 15 + (b.radius ?? 4.5);
      const checkDist = Math.max(0, along - reach);
      if (checkDist > 1) {
        const wallDist = raycast(maze, b.x, b.y, Math.atan2(b.vy, b.vx), checkDist + 2);
        if (wallDist < checkDist - 0.5) continue;
      }
    }
    if (d < d1) {
      d2 = d1;
      b2 = b1;
      d1 = d;
      b1 = b;
    } else if (d < d2) {
      d2 = d;
      b2 = b;
    }
  }
  for (let i = 0; i < 2; i += 1) {
    const b = i === 0 ? b1 : b2;
    if (!b) continue;
    const rel = Math.atan2(b.y - tank.y, b.x - tank.x) - tank.angle;
    out[26 + i * 3] = 1 - (i === 0 ? d1 : d2) / 260;
    out[27 + i * 3] = Math.sin(rel);
    out[28 + i * 3] = Math.cos(rel);
  }

  // Phase 2: 7 đặc trưng kỹ năng cho input rộng 40 hoặc khi caller cần snapshot kỹ năng
  if ((!options || !options.skipSkills) && (out.length >= HYBRID_INPUTS || skillsOut)) {
    const skills = computeHybridSkills(maze, tank, tanks, bullets, skillsOut ?? sharedObserveSkills);
    if (out.length >= HYBRID_INPUTS) writeHybridFeatures(out, skills);
  }

  return out;
}

const THROTTLE_ENTER = 0.35;
const THROTTLE_HOLD = 0.1;

/**
 * output[0] tiến/lùi (hysteresis 2 ngưỡng 0.35/0.10 chống spam W/S)
 * output[1] rẽ trái/phải · output[2] chỉnh nòng tinh (xoay thân chậm) · output[3] bắn
 *
 * `context` (Phase 2): nếu `context.hybridAssist` bật và mode override/both thì áp lớp an toàn:
 *  - danger >= 0.15 → dùng lệnh né của dodgeAdvice thay cho throttle/turn của mạng
 *  - fireSafety < 0.35 → cấm khai hỏa
 *  - lead hợp lệ + LOS + confidence >= 0.6 + |lead.error| <= 0.09 + fireSafety >= 0.35 → cho phép bắn
 * Context có thể truyền sẵn `skills` (từ observe/computeHybridSkills) hoặc trạng thái thô
 * (maze, tank, tanks, bullets) để tự tính.
 */
export function decide(brain, inputs, prevThrottle = 0, context = null) {
  const o = brain.forward(inputs);
  const v = o[0];
  let throttle = 0;
  if (prevThrottle > 0) {
    throttle = v < -THROTTLE_ENTER ? -REVERSE_MULT : v > THROTTLE_HOLD ? 1 : 0;
  } else if (prevThrottle < 0) {
    throttle = v > THROTTLE_ENTER ? 1 : v < -THROTTLE_HOLD ? -REVERSE_MULT : 0;
  } else {
    throttle = v > THROTTLE_ENTER ? 1 : v < -THROTTLE_ENTER ? -REVERSE_MULT : 0;
  }
  let turn = Math.max(-1, Math.min(1, o[1] + o[2] * 0.35));
  let fire = o[3] > 0;

  if (context && context.hybridAssist) {
    const hybrid = resolveHybrid(true, context.hybridMode);
    if (hybrid.override) {
      let skills = context.skills ?? null;
      if (!skills && context.maze && context.tank && context.tanks && context.bullets) {
        skills = computeHybridSkills(
          context.maze,
          context.tank,
          context.tanks,
          context.bullets,
          sharedDecisionSkills
        );
      }
      if (skills) {
        if (skills.danger >= HYBRID_DODGE_DANGER_MIN) {
          throttle = skills.dodgeThrottle;
          turn = Math.max(-1, Math.min(1, skills.dodgeTurn));
        }
        if (skills.fireSafety < HYBRID_FIRE_SAFETY_MIN) {
          fire = false;
        } else if (
          skills.leadValid &&
          skills.leadLos &&
          skills.leadConfidence >= HYBRID_LEAD_CONFIDENCE_MIN &&
          Math.abs(skills.leadError) <= HYBRID_LEAD_ERROR_MAX &&
          skills.fireSafety >= HYBRID_FIRE_SAFETY_MIN
        ) {
          fire = true;
        }
      }
    }
  }

  return { throttle, turn, fire };
}

/** Bộ điều khiển cho 1 xe trong trận (cache quyết định + prevThrottle; evilMode chỉ ảnh hưởng lúc chơi với Bot). */
export function createPilot(brain, options = {}) {
  const evilMode = Boolean(options?.evilMode);
  const hybrid = resolveHybrid(Boolean(options?.hybridAssist), options?.hybridMode);
  const stepWait = evilMode ? Math.max(1, DECISION_TICKS - 1) : DECISION_TICKS;
  const fireThreshold = evilMode ? -0.18 : 0;
  const inputSize = brain.sizes?.[0] ?? BASE_INPUTS;
  const inputs = new Float32Array(inputSize);
  const skills = createHybridSkills();
  const context = { hybridAssist: hybrid.active, hybridMode: hybrid.mode, skills };
  let ctl = { throttle: 0, turn: 0, fire: false };
  let prevThrottle = 0;
  let wait = 0;
  let quiet = 0; // số quyết định liên tiếp không bắn
  let hunt = 0;
  const guide = instinctBrain();
  return (maze, tank, tanks, bullets) => {
    if (wait <= 0) {
      const needSkills = inputSize >= HYBRID_INPUTS || hybrid.override;
      observe(maze, tank, tanks, bullets, inputs, needSkills ? skills : null);
      const ctx = hybrid.active ? context : null;
      ctl = decide(brain, inputs, prevThrottle, ctx);
      if (evilMode && !ctl.fire && brain.output[3] > fireThreshold) {
        if (!(hybrid.override && skills.fireSafety < HYBRID_FIRE_SAFETY_MIN)) {
          ctl = { ...ctl, fire: true };
        }
      }
      // Lưới an toàn khi chơi: 5 giây không bắn phát nào (đi lạc/quay vòng) → tạm dùng bản năng đi tìm địch
      quiet = ctl.fire ? 0 : quiet + 1;
      if (quiet > 100) {
        hunt = 80;
        quiet = 0;
      }
      if (hunt > 0) {
        hunt -= 1;
        ctl = decide(guide, inputs, prevThrottle, ctx);
        if (ctl.fire) hunt = 0;
      }
      prevThrottle = ctl.throttle;
      wait = stepWait;
    }
    wait -= 1;
    return ctl;
  };
}

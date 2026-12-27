/**
 * brain.js — Mạng nơ-ron feedforward nhỏ (JavaScript thuần, chạy CPU) + mã hoá trạng thái/hành động.
 * 33 input (16 tia cảm biến tầm xa 360° + 17 tín hiệu) → 24 hidden (tanh) → 4 output (tanh)
 */
import { REVERSE_MULT, TANK_SPEED, hasLineOfSight, normalizeAngle, raycast, waypoint } from '../game/engine.ts';

export const SIZES = [33, 24, 4];
export const DECISION_TICKS = 3; // AI ra quyết định 20 lần/giây
export const STORAGE_KEY = 'mr_thank_ai_brain_v2';

/** 16 tia cảm biến phủ đủ 360°, cách đều 22.5°, tính tương đối so với hướng thân xe. */
export const RAY_ANGLES = Array.from({ length: 16 }, (_, i) => -Math.PI + (i * Math.PI * 2) / 16);
const RAY_MAX = 1200; // phủ hết đường chéo sân (14×9 ô ≈ 1132px)

const weightCount = (s) => s.slice(1).reduce((n, out, i) => n + (s[i] + 1) * out, 0);
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

export class NeuralNet {
  constructor(weights) {
    const n = weightCount(SIZES);
    if (weights) {
      this.weights = Float32Array.from(weights);
    } else {
      this.weights = new Float32Array(n);
      for (let i = 0; i < n; i += 1) this.weights[i] = gauss() * 0.2;
    }
    this.hidden = new Float32Array(SIZES[1]);
    this.output = new Float32Array(SIZES[2]);
  }

  forward(input) {
    const w = this.weights;
    let k = 0;
    let src = input;
    for (let layer = 1; layer < SIZES.length; layer += 1) {
      const dst = layer === 1 ? this.hidden : this.output;
      for (let o = 0; o < SIZES[layer]; o += 1) {
        let sum = w[k++]; // bias
        for (let i = 0; i < SIZES[layer - 1]; i += 1) sum += src[i] * w[k++];
        dst[o] = Math.tanh(sum);
      }
      src = dst;
    }
    return this.output;
  }

  clone() {
    const child = new NeuralNet(this.weights);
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
    const child = this.clone();
    child.score = undefined;
    child.origin = undefined;
    child.originPair = undefined;
    let k = 0;
    for (let layer = 1; layer < SIZES.length; layer += 1) {
      for (let o = 0; o < SIZES[layer]; o += 1) {
        const n = SIZES[layer - 1] + 1;
        if (Math.random() < 0.5) child.weights.set(other.weights.subarray(k, k + n), k);
        k += n;
      }
    }
    return child;
  }

  toJSON() {
    return { sizes: SIZES, weights: Array.from(this.weights, (v) => Math.round(v * 1e5) / 1e5) };
  }

  static fromJSON(data) {
    const obj = typeof data === 'string' ? JSON.parse(data) : data;
    if (
      !obj ||
      !Array.isArray(obj.sizes) ||
      obj.sizes.join() !== SIZES.join() ||
      !Array.isArray(obj.weights) ||
      obj.weights.length !== weightCount(SIZES) ||
      !obj.weights.every(Number.isFinite)
    ) {
      throw new Error(`Bộ não không hợp lệ (cần sizes ${SIZES.join('-')})`);
    }
    return new NeuralNet(obj.weights);
  }
}

/**
 * "Bản năng" viết tay (chỉ vài trọng số): đi theo hướng cần đi, ngắm trúng thì bắn.
 * Dùng để gieo một phần thế hệ đầu, GA sẽ cải tiến tiếp (né đạn, tránh tường, bắn nảy...).
 */
export function instinctBrain() {
  const brain = new NeuralNet(new Float32Array(weightCount(SIZES)));
  const [inputs, hidden, outputs] = SIZES;
  const inW = (h, i, v) => (brain.weights[h * (inputs + 1) + (i < 0 ? 0 : 1 + i)] = v);
  const outW = (o, h, v) => (brain.weights[hidden * (inputs + 1) + o * (hidden + 1) + (h < 0 ? 0 : 1 + h)] = v);
  inW(0, 24, 2); // h0 = lệch hướng tới waypoint (sin)
  inW(1, 25, 2); // h1 = đúng hướng tới waypoint (cos)
  inW(2, 32, 3); // h2 = đã ngắm trúng (LOS + cùng hướng)
  inW(2, -1, -1.5);
  if (outputs >= 4) {
    outW(0, 1, 2);
    outW(0, -1, -0.8);
    outW(1, 0, 3);
    outW(3, 2, 4);
    outW(3, -1, -1);
  }
  return brain;
}

/* ───────────── Lưu / nạp / xuất / nhập ───────────── */

/** Trả về { brain, meta } hoặc null nếu chưa từng train. */
export function loadBest() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const meta = JSON.parse(raw);
    const brain = NeuralNet.fromJSON(meta);
    window.BEST_BRAIN = meta;
    return { brain, meta };
  } catch (err) {
    console.warn('Không đọc được bộ não đã lưu:', err);
    return null;
  }
}

export function saveBest(brain, info = {}) {
  const data = { ...info, ...brain.toJSON() };
  window.BEST_BRAIN = data;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn('Không lưu được bộ não:', err);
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
  return saveBest(brain, { generation: obj.generation ?? 0, fitness: obj.fitness ?? 0, level: obj.level ?? 0 });
}

export function clearBest() {
  localStorage.removeItem(STORAGE_KEY);
  delete window.BEST_BRAIN;
}

/** Cho phép thao tác qua DevTools: exportBrain(), importBrain(json), clearBrain(). */
export function installBrainConsole() {
  window.exportBrain = exportBrain;
  window.importBrain = importBrain;
  window.clearBrain = clearBest;
  loadBest();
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
 */
export function observe(maze, tank, tanks, bullets, out = new Float32Array(SIZES[0])) {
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

  return out;
}

const THROTTLE_ENTER = 0.35;
const THROTTLE_HOLD = 0.1;

/**
 * output[0] tiến/lùi (hysteresis 2 ngưỡng 0.35/0.10 chống spam W/S)
 * output[1] rẽ trái/phải · output[2] chỉnh nòng tinh (xoay thân chậm) · output[3] bắn
 */
export function decide(brain, inputs, prevThrottle = 0) {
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
  return {
    throttle,
    turn: Math.max(-1, Math.min(1, o[1] + o[2] * 0.35)),
    fire: o[3] > 0,
  };
}

/** Bộ điều khiển cho 1 xe trong trận (cache quyết định + prevThrottle; evilMode chỉ ảnh hưởng lúc chơi với Bot). */
export function createPilot(brain, options = {}) {
  const evilMode = Boolean(options?.evilMode);
  const stepWait = evilMode ? Math.max(1, DECISION_TICKS - 1) : DECISION_TICKS;
  const fireThreshold = evilMode ? -0.18 : 0;
  const inputs = new Float32Array(SIZES[0]);
  let ctl = { throttle: 0, turn: 0, fire: false };
  let prevThrottle = 0;
  let wait = 0;
  let quiet = 0; // số quyết định liên tiếp không bắn
  let hunt = 0;
  const guide = instinctBrain();
  return (maze, tank, tanks, bullets) => {
    if (wait <= 0) {
      observe(maze, tank, tanks, bullets, inputs);
      ctl = decide(brain, inputs, prevThrottle);
      if (evilMode && !ctl.fire && brain.output[3] > fireThreshold) {
        ctl = { ...ctl, fire: true };
      }
      // Lưới an toàn khi chơi: 5 giây không bắn phát nào (đi lạc/quay vòng) → tạm dùng bản năng đi tìm địch
      quiet = ctl.fire ? 0 : quiet + 1;
      if (quiet > 100) {
        hunt = 80;
        quiet = 0;
      }
      if (hunt > 0) {
        hunt -= 1;
        ctl = decide(guide, inputs, prevThrottle);
        if (ctl.fire) hunt = 0;
      }
      prevThrottle = ctl.throttle;
      wait = stepWait;
    }
    wait -= 1;
    return ctl;
  };
}

/**
 * skills.ts — Phase 2 HYBRID_ASSIST: các kỹ năng dự đoán đường đạn, né đạn, bắn đón và an toàn khai hỏa.
 *
 * Toàn bộ mô phỏng dùng đúng hằng số / thứ tự bước của engine thật (không sửa engine.ts):
 *  - predictBulletPath: sao chép chính xác vòng lặp stepBullets (TTL, selfGrace, tối đa 3 substep,
 *    nảy tường với offset 0.4 theo pháp tuyến, kiểm tra va chạm xe bằng hình chiếu lên đoạn đạn).
 *  - dodgeAdvice: thử một lưới nhỏ lệnh lái (moveTank thật) cho tới khi đạn địch hết hại được xe.
 *  - leadAim: giải điểm đón đầu theo vận tốc địch bằng BULLET_SPEED, kiểm tra LOS tới điểm đón.
 *  - fireSafety: mô phỏng phát bắn hiện tại (kể cả dội nòng) xem đạn có quay lại bắn chính mình không.
 *
 * Chú ý: các hàm dùng scratch dùng chung ở module (không tái nhập / không gọi song song đệ quy)
 * để giữ hot loop gần như không cấp phát bộ nhớ. Mọi hàm đều không ghi vào tank/bullet đầu vào.
 */
import {
  BARREL_LENGTH,
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_TTL,
  DT,
  REVERSE_MULT,
  TANK_RADIUS,
  TANK_SPEED,
  cellIndex,
  clamp,
  hasLineOfSight,
  moveTank,
  normalizeAngle,
  type Control,
} from '../game/engine.ts';
import type { BulletState, MazeData, TankState, WallRect } from '../shared/gameTypes.ts';

/** Các hằng số hành vi (có thể dùng cho A/B tuning). */
export const SELF_GRACE = 0.3;
export const DODGE_HORIZON_TICKS = 36; // 0.6 giây
export const FIRE_SAFETY_HORIZON_TICKS = 75; // 1.25 giây
export const LEAD_MAX_FLIGHT_TICKS = 60; // 1 giây
export const DODGE_HIT_RADIUS = TANK_RADIUS + BULLET_RADIUS;

/* ───────────────────────── Walls near (bản sao cache của engine) ───────────────────────── */

const bucketCache = new WeakMap<MazeData, WallRect[][]>();

function wallsNear(maze: MazeData, x: number, y: number): WallRect[] {
  let buckets = bucketCache.get(maze);
  if (!buckets) {
    const m = 30;
    buckets = [];
    for (let r = 0; r < maze.rows; r += 1) {
      for (let c = 0; c < maze.cols; c += 1) {
        const x0 = c * maze.cellSize - m;
        const y0 = r * maze.cellSize - m;
        const x1 = (c + 1) * maze.cellSize + m;
        const y1 = (r + 1) * maze.cellSize + m;
        buckets.push(maze.walls.filter((w) => w.x < x1 && w.x + w.w > x0 && w.y < y1 && w.y + w.h > y0));
      }
    }
    bucketCache.set(maze, buckets);
  }
  return buckets[cellIndex(maze, x, y)];
}

/* ───────────────────────── Sweep (bản sao không cấp phát của engine) ───────────────────────── */

interface SweepResult {
  hit: boolean;
  t: number;
  nx: number;
  ny: number;
}

const sweepOut: SweepResult = { hit: false, t: 1, nx: 0, ny: 0 };

/** Quét đoạn (x,y)+(dx,dy) với các tường (đã nở bởi bán kính đạn e). Ghi kết quả vào sweepOut. */
function sweepWalls(x: number, y: number, dx: number, dy: number, walls: WallRect[], e: number): boolean {
  let bestT = Infinity;
  let bestNx = 0;
  let bestNy = 0;
  for (let i = 0; i < walls.length; i += 1) {
    const w = walls[i];
    let tmin = -Infinity;
    let tmax = Infinity;
    let nx = 0;
    let ny = 0;
    if (dx !== 0) {
      const a = (w.x - e - x) / dx;
      const b = (w.x + w.w + e - x) / dx;
      tmin = a < b ? a : b;
      tmax = a > b ? a : b;
      nx = dx > 0 ? -1 : 1;
    } else if (x <= w.x - e || x >= w.x + w.w + e) {
      continue;
    }
    if (dy !== 0) {
      const a = (w.y - e - y) / dy;
      const b = (w.y + w.h + e - y) / dy;
      const lo = a < b ? a : b;
      if (lo > tmin) {
        tmin = lo;
        nx = 0;
        ny = dy > 0 ? -1 : 1;
      }
      const hi = a > b ? a : b;
      if (hi < tmax) tmax = hi;
    } else if (y <= w.y - e || y >= w.y + w.h + e) {
      continue;
    }
    if (tmin > tmax || tmin < 0 || tmin > 1) continue;
    if (tmin < bestT) {
      bestT = tmin;
      bestNx = nx;
      bestNy = ny;
    }
  }
  if (bestT === Infinity) {
    sweepOut.hit = false;
    sweepOut.t = 1;
    sweepOut.nx = 0;
    sweepOut.ny = 0;
    return false;
  }
  sweepOut.hit = true;
  sweepOut.t = bestT;
  sweepOut.nx = bestNx;
  sweepOut.ny = bestNy;
  return true;
}

/* ───────────────────────── predictBulletPath ───────────────────────── */

export interface BulletLike {
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ttl: number;
  selfGrace: number;
  radius?: number;
  bounces?: number;
}

export interface BulletPrediction {
  /** Xe đầu tiên bị đạn chạm (theo đúng thứ tự mảng tanks của engine), null nếu không trúng. */
  hitTankId: string | null;
  /** Tick (1-based, tính từ lần stepBullets kế tiếp) xảy ra va chạm; -1 nếu không trúng. */
  hitTick: number;
  /** Vị trí đạn lúc callback onHit (trước khi cộng bước substep va chạm) — khớp engine. */
  hitX: number;
  hitY: number;
  endX: number;
  endY: number;
  endVx: number;
  endVy: number;
  endTtl: number;
  /** Số lần nảy tường trong dự đoán. */
  bounces: number;
  /** Tick xảy ra lần nảy đầu tiên; -1 nếu không nảy. */
  firstBounceTick: number;
  firstBounceX: number;
  firstBounceY: number;
  ticksSimulated: number;
  expired: boolean;
  stoppedByBounceCap: boolean;
}

export interface PredictBulletOptions {
  /** Số tick tối đa mô phỏng (mặc định 60). */
  maxTicks?: number;
  /** Giới hạn số lần nảy (mặc định không giới hạn; TTL đã giới hạn tự nhiên). */
  maxBounces?: number;
  /** Tái sử dụng object kết quả để tránh cấp phát. */
  out?: BulletPrediction;
}

export function createBulletPrediction(): BulletPrediction {
  return {
    hitTankId: null,
    hitTick: -1,
    hitX: 0,
    hitY: 0,
    endX: 0,
    endY: 0,
    endVx: 0,
    endVy: 0,
    endTtl: 0,
    bounces: 0,
    firstBounceTick: -1,
    firstBounceX: 0,
    firstBounceY: 0,
    ticksSimulated: 0,
    expired: false,
    stoppedByBounceCap: false,
  };
}

/**
 * Dự đoán đường bay của 1 viên đạn trong tương lai bằng đúng vật lý stepBullets.
 * Không mutate bullet/tanks. Trả về object `out` (hoặc object mới nếu không truyền).
 */
export function predictBulletPath(
  maze: MazeData,
  bullet: BulletLike,
  tanks: TankState[] = [],
  options: PredictBulletOptions = {}
): BulletPrediction {
  const out = options.out ?? createBulletPrediction();
  const maxTicks = Math.max(0, Math.floor(options.maxTicks ?? 60));
  const maxBounces = options.maxBounces === undefined ? Infinity : Math.max(0, options.maxBounces);

  let x = bullet.x;
  let y = bullet.y;
  let vx = bullet.vx;
  let vy = bullet.vy;
  let ttl = bullet.ttl;
  let selfGrace = bullet.selfGrace;
  const radius = bullet.radius ?? BULLET_RADIUS;
  const ownerId = bullet.ownerId;
  const reach = TANK_RADIUS + BULLET_RADIUS;
  const reach2 = reach * reach;

  let bounces = 0;
  let firstBounceTick = -1;
  let firstBounceX = 0;
  let firstBounceY = 0;
  let hitTankId: string | null = null;
  let hitTick = -1;
  let hitX = 0;
  let hitY = 0;
  let expired = false;
  let stoppedByBounceCap = false;
  let ticksSimulated = 0;

  for (let tick = 1; tick <= maxTicks; tick += 1) {
    ticksSimulated = tick;
    ttl -= DT;
    if (selfGrace > 0) selfGrace -= DT;
    if (ttl <= 0) {
      expired = true;
      break;
    }
    let remaining = DT;
    for (let sub = 0; sub < 3 && remaining > 1e-6; sub += 1) {
      const dx = vx * remaining;
      const dy = vy * remaining;
      const wall = sweepWalls(x, y, dx, dy, wallsNear(maze, x, y), radius);
      const tWall = wall ? sweepOut.t : 1;
      const wallNx = wall ? sweepOut.nx : 0;
      const wallNy = wall ? sweepOut.ny : 0;
      const len2 = dx * dx + dy * dy;

      let victim: TankState | null = null;
      let victimT = tWall + 1e-6;
      for (let k = 0; k < tanks.length; k += 1) {
        const tank = tanks[k];
        if (!tank.alive || (tank.id === ownerId && selfGrace > 0)) continue;
        const t = clamp(((tank.x - x) * dx + (tank.y - y) * dy) / len2, 0, 1);
        const ex = tank.x - x - dx * t;
        const ey = tank.y - y - dy * t;
        if (t < victimT && ex * ex + ey * ey <= reach2) {
          victim = tank;
          victimT = t;
        }
      }
      if (victim) {
        hitTankId = victim.id;
        hitTick = tick;
        hitX = x;
        hitY = y;
        break;
      }
      if (!wall) {
        x += dx;
        y += dy;
        break;
      }
      x += dx * tWall + wallNx * 0.4;
      y += dy * tWall + wallNy * 0.4;
      if (wallNx) vx = -vx;
      else vy = -vy;
      bounces += 1;
      if (firstBounceTick < 0) {
        firstBounceTick = tick;
        firstBounceX = x;
        firstBounceY = y;
      }
      selfGrace = 0;
      remaining *= 1 - tWall;
      if (bounces >= maxBounces) {
        stoppedByBounceCap = true;
        break;
      }
    }
    if (hitTankId !== null || stoppedByBounceCap) break;
  }

  out.hitTankId = hitTankId;
  out.hitTick = hitTick;
  out.hitX = hitX;
  out.hitY = hitY;
  out.endX = x;
  out.endY = y;
  out.endVx = vx;
  out.endVy = vy;
  out.endTtl = ttl;
  out.bounces = bounces;
  out.firstBounceTick = firstBounceTick;
  out.firstBounceX = firstBounceX;
  out.firstBounceY = firstBounceY;
  out.ticksSimulated = ticksSimulated;
  out.expired = expired;
  out.stoppedByBounceCap = stoppedByBounceCap;
  return out;
}

/* ───────────────────────── Phóng thử (bản sao tryFire không mutate) ───────────────────────── */

export interface ProbeShot extends BulletLike {
  radius: number;
  bounces: number;
  maxTtl: number;
}

const probeShot: ProbeShot = {
  ownerId: '',
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  ttl: BULLET_TTL,
  maxTtl: BULLET_TTL,
  selfGrace: SELF_GRACE,
  radius: BULLET_RADIUS,
  bounces: 0,
};

/** Tính trạng thái viên đạn nếu xe bắn ngay lúc này (không trừ cooldown / không thêm vào mảng). */
export function launchProbeShot(maze: MazeData, tank: TankState, out: ProbeShot = probeShot): ProbeShot {
  let vx = Math.cos(tank.angle) * BULLET_SPEED;
  let vy = Math.sin(tank.angle) * BULLET_SPEED;
  const dx = Math.cos(tank.angle) * BARREL_LENGTH;
  const dy = Math.sin(tank.angle) * BARREL_LENGTH;
  let t = 1;
  const hit = sweepWalls(tank.x, tank.y, dx, dy, wallsNear(maze, tank.x, tank.y), BULLET_RADIUS);
  if (hit) {
    t = Math.max(0.05, sweepOut.t - 0.05);
    if (sweepOut.nx) vx = -vx;
    else vy = -vy;
  }
  out.ownerId = tank.id;
  out.x = tank.x + dx * t;
  out.y = tank.y + dy * t;
  out.vx = vx;
  out.vy = vy;
  out.ttl = BULLET_TTL;
  out.maxTtl = BULLET_TTL;
  out.selfGrace = SELF_GRACE;
  out.radius = BULLET_RADIUS;
  out.bounces = 0;
  return out;
}

/* ───────────────────────── leadAim ───────────────────────── */

export interface LeadAimResult {
  /** Có mục tiêu sống hay không. */
  valid: boolean;
  /** Điểm đón dự kiến (toạ độ thế giới). */
  x: number;
  y: number;
  /** Góc nòng để bắn tới điểm đón (radian thế giới). */
  angle: number;
  /** Sai lệch góc nòng hiện tại so với góc đón: normalizeAngle(angle - tank.angle). */
  error: number;
  /** Sai lệch nếu bắn thẳng vào vị trí hiện tại của địch: normalizeAngle(directAngle - tank.angle). */
  directError: number;
  /** Khoảng cách hiện tại tới địch (px). */
  distance: number;
  /** Khoảng cách tới điểm đón (px). */
  leadDistance: number;
  /** Thời gian bay dự kiến (giây) và số tick tương ứng. */
  flightSec: number;
  flightTicks: number;
  /** Có đường ngắm thông từ xe tới điểm đón (kiểm tra 2 tia mép như hasLineOfSight). */
  los: boolean;
  /** Độ tin cậy 0..1 của phát bắn đón (LOS + tốc độ địch + thời gian bay). */
  confidence: number;
}

export interface LeadAimOptions {
  out?: LeadAimResult;
  /** Số vòng lặp cố định điểm đón (mặc định 3). */
  iterations?: number;
}

export function createLeadAimResult(): LeadAimResult {
  return {
    valid: false,
    x: 0,
    y: 0,
    angle: 0,
    error: 0,
    directError: 0,
    distance: 0,
    leadDistance: 0,
    flightSec: 0,
    flightTicks: 0,
    los: false,
    confidence: 0,
  };
}

/**
 * Tính góc bắn đón đầu địch đang di chuyển với vận tốc (evx, evy).
 * Không dự đoán địch đổi hướng / đâm tường — chỉ dùng cho mục tiêu đang di chuyển ổn định.
 */
export function leadAim(
  maze: MazeData,
  tank: TankState,
  enemy: TankState | null | undefined,
  options: LeadAimOptions = {}
): LeadAimResult {
  const out = options.out ?? createLeadAimResult();
  if (!enemy || !enemy.alive) {
    out.valid = false;
    out.x = 0;
    out.y = 0;
    out.angle = 0;
    out.error = 0;
    out.directError = 0;
    out.distance = 0;
    out.leadDistance = 0;
    out.flightSec = 0;
    out.flightTicks = 0;
    out.los = false;
    out.confidence = 0;
    return out;
  }

  const dx = enemy.x - tank.x;
  const dy = enemy.y - tank.y;
  const dist = Math.hypot(dx, dy);
  const evx = enemy.vx ?? 0;
  const evy = enemy.vy ?? 0;
  const bulletSpeed = BULLET_SPEED;
  const iterations = Math.max(1, Math.floor(options.iterations ?? 3));
  let flight = dist / bulletSpeed;
  let px = enemy.x;
  let py = enemy.y;
  for (let i = 0; i < iterations; i += 1) {
    px = enemy.x + evx * flight;
    py = enemy.y + evy * flight;
    flight = Math.hypot(px - tank.x, py - tank.y) / bulletSpeed;
  }
  px = enemy.x + evx * flight;
  py = enemy.y + evy * flight;
  const leadDist = Math.hypot(px - tank.x, py - tank.y);
  flight = leadDist / bulletSpeed;

  const directAngle = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
  const aimAngle = Math.atan2(py - tank.y, px - tank.x);
  const los = leadDist > 1 && hasLineOfSight(maze, tank.x, tank.y, px, py);
  const enemySpeed = Math.hypot(evx, evy);
  const uncertainty = clamp(enemySpeed * flight / 160, 0, 1);
  const errorFactor = 1 - uncertainty;
  const timeFactor = clamp(1 - flight / 0.9, 0, 1);
  const confidence = los ? clamp(0.35 + 0.45 * errorFactor + 0.2 * timeFactor, 0, 1) : 0;

  out.valid = true;
  out.x = px;
  out.y = py;
  out.angle = aimAngle;
  out.error = normalizeAngle(aimAngle - tank.angle);
  out.directError = normalizeAngle(directAngle - tank.angle);
  out.distance = dist;
  out.leadDistance = leadDist;
  out.flightSec = flight;
  out.flightTicks = Math.ceil(flight / DT);
  out.los = los;
  out.confidence = confidence;
  return out;
}

/* ───────────────────────── fireSafety ───────────────────────── */

const firePrediction = createBulletPrediction();

/**
 * Độ an toàn khai hỏa 0..1 (1 = không tự bắn trúng mình trong horizon, 0 = rất nguy hiểm).
 * Mô phỏng viên đạn bắn ra ngay lúc này (kể cả dội nòng) bay nảy tường và kiểm tra va chạm với chính xe.
 */
export function fireSafety(
  maze: MazeData,
  tank: TankState,
  options: { horizon?: number; out?: BulletPrediction } = {}
): number {
  if (!tank.alive) return 1;
  const horizon = Math.max(1, Math.floor(options.horizon ?? FIRE_SAFETY_HORIZON_TICKS));
  const probe = launchProbeShot(maze, tank, probeShot);
  const pred = predictBulletPath(maze, probe, [tank], {
    maxTicks: horizon,
    out: options.out ?? firePrediction,
  });
  if (pred.hitTankId === tank.id && pred.hitTick > 0) {
    return clamp((pred.hitTick - 1) / horizon, 0, 1);
  }
  return 1;
}

/* ───────────────────────── dodgeAdvice ───────────────────────── */

export interface DodgeAdvice {
  /** 0..1: nguy hiểm nếu tiếp tục quán tính hiện tại (0 = an toàn trong horizon). */
  danger: number;
  /** Tick va chạm dự kiến của lệnh cơ sở (giữ quán tính, turn=0); -1 nếu không trúng. */
  hitTick: number;
  /** Lệnh lái gợi ý để né (throttle, turn). */
  throttle: number;
  turn: number;
  /** Lệnh gợi ý có né được hoàn toàn trong horizon không. */
  safe: boolean;
  /** Lệnh gợi ý kéo dài thời gian sống hơn lệnh cơ sở. */
  improved: boolean;
  /** Hướng di chuyển của lệnh né so với góc thân xe hiện tại (radian, normalize). */
  evadeAngle: number;
  horizon: number;
}

export interface DodgeOptions {
  horizon?: number;
  out?: DodgeAdvice;
}

export function createDodgeAdvice(): DodgeAdvice {
  return {
    danger: 0,
    hitTick: -1,
    throttle: 0,
    turn: 0,
    safe: true,
    improved: false,
    evadeAngle: 0,
    horizon: DODGE_HORIZON_TICKS,
  };
}

/** Lưới lệnh lái thử khi đang bị đạn đe dọa (ưu tiên lệnh đơn giản, ít đổi hướng). */
const DODGE_ACTIONS: Array<[number, number]> = [
  [1, 0],
  [-REVERSE_MULT, 0],
  [0, 0],
  [1, 1],
  [1, -1],
  [-REVERSE_MULT, 1],
  [-REVERSE_MULT, -1],
  [0, 1],
  [0, -1],
  [0.6, 1],
  [0.6, -1],
];

/** Scratch dùng chung (không tái nhập). */
interface SimBullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ttl: number;
  selfGrace: number;
  radius: number;
  ownerId: string;
  bounces: number;
}

const simTank = {
  id: '',
  x: 0,
  y: 0,
  angle: 0,
  vx: 0,
  vy: 0,
  alive: true,
  cooldown: 0,
  recoil: 0,
  invulnerableTimer: 0,
} as unknown as TankState;
const simCtl: Control = { throttle: 0, turn: 0, fire: false };
const simBullets: SimBullet[] = [];
const simSourceBullets: BulletLike[] = [];
let simSourceCount = 0;
let simEndDx = 0;
let simEndDy = 0;

function ensureSimBullet(idx: number): SimBullet {
  let b = simBullets[idx];
  if (!b) {
    b = { x: 0, y: 0, vx: 0, vy: 0, ttl: 0, selfGrace: 0, radius: BULLET_RADIUS, ownerId: '', bounces: 0 };
    simBullets[idx] = b;
  }
  return b;
}

/**
 * Mô phỏng xe (clone của tank) chạy horizon tick với lệnh (throttle, turn) dưới làn đạn hiện tại.
 * Trả về tick va chạm đầu tiên (1..horizon) hoặc -1 nếu không trúng; ghi vị trí cuối vào simEndDx/Dy.
 * Chỉ kiểm tra va chạm với chính xe này (các xe khác không ảnh hưởng đường đạn trong mô phỏng né).
 */
function simulateEvasive(maze: MazeData, tank: TankState, throttle: number, turn: number, horizon: number): number {
  simTank.id = tank.id;
  simTank.x = tank.x;
  simTank.y = tank.y;
  simTank.angle = tank.angle;
  simTank.vx = tank.vx;
  simTank.vy = tank.vy;
  simTank.cooldown = 0;
  simTank.recoil = 0;
  simTank.invulnerableTimer = tank.invulnerableTimer;
  const reach = TANK_RADIUS + BULLET_RADIUS;
  const reach2 = reach * reach;
  const count = simSourceCount;
  for (let i = 0; i < count; i += 1) {
    const src = simSourceBullets[i];
    const b = ensureSimBullet(i);
    b.x = src.x;
    b.y = src.y;
    b.vx = src.vx;
    b.vy = src.vy;
    b.ttl = src.ttl;
    b.selfGrace = src.selfGrace;
    b.radius = src.radius ?? BULLET_RADIUS;
    b.ownerId = src.ownerId;
    b.bounces = 0;
  }
  simCtl.throttle = throttle;
  simCtl.turn = turn;

  for (let tick = 1; tick <= horizon; tick += 1) {
    moveTank(simTank, simCtl, maze, DT);
    simEndDx = simTank.x - tank.x;
    simEndDy = simTank.y - tank.y;

    for (let i = 0; i < count; i += 1) {
      const b = simBullets[i];
      b.ttl -= DT;
      if (b.selfGrace > 0) b.selfGrace -= DT;
      if (b.ttl <= 0) continue;
      let remaining = DT;
      let hit = false;
      for (let sub = 0; sub < 3 && remaining > 1e-6; sub += 1) {
        const dx = b.vx * remaining;
        const dy = b.vy * remaining;
        const wall = sweepWalls(b.x, b.y, dx, dy, wallsNear(maze, b.x, b.y), b.radius);
        const tWall = wall ? sweepOut.t : 1;
        const wallNx = wall ? sweepOut.nx : 0;
        const wallNy = wall ? sweepOut.ny : 0;
        const len2 = dx * dx + dy * dy;
        // Kiểm tra va chạm với xe tại vị trí SAU khi xe di chuyển trong tick này (đúng thứ tự Trainer/engine)
        if (!(b.ownerId === simTank.id && b.selfGrace > 0) && len2 > 1e-12) {
          const t = clamp(((simTank.x - b.x) * dx + (simTank.y - b.y) * dy) / len2, 0, 1);
          const ex = simTank.x - b.x - dx * t;
          const ey = simTank.y - b.y - dy * t;
          if (t < tWall + 1e-6 && ex * ex + ey * ey <= reach2) {
            hit = true;
            break;
          }
        }
        if (!wall) {
          b.x += dx;
          b.y += dy;
          break;
        }
        b.x += dx * tWall + wallNx * 0.4;
        b.y += dy * tWall + wallNy * 0.4;
        if (wallNx) b.vx = -b.vx;
        else b.vy = -b.vy;
        b.bounces += 1;
        b.selfGrace = 0;
        remaining *= 1 - tWall;
      }
      if (hit) {
        simEndDx = simTank.x - tank.x;
        simEndDy = simTank.y - tank.y;
        return tick;
      }
    }
  }
  return -1;
}

/**
 * Gợi ý né đạn: kiểm tra quán tính hiện tại (throttle theo chiều đang chạy, turn=0);
 * nếu nguy hiểm, thử lưới 11 lệnh lái bằng moveTank thật + đạn thật và chọn lệnh sống lâu nhất.
 * Trả về danger 0 nhanh nếu không có viên đạn nào đủ gần để tới được xe trong horizon.
 */
export function dodgeAdvice(
  maze: MazeData,
  tank: TankState,
  tanks: TankState[],
  bullets: BulletState[],
  options: DodgeOptions = {}
): DodgeAdvice {
  const out = options.out ?? createDodgeAdvice();
  const horizon = Math.max(1, Math.floor(options.horizon ?? DODGE_HORIZON_TICKS));
  out.horizon = horizon;
  out.danger = 0;
  out.hitTick = -1;
  out.throttle = 0;
  out.turn = 0;
  out.safe = true;
  out.improved = false;
  out.evadeAngle = 0;
  if (!tank.alive) return out;
  void tanks;

  // Lọc nhanh đạn có thể tới xe trong horizon (bán kính tối đa = quãng bay + vùng va chạm)
  const maxReach = BULLET_SPEED * horizon * DT + TANK_RADIUS + BULLET_RADIUS + 4;
  const maxReach2 = maxReach * maxReach;
  let count = 0;
  for (let i = 0; i < bullets.length; i += 1) {
    const b = bullets[i];
    if (b.ttl <= 0) continue;
    const dx = b.x - tank.x;
    const dy = b.y - tank.y;
    if (dx * dx + dy * dy > maxReach2) continue;
    if (Math.abs(b.vx) + Math.abs(b.vy) < 1e-6) continue;
    simSourceBullets[count] = b;
    count += 1;
  }
  simSourceCount = count;
  if (count === 0) return out;

  const cosA = Math.cos(tank.angle);
  const sinA = Math.sin(tank.angle);
  const alongVel = tank.vx * cosA + tank.vy * sinA;
  const baseThrottle = alongVel > 5 ? 1 : alongVel < -5 ? -REVERSE_MULT : 0;

  const baseHit = simulateEvasive(maze, tank, baseThrottle, 0, horizon);
  if (baseHit < 0) return out;

  out.hitTick = baseHit;
  out.danger = clamp(1 - (baseHit - 1) / horizon, 0, 1);
  out.throttle = baseThrottle;
  out.turn = 0;
  let bestScore = baseHit;
  let bestSafe = false;
  let bestThrottle = baseThrottle;
  let bestTurn = 0;
  let bestDx = simEndDx;
  let bestDy = simEndDy;

  for (let a = 0; a < DODGE_ACTIONS.length; a += 1) {
    const act = DODGE_ACTIONS[a];
    const throttle = act[0];
    const turn = act[1];
    // Lệnh trùng lệnh cơ sở thì bỏ qua
    if (throttle === baseThrottle && turn === 0) continue;
    const hit = simulateEvasive(maze, tank, throttle, turn, horizon);
    const score = hit < 0 ? horizon + 1 : hit;
    if (score > bestScore) {
      bestScore = score;
      bestSafe = hit < 0;
      bestThrottle = throttle;
      bestTurn = turn;
      bestDx = simEndDx;
      bestDy = simEndDy;
      // An toàn là điểm tối đa (horizon + 1): lệnh an toàn đầu tiên theo thứ tự đã là lựa chọn cuối
      // (các lệnh an toàn sau có cùng điểm, không ghi đè) → dừng sớm để giảm chi phí mỗi quyết định.
      if (bestSafe) break;
    }
  }

  out.safe = bestSafe;
  out.improved = bestScore > baseHit;
  out.throttle = bestThrottle;
  out.turn = bestTurn;
  if (bestSafe || out.improved) {
    if (Math.abs(bestDx) + Math.abs(bestDy) > 1) {
      out.evadeAngle = normalizeAngle(Math.atan2(bestDy, bestDx) - tank.angle);
    } else {
      const moveAngle = bestThrottle < -0.01 ? tank.angle + Math.PI : tank.angle;
      out.evadeAngle = normalizeAngle(moveAngle - tank.angle);
    }
  } else {
    // Không lệnh nào tốt hơn quán tính: hướng né gợi ý theo chiều di chuyển hiện tại
    out.evadeAngle = baseThrottle < -0.01 ? Math.PI : 0;
  }
  return out;
}

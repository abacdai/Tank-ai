/**
 * Lõi vật lý/logic tối giản: tường, xe tăng, đạn. KHÔNG có code vẽ.
 * Dùng chung cho chế độ "Chơi với Bot", nền menu và Train AI.
 */
import type {
  BulletState,
  ClientInputState,
  GameEvent,
  GameWorldState,
  MatchConfig,
  MazeData,
  TankColorId,
  TankSkinId,
  TankState,
  WallRect,
} from '../shared/gameTypes.ts';

export const DT = 1 / 60;
export const CELL = 68;
export const COLS = 14;
export const ROWS = 9;
export const WALL_T = 6;
export const TANK_RADIUS = 15;
export const BARREL_LENGTH = 23;
export const TANK_SPEED = 150;
export const REVERSE_MULT = 0.72;
export const TURN_SPEED = 3.45;
export const BULLET_SPEED = 215;
export const BULLET_RADIUS = 4.5;
export const BULLET_TTL = 9.5;
export const MAX_BULLETS = 5;
export const FIRE_COOLDOWN = 0.22;
const SELF_GRACE = 0.3;

/** Lệnh điều khiển chung cho người, bot và AI. */
export interface Control {
  throttle: number; // -0.72 (lùi) .. 1 (tiến)
  turn: number; // -1 .. 1 (joystick cảm ứng có thể tới 1.85)
  fire: boolean;
}

export const IDLE: Control = { throttle: 0, turn: 0, fire: false };

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/* ───────────────────────── Mê cung ───────────────────────── */

function openCount(m: { hWalls: boolean[][]; vWalls: boolean[][] }, c: number, r: number): number {
  return (
    (m.hWalls[r][c] ? 0 : 1) +
    (m.hWalls[r + 1][c] ? 0 : 1) +
    (m.vWalls[r][c] ? 0 : 1) +
    (m.vWalls[r][c + 1] ? 0 : 1)
  );
}

/** Gộp các đoạn tường thẳng hàng thành một hình chữ nhật để giảm số phép va chạm. */
export function buildWalls(cols: number, rows: number, h: boolean[][], v: boolean[][]): WallRect[] {
  const walls: WallRect[] = [];
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!h[r][c]) continue;
      const start = c;
      while (c + 1 < cols && h[r][c + 1]) c += 1;
      walls.push({
        x: start * CELL - WALL_T / 2,
        y: r * CELL - WALL_T / 2,
        w: (c - start + 1) * CELL + WALL_T,
        h: WALL_T,
      });
    }
  }
  for (let c = 0; c <= cols; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      if (!v[r][c]) continue;
      const start = r;
      while (r + 1 < rows && v[r + 1][c]) r += 1;
      walls.push({
        x: c * CELL - WALL_T / 2,
        y: start * CELL - WALL_T / 2,
        w: WALL_T,
        h: (r - start + 1) * CELL + WALL_T,
      });
    }
  }
  return walls;
}

/**
 * DFS "cây sinh trưởng" (nhiều nhánh cụt, ngóc ngách) rồi chỉ mở thêm ít tường.
 * Mọi ô luôn thông nhau vì việc mở tường không bao giờ tạo vùng kín.
 */
export function generateMaze(cols = COLS, rows = ROWS): MazeData {
  const hWalls = Array.from({ length: rows + 1 }, () => new Array<boolean>(cols).fill(true));
  const vWalls = Array.from({ length: rows }, () => new Array<boolean>(cols + 1).fill(true));
  const seen = new Uint8Array(cols * rows);
  const first = Math.floor(Math.random() * cols * rows);
  seen[first] = 1;
  const active = [first];

  while (active.length) {
    // 68% đi sâu (hành lang dài), 32% rẽ nhánh từ ô bất kỳ (nhiều ngóc ngách hơn)
    const idx = Math.random() < 0.68 ? active.length - 1 : Math.floor(Math.random() * active.length);
    const cur = active[idx];
    const c = cur % cols;
    const r = Math.floor(cur / cols);
    const next: number[] = [];
    if (r > 0 && !seen[cur - cols]) next.push(cur - cols);
    if (r < rows - 1 && !seen[cur + cols]) next.push(cur + cols);
    if (c > 0 && !seen[cur - 1]) next.push(cur - 1);
    if (c < cols - 1 && !seen[cur + 1]) next.push(cur + 1);
    if (!next.length) {
      active.splice(idx, 1);
      continue;
    }
    const n = next[Math.floor(Math.random() * next.length)];
    if (n === cur - cols) hWalls[r][c] = false;
    else if (n === cur + cols) hWalls[r + 1][c] = false;
    else if (n === cur - 1) vWalls[r][c] = false;
    else vWalls[r][c + 1] = false;
    seen[n] = 1;
    active.push(n);
  }

  // Mở bớt khoảng 36% ngõ cụt + 5% tường ngẫu nhiên để vừa phức tạp hơn vừa có đường vòng thông suốt
  const maze = { hWalls, vWalls };
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (openCount(maze, c, r) !== 1 || Math.random() > 0.36) continue;
      const options: Array<() => void> = [];
      if (r > 0 && hWalls[r][c]) options.push(() => (hWalls[r][c] = false));
      if (r < rows - 1 && hWalls[r + 1][c]) options.push(() => (hWalls[r + 1][c] = false));
      if (c > 0 && vWalls[r][c]) options.push(() => (vWalls[r][c] = false));
      if (c < cols - 1 && vWalls[r][c + 1]) options.push(() => (vWalls[r][c + 1] = false));
      options[Math.floor(Math.random() * options.length)]?.();
    }
  }
  for (let r = 1; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) if (Math.random() < 0.05) hWalls[r][c] = false;
  }
  for (let r = 0; r < rows; r += 1) {
    for (let c = 1; c < cols; c += 1) if (Math.random() < 0.05) vWalls[r][c] = false;
  }

  return {
    cols,
    rows,
    cellSize: CELL,
    wallThickness: WALL_T,
    width: cols * CELL,
    height: rows * CELL,
    hWalls,
    vWalls,
    walls: buildWalls(cols, rows, hWalls, vWalls),
    theme: 'classic',
  };
}

/* ───────────────────────── Truy vấn mê cung ───────────────────────── */

const bucketCache = new WeakMap<MazeData, WallRect[][]>();

/** Chỉ các tường gần ô chứa (x, y) — tránh duyệt toàn bộ mê cung mỗi tick. */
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

export function cellIndex(maze: MazeData, x: number, y: number): number {
  const c = clamp(Math.floor(x / maze.cellSize), 0, maze.cols - 1);
  const r = clamp(Math.floor(y / maze.cellSize), 0, maze.rows - 1);
  return r * maze.cols + c;
}

/** Tia cảm biến: khoảng cách tới tường đầu tiên, duyệt theo lưới (DDA) nên rất rẻ. */
export function raycast(maze: MazeData, x: number, y: number, angle: number, maxDist: number): number {
  const cs = maze.cellSize;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let c = clamp(Math.floor(x / cs), 0, maze.cols - 1);
  let r = clamp(Math.floor(y / cs), 0, maze.rows - 1);
  const stepC = dx > 0 ? 1 : -1;
  const stepR = dy > 0 ? 1 : -1;
  const deltaX = Math.abs(dx) < 1e-9 ? Infinity : cs / Math.abs(dx);
  const deltaY = Math.abs(dy) < 1e-9 ? Infinity : cs / Math.abs(dy);
  let tX = deltaX === Infinity ? Infinity : ((dx > 0 ? (c + 1) * cs - x : x - c * cs) / cs) * deltaX;
  let tY = deltaY === Infinity ? Infinity : ((dy > 0 ? (r + 1) * cs - y : y - r * cs) / cs) * deltaY;

  for (;;) {
    if (tX < tY) {
      if (tX >= maxDist) return maxDist;
      if (maze.vWalls[r][dx > 0 ? c + 1 : c]) return Math.max(0, tX - WALL_T / 2);
      c += stepC;
      tX += deltaX;
    } else {
      if (tY >= maxDist) return maxDist;
      if (maze.hWalls[dy > 0 ? r + 1 : r][c]) return Math.max(0, tY - WALL_T / 2);
      r += stepR;
      tY += deltaY;
    }
    if (c < 0 || r < 0 || c >= maze.cols || r >= maze.rows) return maxDist;
  }
}

export function hasLineOfSight(maze: MazeData, x1: number, y1: number, x2: number, y2: number): boolean {
  const d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 1) return true;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  // Hai tia ở hai mép viên đạn: tránh bắn quẹt góc tường rồi dội về mình
  const ox = (-(y2 - y1) / d) * BULLET_RADIUS;
  const oy = ((x2 - x1) / d) * BULLET_RADIUS;
  return raycast(maze, x1 + ox, y1 + oy, angle, d) >= d - 0.5 && raycast(maze, x1 - ox, y1 - oy, angle, d) >= d - 0.5;
}

const fieldCache = new WeakMap<MazeData, Map<number, Int16Array>>();

/** Khoảng cách (số ô) từ mọi ô tới ô đích, có cache. */
export function distanceField(maze: MazeData, target: number): Int16Array {
  let byTarget = fieldCache.get(maze);
  if (!byTarget) fieldCache.set(maze, (byTarget = new Map()));
  let field = byTarget.get(target);
  if (field) return field;
  field = new Int16Array(maze.cols * maze.rows).fill(-1);
  field[target] = 0;
  const queue = [target];
  for (let head = 0; head < queue.length; head += 1) {
    for (const n of neighbors(maze, queue[head])) {
      if (field[n] < 0) {
        field[n] = field[queue[head]] + 1;
        queue.push(n);
      }
    }
  }
  byTarget.set(target, field);
  return field;
}

export function neighbors(maze: MazeData, i: number): number[] {
  const c = i % maze.cols;
  const r = Math.floor(i / maze.cols);
  const out: number[] = [];
  if (!maze.hWalls[r][c] && r > 0) out.push(i - maze.cols);
  if (!maze.hWalls[r + 1][c] && r < maze.rows - 1) out.push(i + maze.cols);
  if (!maze.vWalls[r][c] && c > 0) out.push(i - 1);
  if (!maze.vWalls[r][c + 1] && c < maze.cols - 1) out.push(i + 1);
  return out;
}

export function cellCenter(maze: MazeData, i: number): { x: number; y: number } {
  return {
    x: ((i % maze.cols) + 0.5) * maze.cellSize,
    y: (Math.floor(i / maze.cols) + 0.5) * maze.cellSize,
  };
}

/** Điểm cần hướng tới để đi từ (x, y) đến mục tiêu mà không xuyên tường. */
export function waypoint(maze: MazeData, x: number, y: number, tx: number, ty: number) {
  const from = cellIndex(maze, x, y);
  const to = cellIndex(maze, tx, ty);
  if (from === to) return { x: tx, y: ty };
  const field = distanceField(maze, to);
  let best = from;
  for (const n of neighbors(maze, from)) if (field[n] < field[best]) best = n;
  const p = cellCenter(maze, best);
  // Chưa canh giữa hành lang thì về tâm ô hiện tại trước để không cạ góc tường
  const here = cellCenter(maze, from);
  const offAxis = Math.abs(p.x - here.x) > 1 ? Math.abs(y - here.y) : Math.abs(x - here.x);
  return offAxis > 14 ? here : p;
}

/* ───────────────────────── Xe tăng & đạn ───────────────────────── */

export function createTank(id: string, x: number, y: number, angle: number, extra: Partial<TankState> = {}): TankState {
  return {
    id,
    name: id,
    color: 'crimson',
    skinId: 'classic',
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    alive: true,
    score: 0,
    isBot: false,
    botDifficulty: 'normal',
    activePowerUp: null,
    powerUpAmmo: 0,
    hasShield: false,
    maxBullets: MAX_BULLETS,
    cooldown: 0,
    recoil: 0,
    invulnerableTimer: 0.6,
    ...extra,
  };
}

export function controlFromInput(tank: TankState, inp: ClientInputState): Control {
  const jx = inp.joyX ?? 0;
  const jy = inp.joyY ?? 0;
  const mag = Math.hypot(jx, jy);
  if (mag > 0.14) {
    const diff = normalizeAngle(Math.atan2(jy, jx) - tank.angle);
    return {
      turn: clamp(diff / (TURN_SPEED * DT), -1.85, 1.85),
      throttle: Math.min(1, mag) * Math.max(0.12, Math.cos(diff)),
      fire: inp.fire,
    };
  }
  return {
    turn: (inp.right ? 1 : 0) - (inp.left ? 1 : 0),
    throttle: (inp.up ? 1 : 0) - (inp.down ? REVERSE_MULT : 0),
    fire: inp.fire,
  };
}

/** Di chuyển 1 tick. Trả về true nếu xe đụng tường. */
export function moveTank(tank: TankState, ctl: Control, maze: MazeData, dt: number): boolean {
  if (tank.cooldown > 0) tank.cooldown -= dt;
  if (tank.recoil > 0) tank.recoil = Math.max(0, tank.recoil - dt * 6);
  if (tank.invulnerableTimer > 0) tank.invulnerableTimer -= dt;

  tank.angle = normalizeAngle(tank.angle + ctl.turn * TURN_SPEED * dt);
  tank.vx = Math.cos(tank.angle) * TANK_SPEED * ctl.throttle;
  tank.vy = Math.sin(tank.angle) * TANK_SPEED * ctl.throttle;
  tank.x += tank.vx * dt;
  tank.y += tank.vy * dt;
  return resolveWalls(tank, maze);
}

export function resolveWalls(tank: TankState, maze: MazeData): boolean {
  let bumped = false;
  const walls = wallsNear(maze, tank.x, tank.y);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < walls.length; i += 1) {
      const w = walls[i];
      const cx = clamp(tank.x, w.x, w.x + w.w);
      const cy = clamp(tank.y, w.y, w.y + w.h);
      const dx = tank.x - cx;
      const dy = tank.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= TANK_RADIUS * TANK_RADIUS || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      tank.x += (dx / d) * (TANK_RADIUS - d);
      tank.y += (dy / d) * (TANK_RADIUS - d);
      bumped = true;
    }
  }
  const min = TANK_RADIUS + WALL_T / 2;
  tank.x = clamp(tank.x, min, maze.width - min);
  tank.y = clamp(tank.y, min, maze.height - min);
  return bumped;
}

/** Đẩy/tách va chạm giữa các xe tăng còn sống (kèm resolveWalls sau khi đẩy). Trả về số cặp va chạm. */
export function separateTanks(tanks: TankState[], maze: MazeData): number {
  const minDist = TANK_RADIUS * 2;
  const minDist2 = minDist * minDist;
  let collisions = 0;

  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < tanks.length; i += 1) {
      const a = tanks[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < tanks.length; j += 1) {
        const b = tanks[j];
        if (!b.alive) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minDist2) continue;

        let d = Math.sqrt(d2);
        if (d < 0.01) {
          const fallback = a.angle + ((i + j) % 2 === 0 ? 0.7 : -0.7);
          dx = Math.cos(fallback);
          dy = Math.sin(fallback);
          d = 1;
        }
        const overlap = (minDist - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
        resolveWalls(a, maze);
        resolveWalls(b, maze);
        if (pass === 0) collisions += 1;
      }
    }
  }
  return collisions;
}

interface Hit {
  t: number;
  nx: number;
  ny: number;
}

/** Đoạn thẳng (x,y)+(dx,dy) cắt tường (đã nở thêm bán kính đạn). */
function sweep(x: number, y: number, dx: number, dy: number, walls: WallRect[], e: number): Hit | null {
  let best: Hit | null = null;
  for (let i = 0; i < walls.length; i += 1) {
    const w = walls[i];
    let tmin = -Infinity;
    let tmax = Infinity;
    let nx = 0;
    let ny = 0;
    if (dx !== 0) {
      const a = (w.x - e - x) / dx;
      const b = (w.x + w.w + e - x) / dx;
      tmin = Math.min(a, b);
      tmax = Math.max(a, b);
      nx = dx > 0 ? -1 : 1;
    } else if (x <= w.x - e || x >= w.x + w.w + e) continue;
    if (dy !== 0) {
      const a = (w.y - e - y) / dy;
      const b = (w.y + w.h + e - y) / dy;
      const lo = Math.min(a, b);
      if (lo > tmin) {
        tmin = lo;
        nx = 0;
        ny = dy > 0 ? -1 : 1;
      }
      tmax = Math.min(tmax, Math.max(a, b));
    } else if (y <= w.y - e || y >= w.y + w.h + e) continue;
    if (tmin > tmax || tmin < 0 || tmin > 1) continue;
    if (!best || tmin < best.t) best = { t: tmin, nx, ny };
  }
  return best;
}

let bulletSeq = 0;

export function tryFire(tank: TankState, bullets: BulletState[], maze: MazeData): BulletState | null {
  if (tank.cooldown > 0) return null;
  let owned = 0;
  for (let i = 0; i < bullets.length; i += 1) if (bullets[i].ownerId === tank.id) owned += 1;
  if (owned >= tank.maxBullets) return null;

  let vx = Math.cos(tank.angle) * BULLET_SPEED;
  let vy = Math.sin(tank.angle) * BULLET_SPEED;
  const dx = Math.cos(tank.angle) * BARREL_LENGTH;
  const dy = Math.sin(tank.angle) * BARREL_LENGTH;
  let t = 1;
  // Nòng cắm vào tường: đạn dội ngược ngay
  const hit = sweep(tank.x, tank.y, dx, dy, wallsNear(maze, tank.x, tank.y), BULLET_RADIUS);
  if (hit) {
    t = Math.max(0.05, hit.t - 0.05);
    if (hit.nx) vx = -vx;
    else vy = -vy;
  }
  const bullet: BulletState = {
    id: `b${(bulletSeq += 1)}`,
    ownerId: tank.id,
    color: tank.color,
    kind: 'standard',
    x: tank.x + dx * t,
    y: tank.y + dy * t,
    vx,
    vy,
    radius: BULLET_RADIUS,
    ttl: BULLET_TTL,
    maxTtl: BULLET_TTL,
    bounces: 0,
    selfGrace: SELF_GRACE,
  };
  bullets.push(bullet);
  tank.cooldown = FIRE_COOLDOWN;
  tank.recoil = 1;
  return bullet;
}

/** Tiến đạn 1 tick: nảy tường, trúng xe thì xoá đạn và gọi onHit. */
export function stepBullets(
  bullets: BulletState[],
  tanks: TankState[],
  maze: MazeData,
  dt: number,
  onHit: (tank: TankState, bullet: BulletState) => void,
  onBounce?: (bullet: BulletState) => void,
  onExpire?: (bullet: BulletState) => void
): void {
  const reach = TANK_RADIUS + BULLET_RADIUS;
  for (let i = bullets.length - 1; i >= 0; i -= 1) {
    const b = bullets[i];
    b.ttl -= dt;
    if (b.selfGrace > 0) b.selfGrace -= dt;
    if (b.ttl <= 0) {
      bullets.splice(i, 1);
      onExpire?.(b);
      continue;
    }
    let remaining = dt;
    for (let sub = 0; sub < 3 && remaining > 1e-6; sub += 1) {
      const dx = b.vx * remaining;
      const dy = b.vy * remaining;
      const wall = sweep(b.x, b.y, dx, dy, wallsNear(maze, b.x, b.y), b.radius);
      const tWall = wall ? wall.t : 1;
      const len2 = dx * dx + dy * dy;

      let victim: TankState | null = null;
      let victimT = tWall + 1e-6;
      for (let k = 0; k < tanks.length; k += 1) {
        const tank = tanks[k];
        if (!tank.alive || (tank.id === b.ownerId && b.selfGrace > 0)) continue;
        const t = clamp(((tank.x - b.x) * dx + (tank.y - b.y) * dy) / len2, 0, 1);
        const ex = tank.x - b.x - dx * t;
        const ey = tank.y - b.y - dy * t;
        if (t < victimT && ex * ex + ey * ey <= reach * reach) {
          victim = tank;
          victimT = t;
        }
      }
      if (victim) {
        bullets.splice(i, 1);
        onHit(victim, b);
        break;
      }
      if (!wall) {
        b.x += dx;
        b.y += dy;
        break;
      }
      b.x += dx * wall.t + wall.nx * 0.4;
      b.y += dy * wall.t + wall.ny * 0.4;
      if (wall.nx) b.vx = -b.vx;
      else b.vy = -b.vy;
      b.bounces += 1;
      b.selfGrace = 0;
      remaining *= 1 - wall.t;
      onBounce?.(b);
    }
  }
}

/* ───────────────────────── Trận đấu (Chơi với Bot) ───────────────────────── */

export interface Seed {
  id: string;
  name: string;
  color?: TankColorId;
  skinId?: TankSkinId;
  avatarId?: TankState['avatarId'];
  isBot: boolean;
}

const BOT_COLORS: TankColorId[] = ['crimson', 'cobalt', 'emerald', 'amber'];

/** 4 góc bản đồ; nòng quay về phía lối đi đang mở nên không bị kẹt lúc spawn. */
function spawnTanks(maze: MazeData, tanks: TankState[]): void {
  const cells = [0, maze.cols * maze.rows - 1, maze.cols - 1, (maze.rows - 1) * maze.cols];
  tanks.forEach((tank, i) => {
    const cell = cells[i % cells.length];
    const p = cellCenter(maze, cell);
    const q = cellCenter(maze, neighbors(maze, cell)[0]);
    Object.assign(tank, {
      x: p.x,
      y: p.y,
      angle: Math.atan2(q.y - p.y, q.x - p.x),
      vx: 0,
      vy: 0,
      alive: true,
      cooldown: 0.25,
      recoil: 0,
      invulnerableTimer: 0.6,
    });
  });
}

export function createWorld(seeds: Seed[], targetScore: number): GameWorldState {
  const maze = generateMaze();
  const tanks = seeds.map((s, i) =>
    createTank(s.id, 0, 0, 0, { ...s, color: s.color ?? BOT_COLORS[i % BOT_COLORS.length] })
  );
  spawnTanks(maze, tanks);
  const config: MatchConfig = {
    targetScore,
    powerUpsEnabled: false,
    friendlyFire: true,
    mazeScale: 'standard',
    gameMode: 'classic',
  };
  return {
    tick: 0,
    phase: 'PLAYING',
    phaseTimer: 0,
    roundNumber: 1,
    gameMode: 'classic',
    config,
    maze,
    tanks,
    bullets: [],
    powerUps: [],
    powerUpSpawnTimer: 0,
    roundWinnerId: null,
    roundWinnerName: null,
    matchWinnerId: null,
    matchWinnerName: null,
    throneTankId: null,
    pendingThroneTankId: null,
  };
}

let eventSeq = 0;

export function updateWorld(
  world: GameWorldState,
  getControl: (tank: TankState) => Control,
  dt = DT
): GameEvent[] {
  const events: GameEvent[] = [];
  world.tick += 1;
  if (world.phase === 'MATCH_END' || world.phase === 'WAITING') return events;

  const emit = (type: GameEvent['type'], x: number, y: number, extra: Partial<GameEvent> = {}) =>
    events.push({ id: `e${(eventSeq += 1)}`, type, x, y, ...extra });

  if (world.phase === 'PLAYING') {
    for (const tank of world.tanks) {
      if (!tank.alive) continue;
      const ctl = getControl(tank);
      moveTank(tank, ctl, world.maze, dt);
      if (ctl.fire && tryFire(tank, world.bullets, world.maze)) {
        emit('shot', tank.x, tank.y, { color: tank.color, skinId: tank.skinId });
      }
    }
    // Xe đẩy nhau (chống đi xuyên / chồng xe), sau đó đẩy lại khỏi tường
    separateTanks(world.tanks, world.maze);
  }

  stepBullets(
    world.bullets,
    world.tanks,
    world.maze,
    dt,
    (tank) => {
      if (tank.invulnerableTimer > 0) return;
      tank.alive = false;
      emit('explosion', tank.x, tank.y, { color: tank.color, skinId: tank.skinId });
    },
    (b) => emit('bounce', b.x, b.y, { color: b.color })
  );

  const alive = world.tanks.filter((t) => t.alive);
  if (world.phase === 'PLAYING' && alive.length <= 1) {
    world.phase = 'ROUND_END';
    world.phaseTimer = 2.4;
    world.roundWinnerName = alive[0]?.name ?? null;
  } else if (world.phase === 'ROUND_END') {
    world.phaseTimer -= dt;
    if (world.phaseTimer <= 0) {
      // Chỉ cộng điểm cho xe còn sống sau khi đạn lơ lửng đã xử lý xong
      const winner = alive[0];
      if (winner) winner.score += 1;
      world.roundWinnerId = winner?.id ?? null;
      world.roundWinnerName = winner?.name ?? null;
      if (winner && winner.score >= world.config.targetScore) {
        world.phase = 'MATCH_END';
        world.matchWinnerId = winner.id;
        world.matchWinnerName = winner.name;
      } else {
        world.maze = generateMaze();
        spawnTanks(world.maze, world.tanks);
        world.bullets = [];
        world.roundNumber += 1;
        world.phase = 'PLAYING';
      }
    } else {
      world.roundWinnerName = alive[0]?.name ?? null;
    }
  }
  return events;
}

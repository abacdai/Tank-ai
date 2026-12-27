/**
 * evalCore.ts — Mô phỏng duel 1v1 tất định trên engine thật để benchmark AI.
 * Không sửa vật lý engine; chỉ tái sử dụng moveTank/tryFire/stepBullets/raycast...
 *
 * Giao thức:
 *  - Mỗi cặp đấu N trận (mặc định 200), dùng chung bộ scenario seed cố định.
 *  - Trận chẵn: A ở spawn 0, B ở spawn 1; trận lẻ đổi chỗ để triệt tiêu lợi thế vị trí.
 *  - Kết thúc khi còn 1 xe sống hoặc hết EPISODE_TICKS (900 tick = 15s) → hoà.
 *  - Các chỉ số passiveTicks/orbitTicks dùng đúng định nghĩa trong trainer.js.
 */
import {
  DT,
  TURN_SPEED,
  cellCenter,
  cellIndex,
  createTank,
  distanceField,
  generateMaze,
  hasLineOfSight,
  moveTank,
  neighbors,
  normalizeAngle,
  raycast,
  separateTanks,
  stepBullets,
  tryFire,
  waypoint,
  type Control,
} from '../../src/game/engine.ts';
import {
  BASE_INPUTS,
  DECISION_TICKS,
  HYBRID_INPUTS,
  NeuralNet,
  adaptBrainToSizes,
  createHybridSkills,
  decide,
  instinctBrain,
  observe,
  resolveHybrid,
  type DecideContext,
  type HybridResolution,
  type HybridSkillsSnapshot,
} from '../../src/ai/brain.js';
import type { BulletState, MazeData, TankState } from '../../src/shared/gameTypes.ts';

export const EVAL_EPISODE_TICKS = 900;
export const EVAL_SEED_DEFAULT = 20261227;
export const EVAL_MATCHES_DEFAULT = 200;

const ORBIT_WINDOW = 90;
const ORBIT_TURN_MIN = Math.PI * 1.5;
const ORBIT_NET_MAX = 60;
const ORBIT_PATH_MIN = 80;
const PASSIVE_WINDOW = 300;
const PASSIVE_CLOSE_MIN = 40;
const PASSIVE_MAX_NEW_CELLS = 3;
const PASSIVE_AIM_ERR = 0.5;
const STILL_STEP = 0.6;

/* ───────────────────────── PRNG tất định ───────────────────────── */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mix32(a: number, b: number, c = 0): number {
  let h = (a >>> 0) ^ Math.imul((b + 0x9e3779b9) >>> 0, 0x85ebca6b);
  h = (h + Math.imul((c + 0x7f4a7c15) >>> 0, 0xc2b2ae35)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

function withMathRandom<T>(rng: Rng, fn: () => T): T {
  const original = Math.random;
  Math.random = rng;
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

/* ───────────────────────── Scenario cố định ───────────────────────── */

export interface EvalScenario {
  maze: MazeData;
  spawns: Array<{ x: number; y: number; angle: number; cell: number }>;
}

const scenarioCache = new Map<string, EvalScenario>();

/** Chọn điểm spawn tất định (bản sao logic pickSpawnPositions của trainer với RNG riêng). */
function deterministicSpawns(maze: MazeData, count: number, rng: Rng) {
  const cells = maze.cols * maze.rows;
  const chosen: number[] = [];
  const used = new Uint8Array(cells);
  const first = Math.floor(rng() * cells);
  chosen.push(first);
  used[first] = 1;

  while (chosen.length < count && chosen.length < cells) {
    const minDist = new Int32Array(cells);
    minDist.fill(999999);
    for (const c of chosen) {
      const f = distanceField(maze, c);
      for (let i = 0; i < cells; i += 1) if (f[i] < minDist[i]) minDist[i] = f[i];
    }
    let bestD = -1;
    const candidates: number[] = [];
    for (let i = 0; i < cells; i += 1) {
      if (used[i]) continue;
      if (minDist[i] > bestD) {
        bestD = minDist[i];
        candidates.length = 0;
        candidates.push(i);
      } else if (minDist[i] === bestD) {
        candidates.push(i);
      }
    }
    const pick = candidates[Math.floor(rng() * candidates.length)] ?? 0;
    chosen.push(pick);
    used[pick] = 1;
  }

  return chosen.map((cell) => {
    const p = cellCenter(maze, cell);
    const nbs = neighbors(maze, cell);
    const nextCell = nbs.length ? nbs[Math.floor(rng() * nbs.length)] : cell;
    const q = cellCenter(maze, nextCell);
    const angle = nbs.length ? Math.atan2(q.y - p.y, q.x - p.x) : rng() * Math.PI * 2 - Math.PI;
    return { x: p.x, y: p.y, angle, cell };
  });
}

/** Sinh (và cache) scenario thứ `index` từ seed gốc — mọi brain đấu cùng một bản đồ/vị trí. */
export function getEvalScenario(seed: number, index: number): EvalScenario {
  const key = `${seed}:${index}`;
  const cached = scenarioCache.get(key);
  if (cached) return cached;
  const scenarioSeed = mix32(seed, index, 0x51f15e);
  const rng = mulberry32(scenarioSeed);
  const scenario = withMathRandom(rng, () => {
    const maze = generateMaze();
    const spawns = deterministicSpawns(maze, 2, rng);
    return { maze, spawns };
  });
  scenarioCache.set(key, scenario);
  return scenario;
}

/* ───────────────────────── Controller cho đối thủ cố định ───────────────────────── */

interface ControllerContext {
  maze: MazeData;
  tank: TankState;
  enemy: TankState;
  tanks: TankState[];
  bullets: BulletState[];
  tick: number;
}

interface DuelController {
  next(ctx: ControllerContext): Control;
}

export interface NeuralContestantOptions {
  fixed?: boolean;
  kind?: Contestant['kind'];
  hybridAssist?: boolean;
  hybridMode?: string;
}

class NeuralController implements DuelController {
  private readonly inputs: Float32Array;
  private readonly hybrid: HybridResolution;
  private readonly skills: HybridSkillsSnapshot | null;
  private readonly ctx: DecideContext | null;
  private ctl: Control = { throttle: 0, turn: 0, fire: false };
  private prevThrottle = 0;
  private wait = 0;

  constructor(
    private readonly brain: NeuralNet,
    options: { hybridAssist?: boolean; hybridMode?: string } = {}
  ) {
    this.hybrid = resolveHybrid(Boolean(options.hybridAssist), options.hybridMode);
    const inputSize = brain.sizes?.[0] ?? BASE_INPUTS;
    this.inputs = new Float32Array(inputSize);
    const needSkills = this.hybrid.override || inputSize >= HYBRID_INPUTS;
    this.skills = needSkills ? createHybridSkills() : null;
    this.ctx = this.hybrid.override
      ? { hybridAssist: true, hybridMode: this.hybrid.mode, skills: this.skills }
      : null;
  }

  next(ctx: ControllerContext): Control {
    if (this.wait <= 0) {
      observe(ctx.maze, ctx.tank, ctx.tanks, ctx.bullets, this.inputs, this.skills);
      this.ctl = decide(this.brain, this.inputs, this.prevThrottle, this.ctx);
      this.prevThrottle = this.ctl.throttle;
      this.wait = DECISION_TICKS;
    }
    this.wait -= 1;
    return this.ctl;
  }
}

/** Bot đứng yên: xoay nòng bám địch, bắn khi có LOS và lệch < ~0.045 rad. */
class TurretController implements DuelController {
  next(ctx: ControllerContext): Control {
    const { maze, tank, enemy } = ctx;
    if (!enemy.alive) return { throttle: 0, turn: 0, fire: false };
    const desired = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
    const err = normalizeAngle(desired - tank.angle);
    const turn = Math.max(-1, Math.min(1, err / (TURN_SPEED * DT)));
    const los = hasLineOfSight(maze, tank.x, tank.y, enemy.x, enemy.y);
    return { throttle: 0, turn, fire: los && Math.abs(err) < 0.045 };
  }
}

/** Bot đuổi rồi bắn: BFS waypoint khi bị tường che, áp sát và bắn khi có LOS + thẳng nòng. */
class ChaserController implements DuelController {
  private reverseTicks = 0;
  private lastX = 0;
  private lastY = 0;
  private stillTicks = 0;

  next(ctx: ControllerContext): Control {
    const { maze, tank, enemy } = ctx;
    if (!enemy.alive) return { throttle: 0, turn: 0, fire: false };

    const moved = Math.hypot(tank.x - this.lastX, tank.y - this.lastY);
    this.lastX = tank.x;
    this.lastY = tank.y;
    if (moved < 0.35) this.stillTicks += 1;
    else this.stillTicks = 0;
    if (this.stillTicks > 50 && this.reverseTicks <= 0) {
      this.reverseTicks = 20;
      this.stillTicks = 0;
    }

    const direct = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
    const los = hasLineOfSight(maze, tank.x, tank.y, enemy.x, enemy.y);
    let desired = direct;
    if (!los) {
      const wp = waypoint(maze, tank.x, tank.y, enemy.x, enemy.y);
      desired = Math.atan2(wp.y - tank.y, wp.x - tank.x);
    }
    const err = normalizeAngle(desired - tank.angle);
    const aimErr = Math.abs(normalizeAngle(direct - tank.angle));
    let turn = Math.max(-1, Math.min(1, err / (TURN_SPEED * DT * 0.9)));

    let throttle = 1;
    if (Math.abs(err) > 1.1) throttle = 0.12;
    else if (Math.abs(err) > 0.5) throttle = 0.55;

    if (this.reverseTicks > 0) {
      this.reverseTicks -= 1;
      throttle = -0.72;
      turn = -turn;
    }

    return { throttle, turn, fire: los && aimErr < 0.05 };
  }
}

/** Bot random có seed: đổi lệnh mỗi 0.5 giây, thỉnh thoảng bắn. */
class RandomController implements DuelController {
  private ctl: Control = { throttle: 0, turn: 0, fire: false };
  private timer = 0;

  constructor(private readonly rng: Rng) {}

  next(_ctx: ControllerContext): Control {
    if (this.timer <= 0) {
      const roll = this.rng();
      const throttle = roll < 0.34 ? 1 : roll < 0.6 ? -0.72 : 0;
      this.ctl = {
        throttle,
        turn: this.rng() * 2 - 1,
        fire: this.rng() < 0.55,
      };
      this.timer = 30;
    }
    this.timer -= 1;
    return this.ctl;
  }
}

/* ───────────────────────── Contestants ───────────────────────── */

export interface Contestant {
  name: string;
  kind: 'neural' | 'turret' | 'chaser' | 'random' | 'legacy';
  fixed: boolean;
  create(rngSeed: number): DuelController;
}

export function neuralContestant(
  name: string,
  brain: NeuralNet,
  options: NeuralContestantOptions = {}
): Contestant {
  const hybrid = resolveHybrid(Boolean(options.hybridAssist), options.hybridMode);
  // Chế độ observe/both cần mạng input rộng 40; brain 33 input được nới thêm 7 trọng số 0 (có cảnh báo).
  // Brain 40 input vẫn chạy được khi tắt hybrid (chỉ nạp đặc trưng) hoặc ở chế độ override.
  const net = hybrid.observe
    ? adaptBrainToSizes(brain, [HYBRID_INPUTS, ...brain.sizes.slice(1)], name)
    : brain;
  const controllerOptions = { hybridAssist: hybrid.active, hybridMode: hybrid.mode };
  return {
    name,
    kind: options.kind ?? 'neural',
    fixed: Boolean(options.fixed),
    create: () => new NeuralController(net, controllerOptions),
  };
}

export function makeFixedOpponents(includeInstinct = true): Contestant[] {
  const list: Contestant[] = [];
  if (includeInstinct) {
    list.push(neuralContestant('instinct', instinctBrain(), { fixed: true, kind: 'neural' }));
  }
  list.push({
    name: 'turret',
    kind: 'turret',
    fixed: true,
    create: () => new TurretController(),
  });
  list.push({
    name: 'chaser',
    kind: 'chaser',
    fixed: true,
    create: () => new ChaserController(),
  });
  list.push({
    name: 'random',
    kind: 'random',
    fixed: true,
    create: (rngSeed) => new RandomController(mulberry32(rngSeed)),
  });
  return list;
}

/* ───────────────────────── Mô phỏng 1 duel & đo chỉ số ───────────────────────── */

interface OrbitSample {
  x: number;
  y: number;
  da: number;
  step: number;
}

interface PassiveSample {
  dist: number;
  newCell: number;
}

interface DuelRuntime {
  index: 0 | 1;
  tank: TankState;
  controller: DuelController;
  shotsFired: number;
  hitsLanded: number;
  selfHits: number;
  kills: number;
  aliveTicks: number;
  deathTick: number;
  orbitHistory: OrbitSample[];
  orbitStreak: number;
  orbitTicks: number;
  lastDamageTick: number;
  visitedCells: Set<number>;
  passiveHistory: PassiveSample[];
  passiveCellCount: number;
  passiveStreak: number;
  passiveTicks: number;
  lastAimedShotTick: number;
  stillTicks: number;
}

export interface DuelAgentMetrics {
  shotsFired: number;
  hitsLanded: number;
  selfHits: number;
  kills: number;
  aliveTicks: number;
  orbitTicks: number;
  passiveTicks: number;
  stillTicks: number;
  distanceMoved: number;
}

export interface DuelMatchResult {
  winner: 0 | 1 | -1; // -1 = hoà
  ticks: number;
  agents: [DuelAgentMetrics, DuelAgentMetrics];
}

interface AimSnapshot {
  dist: number;
  los: boolean;
  aimErr: number;
}

function analyzeAim(maze: MazeData, tank: TankState, enemy: TankState, dist: number): AimSnapshot {
  const direct = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
  return {
    dist,
    los: hasLineOfSight(maze, tank.x, tank.y, enemy.x, enemy.y),
    aimErr: Math.abs(normalizeAngle(direct - tank.angle)),
  };
}

function runDuel(
  contestantA: Contestant,
  contestantB: Contestant,
  scenario: EvalScenario,
  matchSeed: number,
  swapSides: boolean
): DuelMatchResult {
  const { maze, spawns } = scenario;
  const first = swapSides ? contestantB : contestantA;
  const second = swapSides ? contestantA : contestantB;
  const spawnFirst = swapSides ? spawns[1] : spawns[0];
  const spawnSecond = swapSides ? spawns[0] : spawns[1];

  const tankA = createTank('A', spawnFirst.x, spawnFirst.y, spawnFirst.angle, { color: 'crimson' });
  const tankB = createTank('B', spawnSecond.x, spawnSecond.y, spawnSecond.angle, { color: 'cobalt' });
  const tanks = [tankA, tankB];
  const bullets: BulletState[] = [];

  const makeRuntime = (index: 0 | 1, tank: TankState, contestant: Contestant, spawn: { x: number; y: number }): DuelRuntime => ({
    index,
    tank,
    controller: contestant.create(mix32(matchSeed, index, 0x1234)),
    shotsFired: 0,
    hitsLanded: 0,
    selfHits: 0,
    kills: 0,
    aliveTicks: 0,
    deathTick: -1,
    orbitHistory: [],
    orbitStreak: 0,
    orbitTicks: 0,
    lastDamageTick: -99999,
    visitedCells: new Set([cellIndex(maze, spawn.x, spawn.y)]),
    passiveHistory: [],
    passiveCellCount: 0,
    passiveStreak: 0,
    passiveTicks: 0,
    lastAimedShotTick: -99999,
    stillTicks: 0,
  });

  const rtA = makeRuntime(0, tankA, first, spawnFirst);
  const rtB = makeRuntime(1, tankB, second, spawnSecond);
  const rts: [DuelRuntime, DuelRuntime] = [rtA, rtB];

  let ctlA: Control = { throttle: 0, turn: 0, fire: false };
  let ctlB: Control = { throttle: 0, turn: 0, fire: false };

  for (let tick = 0; tick < EVAL_EPISODE_TICKS && tankA.alive && tankB.alive; tick += 1) {
    const ctxFor = (rt: DuelRuntime, enemy: TankState): ControllerContext => ({
      maze,
      tank: rt.tank,
      enemy,
      tanks,
      bullets,
      tick,
    });
    ctlA = rtA.controller.next(ctxFor(rtA, tankB));
    ctlB = rtB.controller.next(ctxFor(rtB, tankA));

    const prev = [rtA, rtB].map((rt) => ({ x: rt.tank.x, y: rt.tank.y, angle: rt.tank.angle }));
    if (tankA.alive) moveTank(tankA, ctlA, maze, DT);
    if (tankB.alive) moveTank(tankB, ctlB, maze, DT);
    separateTanks(tanks, maze);

    const alives: DuelRuntime[] = [];
    for (const rt of rts) {
      if (rt.tank.alive) {
        rt.aliveTicks += 1;
        alives.push(rt);
      }
    }

    const aim: Array<AimSnapshot | null> = [null, null];
    if (tankA.alive && tankB.alive) {
      const dAB = Math.hypot(tankB.x - tankA.x, tankB.y - tankA.y);
      aim[0] = analyzeAim(maze, tankA, tankB, dAB);
      aim[1] = analyzeAim(maze, tankB, tankA, dAB);
    }

    for (let i = 0; i < 2; i += 1) {
      const rt = rts[i];
      if (!rt.tank.alive) continue;
      const tank = rt.tank;
      const stepDist = Math.hypot(tank.x - prev[i].x, tank.y - prev[i].y);
      const angleDelta = Math.abs(normalizeAngle(tank.angle - prev[i].angle));
      if (stepDist < STILL_STEP) rt.stillTicks += 1;
      const ci = cellIndex(maze, tank.x, tank.y);
      let isNew = 0;
      if (!rt.visitedCells.has(ci)) {
        rt.visitedCells.add(ci);
        isNew = 1;
      }

      // Orbit detector (cửa sổ 90 tick)
      rt.orbitHistory.push({ x: tank.x, y: tank.y, da: angleDelta, step: stepDist });
      if (rt.orbitHistory.length > ORBIT_WINDOW) rt.orbitHistory.shift();
      if (rt.orbitHistory.length === ORBIT_WINDOW) {
        let turnSum = 0;
        let pathSum = 0;
        for (const h of rt.orbitHistory) {
          turnSum += h.da;
          pathSum += h.step;
        }
        const oldest = rt.orbitHistory[0];
        const net = Math.hypot(tank.x - oldest.x, tank.y - oldest.y);
        const noDamage = rt.lastDamageTick < tick - ORBIT_WINDOW;
        const orbiting = noDamage && turnSum >= ORBIT_TURN_MIN && net <= ORBIT_NET_MAX && pathSum >= ORBIT_PATH_MIN;
        if (orbiting) {
          rt.orbitStreak += 1;
          rt.orbitTicks += 1;
        } else {
          rt.orbitStreak = 0;
        }
      }

      // Passivity detector (cửa sổ 300 tick) — cùng định nghĩa với Trainer.updatePassivityDetector
      const currentAim = aim[i];
      const nearestDist = currentAim ? currentAim.dist : Infinity;
      rt.passiveHistory.push({ dist: nearestDist, newCell: isNew });
      rt.passiveCellCount += isNew;
      if (rt.passiveHistory.length > PASSIVE_WINDOW) {
        const removed = rt.passiveHistory.shift()!;
        rt.passiveCellCount -= removed.newCell;
      }
      const effectivePassiveWindow = PASSIVE_WINDOW;
      if (rt.passiveHistory.length >= effectivePassiveWindow && currentAim && Number.isFinite(rt.passiveHistory[0].dist)) {
        const noDamageInWindow = rt.lastDamageTick < tick - PASSIVE_WINDOW;
        const noAimedShot = rt.lastAimedShotTick < tick - PASSIVE_WINDOW;
        const closeDelta = rt.passiveHistory[0].dist - nearestDist;
        const passive =
          noDamageInWindow &&
          noAimedShot &&
          closeDelta < PASSIVE_CLOSE_MIN &&
          rt.passiveCellCount <= PASSIVE_MAX_NEW_CELLS;
        if (passive) {
          rt.passiveStreak += 1;
          rt.passiveTicks += 1;
        } else {
          rt.passiveStreak = 0;
        }
      } else {
        rt.passiveStreak = 0;
      }
    }

    // Khai hoả sau khi cập nhật bộ phát hiện (giống Trainer: orbit/passive trước, bắn sau)
    const fireCtl: Array<Control | null> = [null, null];
    if (tankA.alive && ctlA.fire) fireCtl[0] = ctlA;
    if (tankB.alive && ctlB.fire) fireCtl[1] = ctlB;
    for (let i = 0; i < 2; i += 1) {
      const ctl = fireCtl[i];
      const rt = rts[i];
      if (!ctl || !rt || !rt.tank.alive) continue;
      const bullet = tryFire(rt.tank, bullets, maze);
      if (bullet) {
        rt.shotsFired += 1;
        const a = aim[i];
        if (a && a.los && a.aimErr < PASSIVE_AIM_ERR) rt.lastAimedShotTick = tick;
      }
    }

    stepBullets(bullets, tanks, maze, DT, (victim, bullet) => {
      if (victim.invulnerableTimer > 0 || !victim.alive) return;
      const victimRt = victim === tankA ? rtA : rtB;
      const ownerRt = victim === tankA ? rtB : rtA;
      victim.alive = false;
      victimRt.deathTick = tick;
      victimRt.lastDamageTick = tick;
      if (bullet.ownerId === victim.id) {
        victimRt.selfHits += 1;
      } else if (bullet.ownerId === ownerRt.tank.id) {
        ownerRt.hitsLanded += 1;
        ownerRt.kills += 1;
        ownerRt.lastDamageTick = tick;
      }
    });
  }

  const winner: 0 | 1 | -1 = tankA.alive && !tankB.alive ? 0 : tankB.alive && !tankA.alive ? 1 : -1;
  const toMetrics = (rt: DuelRuntime): DuelAgentMetrics => ({
    shotsFired: rt.shotsFired,
    hitsLanded: rt.hitsLanded,
    selfHits: rt.selfHits,
    kills: rt.kills,
    aliveTicks: rt.aliveTicks,
    orbitTicks: rt.orbitTicks,
    passiveTicks: rt.passiveTicks,
    stillTicks: rt.stillTicks,
    distanceMoved: 0,
  });

  return {
    winner,
    ticks: Math.min(EVAL_EPISODE_TICKS, ...rts.map((rt) => (rt.deathTick >= 0 ? rt.deathTick + 1 : EVAL_EPISODE_TICKS))),
    agents: [toMetrics(rtA), toMetrics(rtB)],
  };
}

/* ───────────────────────── Tổng hợp & Elo ───────────────────────── */

export interface OpponentRecord {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
}

export interface AggregateMetrics {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  scoreRate: number;
  kills: number;
  killsPerMatch: number;
  deaths: number;
  selfHits: number;
  shotsFired: number;
  hitsLanded: number;
  hitRate: number;
  shotsPerMatch: number;
  hitsPerMatch: number;
  passiveTicks: number;
  passivePerMatch: number;
  passiveRatio: number;
  orbitTicks: number;
  orbitPerMatch: number;
  orbitRatio: number;
  avgLifetimeTicks: number;
  avgLifetimeSec: number;
  zeroKillWins: number;
  zeroKillWinRate: number;
}

export interface ParticipantResult extends AggregateMetrics {
  name: string;
  kind: Contestant['kind'];
  fixed: boolean;
  elo: number;
  vs: Record<string, OpponentRecord>;
}

export interface PairingSummary {
  a: string;
  b: string;
  matches: number;
  winsA: number;
  draws: number;
  winsB: number;
  eloA: number;
  eloB: number;
}

export interface EvaluationReport {
  timestamp: string;
  seed: number;
  matchesPerPairing: number;
  scenarioTicks: number;
  totalMatches: number;
  participants: ParticipantResult[];
  pairings: PairingSummary[];
}

interface Accumulator {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  kills: number;
  deaths: number;
  selfHits: number;
  shotsFired: number;
  hitsLanded: number;
  passiveTicks: number;
  orbitTicks: number;
  aliveTicks: number;
  zeroKillWins: number;
  vs: Record<string, { matches: number; wins: number; draws: number; losses: number }>;
}

function emptyAccumulator(): Accumulator {
  return {
    matches: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    kills: 0,
    deaths: 0,
    selfHits: 0,
    shotsFired: 0,
    hitsLanded: 0,
    passiveTicks: 0,
    orbitTicks: 0,
    aliveTicks: 0,
    zeroKillWins: 0,
    vs: {},
  };
}

function recordVs(acc: Accumulator, opponent: string, outcome: 'win' | 'draw' | 'loss') {
  const rec = (acc.vs[opponent] ??= { matches: 0, wins: 0, draws: 0, losses: 0 });
  rec.matches += 1;
  if (outcome === 'win') rec.wins += 1;
  else if (outcome === 'draw') rec.draws += 1;
  else rec.losses += 1;
}

function accumulateMatch(acc: Accumulator, m: DuelAgentMetrics, outcome: 'win' | 'draw' | 'loss', opponent: string) {
  acc.matches += 1;
  if (outcome === 'win') acc.wins += 1;
  else if (outcome === 'draw') acc.draws += 1;
  else acc.losses += 1;
  acc.kills += m.kills;
  acc.deaths += outcome === 'loss' ? 1 : 0;
  acc.selfHits += m.selfHits;
  acc.shotsFired += m.shotsFired;
  acc.hitsLanded += m.hitsLanded;
  acc.passiveTicks += m.passiveTicks;
  acc.orbitTicks += m.orbitTicks;
  acc.aliveTicks += m.aliveTicks;
  if (outcome === 'win' && m.kills === 0) acc.zeroKillWins += 1;
  recordVs(acc, opponent, outcome);
}

function finalizeAccumulator(acc: Accumulator): AggregateMetrics {
  const matches = Math.max(1, acc.matches);
  const denomMatches = acc.matches || 1;
  const alive = Math.max(1, acc.aliveTicks);
  return {
    matches: acc.matches,
    wins: acc.wins,
    draws: acc.draws,
    losses: acc.losses,
    winRate: acc.wins / matches,
    scoreRate: (acc.wins + acc.draws * 0.5) / matches,
    kills: acc.kills,
    killsPerMatch: acc.kills / matches,
    deaths: acc.deaths,
    selfHits: acc.selfHits,
    shotsFired: acc.shotsFired,
    hitsLanded: acc.hitsLanded,
    hitRate: acc.shotsFired > 0 ? acc.hitsLanded / acc.shotsFired : 0,
    shotsPerMatch: acc.shotsFired / matches,
    hitsPerMatch: acc.hitsLanded / matches,
    passiveTicks: acc.passiveTicks,
    passivePerMatch: acc.passiveTicks / matches,
    passiveRatio: acc.passiveTicks / alive,
    orbitTicks: acc.orbitTicks,
    orbitPerMatch: acc.orbitTicks / matches,
    orbitRatio: acc.orbitTicks / alive,
    avgLifetimeTicks: acc.aliveTicks / denomMatches,
    avgLifetimeSec: acc.aliveTicks / denomMatches / 60,
    zeroKillWins: acc.zeroKillWins,
    zeroKillWinRate: acc.zeroKillWins / matches,
  };
}

function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + 10 ** ((eloB - eloA) / 400));
}

/** Chạy vòng tròn round-robin giữa toàn bộ contestants, cập nhật Elo K=32 theo từng ván. */
export function runRoundRobin(
  contestants: Contestant[],
  options: { matches?: number; seed?: number; eloK?: number } = {}
): EvaluationReport {
  const matches = Math.max(1, Math.floor(options.matches ?? EVAL_MATCHES_DEFAULT));
  const seed = options.seed ?? EVAL_SEED_DEFAULT;
  const eloK = options.eloK ?? 32;
  const n = contestants.length;
  const accs = contestants.map(() => emptyAccumulator());
  const elos = contestants.map(() => 1500);
  const pairings: PairingSummary[] = [];
  const scenarios = Array.from({ length: matches }, (_, i) => getEvalScenario(seed, i));

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const a = contestants[i];
      const b = contestants[j];
      let winsA = 0;
      let winsB = 0;
      let draws = 0;
      for (let k = 0; k < matches; k += 1) {
        const swap = (k & 1) === 1;
        const matchSeed = mix32(seed, k, 0x4242);
        const res = runDuel(a, b, scenarios[k], matchSeed, swap);
        // res.agents[0] tương ứng người ở spawn 0 (first), [1] là second
        const firstIsA = !swap;
        const aMetrics = firstIsA ? res.agents[0] : res.agents[1];
        const bMetrics = firstIsA ? res.agents[1] : res.agents[0];
        let outcomeA: 'win' | 'draw' | 'loss';
        let outcomeB: 'win' | 'draw' | 'loss';
        let scoreA: number;
        if (res.winner === -1) {
          outcomeA = 'draw';
          outcomeB = 'draw';
          scoreA = 0.5;
          draws += 1;
        } else {
          const aWon = (res.winner === 0) === firstIsA;
          outcomeA = aWon ? 'win' : 'loss';
          outcomeB = aWon ? 'loss' : 'win';
          scoreA = aWon ? 1 : 0;
          if (aWon) winsA += 1;
          else winsB += 1;
        }
        accumulateMatch(accs[i], aMetrics, outcomeA, b.name);
        accumulateMatch(accs[j], bMetrics, outcomeB, a.name);
        const expA = expectedScore(elos[i], elos[j]);
        elos[i] += eloK * (scoreA - expA);
        elos[j] += eloK * (1 - scoreA - (1 - expA));
      }
      pairings.push({
        a: a.name,
        b: b.name,
        matches,
        winsA,
        draws,
        winsB,
        eloA: Math.round(elos[i]),
        eloB: Math.round(elos[j]),
      });
    }
  }

  const participants: ParticipantResult[] = contestants.map((c, idx) => {
    const base = finalizeAccumulator(accs[idx]);
    const vs: Record<string, OpponentRecord> = {};
    for (const [opp, rec] of Object.entries(accs[idx].vs)) {
      vs[opp] = {
        ...rec,
        winRate: rec.matches > 0 ? rec.wins / rec.matches : 0,
      };
    }
    return {
      ...base,
      name: c.name,
      kind: c.kind,
      fixed: c.fixed,
      elo: Math.round(elos[idx]),
      vs,
    };
  });

  return {
    timestamp: new Date().toISOString(),
    seed,
    matchesPerPairing: matches,
    scenarioTicks: EVAL_EPISODE_TICKS,
    totalMatches: (n * (n - 1) * matches) / 2,
    participants,
    pairings,
  };
}

/** Chấm 1 brain với 1 đối thủ cố định (dùng cho --eval-every trong train-headless). */
export function evaluateVersus(
  candidate: Contestant,
  opponent: Contestant,
  options: { matches?: number; seed?: number } = {}
): { report: EvaluationReport; candidate: ParticipantResult; opponent: ParticipantResult } {
  const report = runRoundRobin([candidate, opponent], options);
  return { report, candidate: report.participants[0], opponent: report.participants[1] };
}

/* ───────────────────────── Nạp brain / legacy ───────────────────────── */

export interface LoadedBrain {
  name: string;
  kind: Contestant['kind'];
  fixed: boolean;
  brain: NeuralNet;
}

export function extractBrainData(raw: unknown): unknown | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.sizes) && Array.isArray(obj.weights)) return obj;
  if (obj.brain && typeof obj.brain === 'object') {
    const b = obj.brain as Record<string, unknown>;
    if (Array.isArray(b.sizes) && Array.isArray(b.weights)) return b;
  }
  return null;
}

export function brainFromObject(raw: unknown, fallbackName: string, options: { kind?: Contestant['kind']; fixed?: boolean } = {}): LoadedBrain {
  const data = extractBrainData(raw);
  if (!data) throw new Error(`${fallbackName}: không tìm thấy sizes/weights trong JSON`);
  const net = NeuralNet.fromJSON(data as Parameters<typeof NeuralNet.fromJSON>[0]);
  const meta = raw as { name?: unknown };
  const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : fallbackName;
  return { name, kind: options.kind ?? 'neural', fixed: Boolean(options.fixed), brain: net };
}

export function brainFingerprint(brain: NeuralNet): string {
  const w = brain.toJSON().weights;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < w.length; i += 1) {
    const v = Math.round(w[i] * 1e5) | 0;
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = (Math.imul(h2 ^ (v + i), 0x85ebca6b) + 0x7f4a7c15) | 0;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Các hàm format bảng dùng chung cho CLI. */
export function formatReportTable(report: EvaluationReport, fixedNames: string[]): string {
  const fixedSet = new Set(fixedNames);
  const cols = [
    'Brain',
    'ElO',
    'Win%',
    'Kills/M',
    'Hit%',
    'Shots/M',
    'Hits/M',
    'Passive/M',
    'Orbit/M',
    'Life(s)',
    '0K-Wins',
  ];
  const rows = [...report.participants]
    .sort((a, b) => b.elo - a.elo)
    .map((p) => [
      `${p.fixed && fixedSet.has(p.name) ? '*' : ''}${p.name}`,
      String(p.elo),
      (p.winRate * 100).toFixed(1),
      p.killsPerMatch.toFixed(2),
      (p.hitRate * 100).toFixed(1),
      p.shotsPerMatch.toFixed(1),
      p.hitsPerMatch.toFixed(2),
      p.passivePerMatch.toFixed(1),
      p.orbitPerMatch.toFixed(1),
      p.avgLifetimeSec.toFixed(1),
      `${p.zeroKillWins} (${(p.zeroKillWinRate * 100).toFixed(1)}%)`,
    ]);
  const widths = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ');
  const out = [line(cols), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)];
  return out.join('\n');
}

export function formatVsTable(report: EvaluationReport, opponentNames: string[]): string {
  const rows = [...report.participants]
    .sort((a, b) => b.elo - a.elo)
    .map((p) => [
      p.name,
      ...opponentNames.map((opp) => {
        const rec = p.vs[opp];
        if (!rec) return '-';
        return `${(rec.winRate * 100).toFixed(1)}% (${rec.wins}/${rec.matches})`;
      }),
    ]);
  const cols = ['Brain', ...opponentNames.map((n) => `vs ${n}`)];
  const widths = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ');
  return [line(cols), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}

export const FIXED_OPPONENT_NAMES = ['instinct', 'turret', 'chaser', 'random'] as const;

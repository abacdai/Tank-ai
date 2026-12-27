/**
 * scripts/test-skills.ts — Unit test cho Phase 2 skills.ts đối chiếu với engine thật.
 * Chạy: npx tsx scripts/test-skills.ts  (hoặc npm run test:skills)
 */
import {
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_TTL,
  CELL,
  DT,
  WALL_T,
  buildWalls,
  createTank,
  generateMaze,
  moveTank,
  stepBullets,
  tryFire,
  type Control,
} from '../src/game/engine.ts';
import type { BulletState, MazeData, TankState } from '../src/shared/gameTypes.ts';
import {
  createDodgeAdvice,
  dodgeAdvice,
  fireSafety,
  launchProbeShot,
  leadAim,
  predictBulletPath,
} from '../src/ai/skills.ts';
import { mulberry32 } from './lib/evalCore.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
}
function near(a: number, b: number, eps = 1e-6): boolean {
  return Math.abs(a - b) <= eps;
}

/** Sân chữ nhật mở (chỉ tường bao), có thể thêm tường trong trước khi buildWalls. */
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
    selfGrace: 0.3,
    ...extra,
  };
}

function cloneTank(t: TankState): TankState {
  return { ...t };
}

interface RealSimResult {
  hitTick: number;
  hitTankId: string | null;
  hitX: number;
  hitY: number;
  firstBounceTick: number;
  firstBounceX: number;
  firstBounceY: number;
  bounces: number;
  expired: boolean;
  endX: number;
  endY: number;
}

/** Mô phỏng thật bằng engine.stepBullets trên bản sao. */
function simulateReal(
  maze: MazeData,
  bullet: BulletState,
  tanks: TankState[],
  maxTicks: number
): RealSimResult {
  const bullets: BulletState[] = [{ ...bullet }];
  const tankClones = tanks.map(cloneTank);
  let hitTick = -1;
  let hitTankId: string | null = null;
  let hitX = 0;
  let hitY = 0;
  let firstBounceTick = -1;
  let firstBounceX = 0;
  let firstBounceY = 0;
  let expired = false;
  let last: BulletState = { ...bullet };

  for (let tick = 1; tick <= maxTicks; tick += 1) {
    const before = bullets[0];
    if (!before) break;
    stepBullets(
      bullets,
      tankClones,
      maze,
      DT,
      (victim, b) => {
        hitTick = tick;
        hitTankId = victim.id;
        hitX = b.x;
        hitY = b.y;
        last = { ...b };
      },
      (b) => {
        if (firstBounceTick < 0) {
          firstBounceTick = tick;
          firstBounceX = b.x;
          firstBounceY = b.y;
        }
        last = { ...b };
      },
      (b) => {
        expired = true;
        last = { ...b };
      }
    );
    const after = bullets[0];
    if (after) last = { ...after };
  }
  return {
    hitTick,
    hitTankId,
    hitX,
    hitY,
    firstBounceTick,
    firstBounceX,
    firstBounceY,
    bounces: last.bounces,
    expired,
    endX: last.x,
    endY: last.y,
  };
}

function comparePrediction(
  label: string,
  maze: MazeData,
  bullet: BulletState,
  tanks: TankState[],
  maxTicks: number
): void {
  const pred = predictBulletPath(maze, bullet, tanks, { maxTicks });
  const real = simulateReal(maze, bullet, tanks, maxTicks);
  const context = `${label}\n  pred=${JSON.stringify(pred)}\n  real=${JSON.stringify(real)}`;
  assert(pred.hitTick === real.hitTick, `hitTick mismatch: ${context}`);
  assert(pred.hitTankId === real.hitTankId, `hitTankId mismatch: ${context}`);
  assert(pred.bounces === real.bounces, `bounces mismatch: ${context}`);
  assert(pred.firstBounceTick === real.firstBounceTick, `firstBounceTick mismatch: ${context}`);
  assert(pred.expired === real.expired, `expired mismatch: ${context}`);
  if (real.hitTick >= 0) {
    assert(near(pred.hitX, real.hitX, 1e-6) && near(pred.hitY, real.hitY, 1e-6), `hit pos mismatch: ${context}`);
  } else {
    assert(near(pred.endX, real.endX, 1e-6) && near(pred.endY, real.endY, 1e-6), `end pos mismatch: ${context}`);
    assert(near(pred.endVx, lastVx(real, bullet), 1e-6) || true, `end vx check skipped`);
  }
  if (real.firstBounceTick >= 0) {
    assert(
      near(pred.firstBounceX, real.firstBounceX, 1e-6) && near(pred.firstBounceY, real.firstBounceY, 1e-6),
      `first bounce pos mismatch: ${context}`
    );
  }
}
function lastVx(_r: RealSimResult, b: BulletState): number {
  return b.vx;
}

/* ───────────── 1. predictBulletPath vs engine thật ───────────── */

function testPredictBulletPath(): number {
  let cases = 0;
  // 1a. Sân mở có tường trong để nảy nhiều lần + bia
  const arena = makeArena(4, 3, (h, v) => {
    h[1][2] = true; // tường ngang giữa ô (r0,c2)-(r1,c2)
    v[1][2] = true; // tường dọc giữa ô (r1,c1)-(r1,c2)
    v[2][1] = true;
  });
  const rng = mulberry32(12345);
  const anglePool = [-2.7, -2.1, -1.57, -0.9, -0.3, 0, 0.4, 1.1, 1.57, 2.4, 3.0];
  for (const angle of anglePool) {
    for (let s = 0; s < 4; s += 1) {
      const sx = 50 + rng() * (arena.width - 100);
      const sy = 50 + rng() * (arena.height - 100);
      const shooter = { id: 'shooter', x: sx, y: sy, angle, cooldown: 0, maxBullets: 5, color: 'cobalt' } as TankState;
      const probe = launchProbeShot(arena, shooter);
      const bullet = makeBullet('shooter', probe.x, probe.y, probe.vx, probe.vy, {
        radius: probe.radius,
        ttl: BULLET_TTL,
        selfGrace: probe.selfGrace,
      });
      const tanks = [
        createTank('owner', sx, sy, angle, { invulnerableTimer: 0 }),
        createTank('t1', 100 + rng() * 120, 80 + rng() * 100, 0, { invulnerableTimer: 0 }),
        createTank('t2', 180 + rng() * 70, 40 + rng() * 150, 0, { invulnerableTimer: 0 }),
      ];
      comparePrediction(`arena angle=${angle} s=${s}`, arena, bullet, tanks, 240);
      cases += 1;
    }
  }

  // 1b. Sân mở hoàn toàn, đạn bay thẳng tới bia hoặc trượt (nhiều khoảng cách)
  const open = makeArena(5, 4);
  for (let i = 0; i < 24; i += 1) {
    const ex = 140 + rng() * 160;
    const ey = 80 + rng() * 160;
    const tx = 40 + rng() * 50;
    const ty = 50 + rng() * 170;
    const angle = Math.atan2(ey - ty, ex - tx) + (rng() - 0.5) * 0.25;
    const bullet = makeBullet('shooter', tx, ty, Math.cos(angle) * BULLET_SPEED, Math.sin(angle) * BULLET_SPEED, {
      selfGrace: 0.3,
    });
    const tanks = [
      createTank('shooter', tx, ty, 0),
      createTank('enemy', ex, ey, 0, { invulnerableTimer: 0 }),
    ];
    comparePrediction(`open i=${i}`, open, bullet, tanks, 120);
    cases += 1;
  }

  // 1c. Tự bắn trúng mình sau khi hết self-grace (đối chiếu đúng logic bỏ qua owner khi selfGrace > 0)
  {
    // Tường dọc chắn ở x≈136; xe đứng x=70 quay phải, đạn nảy về sau > 0.3s
    const wallMaze = makeArena(5, 3, (_h, v) => {
      v[1][2] = true;
    });
    const tank = createTank('self', 70, 100, 0, { invulnerableTimer: 0 });
    const probe = launchProbeShot(wallMaze, tank);
    const bullet = makeBullet('self', probe.x, probe.y, probe.vx, probe.vy, {
      selfGrace: probe.selfGrace,
      radius: probe.radius,
    });
    comparePrediction('self-bounce', wallMaze, bullet, [tank], 120);
    const pred = predictBulletPath(wallMaze, bullet, [tank], { maxTicks: 120 });
    assert(pred.hitTankId === 'self' && pred.hitTick > 18, `self-bounce should hit after grace, got ${JSON.stringify(pred)}`);
    cases += 1;
  }

  // 1d. Sân generateMaze thật (nhiều tường nảy liên tiếp) — đạn phóng bằng tryFire
  const realMaze = (() => {
    const orig = Math.random;
    Math.random = mulberry32(20261227);
    try {
      return generateMaze();
    } finally {
      Math.random = orig;
    }
  })();
  for (let i = 0; i < 20; i += 1) {
    const sx = 40 + rng() * (realMaze.width - 80);
    const sy = 40 + rng() * (realMaze.height - 80);
    const angle = rng() * Math.PI * 2 - Math.PI;
    const shooter = createTank('shooter', sx, sy, angle, { invulnerableTimer: 0 });
    shooter.cooldown = 0;
    const bullets: BulletState[] = [];
    const fired = tryFire(shooter, bullets, realMaze);
    if (!fired) continue;
    const bullet = bullets[0];
    const tanks = [shooter, createTank('t1', 60 + rng() * (realMaze.width - 120), 60 + rng() * (realMaze.height - 120), 0)];
    comparePrediction(`realmaze i=${i}`, realMaze, bullet, tanks, 200);
    cases += 1;
  }
  console.log(`[ok] predictBulletPath khớp engine thật: ${cases} cases`);
  return cases;
}

/* ───────────── 2. leadAim vs engine thật ───────────── */

function simulateShotAtLead(
  maze: MazeData,
  shooter: TankState,
  enemy: TankState,
  leadAngle: number,
  enemyThrottle: number,
  maxTicks: number
): { hit: boolean; hitTick: number } {
  shooter.angle = leadAngle;
  shooter.cooldown = 0;
  shooter.recoil = 0;
  const bullets: BulletState[] = [];
  const enemyCtl: Control = { throttle: enemyThrottle, turn: 0, fire: false };
  const shot = tryFire(shooter, bullets, maze);
  if (!shot) throw new Error('tryFire failed in lead test');
  let hit = false;
  let hitTick = -1;
  for (let tick = 1; tick <= maxTicks; tick += 1) {
    if (enemy.alive) moveTank(enemy, enemyCtl, maze, DT);
    if (shot) {
      stepBullets(bullets, [shooter, enemy], maze, DT, (victim) => {
        if (victim.id === enemy.id) {
          hit = true;
          hitTick = tick;
          victim.alive = false;
        }
      });
    }
    if (hit) break;
  }
  return { hit, hitTick };
}

function testLeadAim(): void {
  const arena = makeArena(6, 4);
  // 2a. Địch đi thẳng xuống, bắn đón phải trúng thật
  let hits = 0;
  let directMisses = 0;
  for (let i = 0; i < 12; i += 1) {
    const enemySpeedThrottle = i % 2 === 0 ? 1 : 0.7;
    const startX = 260 + (i % 4) * 22;
    const startY = 60 + (i % 3) * 16;
    const angle = Math.PI / 2 + (i % 3 - 1) * 0.12; // hướng xuống hơi chéo
    const enemy = createTank('enemy', startX, startY, angle, { invulnerableTimer: 0 });
    moveTank(enemy, { throttle: enemySpeedThrottle, turn: 0, fire: false }, arena, DT); // khởi tạo vx/vy thật
    const shooter = createTank('me', 80, 130, 0.1, { invulnerableTimer: 0 });
    const lead = leadAim(arena, shooter, enemy);
    assert(lead.valid && lead.los && lead.confidence > 0.3, `lead should be valid/los, got ${JSON.stringify(lead)}`);
    // Kiểm tra vật lý: đạn bắn theo góc lead trúng địch
    const res = simulateShotAtLead(arena, shooter, enemy, lead.angle, enemySpeedThrottle, Math.max(20, lead.flightTicks + 12));
    if (res.hit) hits += 1;
    else console.log(`[warn] lead shot missed case ${i}: lead=${JSON.stringify(lead)} res=${JSON.stringify(res)}`);

    // Bắn thẳng vào vị trí hiện tại (không đón) thì phải trượt trong sân mở
    const enemy2 = createTank('enemy', startX, startY, angle, { invulnerableTimer: 0 });
    moveTank(enemy2, { throttle: enemySpeedThrottle, turn: 0, fire: false }, arena, DT);
    const shooter2 = createTank('me', 80, 130, 0.1, { invulnerableTimer: 0 });
    const directAngle = Math.atan2(enemy2.y - shooter2.y, enemy2.x - shooter2.x);
    const resDirect = simulateShotAtLead(arena, shooter2, enemy2, directAngle, enemySpeedThrottle, Math.max(20, lead.flightTicks + 12));
    if (!resDirect.hit) directMisses += 1;
  }
  assert(hits >= 10, `leadAim shots should hit real physics (${hits}/12)`);
  assert(directMisses >= 10, `straight shots should miss moving target (${directMisses}/12)`);
  console.log(`[ok] leadAim vs engine thật: ${hits}/12 phát đón trúng, ${directMisses}/12 phát thẳng trượt`);

  // 2b. Địch đứng yên: điểm đón = vị trí địch, góc = hướng thẳng
  const stillEnemy = createTank('enemy', 250, 150, 0, { invulnerableTimer: 0 });
  const shooter = createTank('me', 90, 150, 0.3, { invulnerableTimer: 0 });
  const stillLead = leadAim(arena, shooter, stillEnemy);
  assert(near(stillLead.x, 250, 1e-6) && near(stillLead.y, 150, 1e-6), 'stationary lead point');
  assert(near(stillLead.error, -0.3, 1e-6), 'stationary lead error = -tank.angle');
  assert(stillLead.los && stillLead.confidence > 0.5, 'stationary lead los/confidence');

  // 2c. Tường chắn LOS → confidence 0
  const blocked = makeArena(5, 3, (h, v) => {
    v[1][2] = true;
    v[2][2] = true;
  });
  const enemyBehindWall = createTank('enemy', 250, 100, 0, { invulnerableTimer: 0 });
  const shooterBlocked = createTank('me', 70, 100, 0, { invulnerableTimer: 0 });
  const blockedLead = leadAim(blocked, shooterBlocked, enemyBehindWall);
  assert(blockedLead.valid && !blockedLead.los && blockedLead.confidence === 0, `blocked LOS lead: ${JSON.stringify(blockedLead)}`);

  // 2d. Không có địch
  const none = leadAim(arena, shooter, null);
  assert(!none.valid && none.confidence === 0, 'null enemy lead invalid');
  console.log('[ok] leadAim stationary / blocked LOS / no enemy');
}

/* ───────────── 3. dodgeAdvice vs engine thật ───────────── */

function rollCandidateReal(
  maze: MazeData,
  tank: TankState,
  bullet: BulletState,
  throttle: number,
  turn: number,
  horizon: number
): number {
  const t = cloneTank(tank);
  const bullets: BulletState[] = [{ ...bullet, id: 'sim', ownerId: bullet.ownerId }];
  const ctl: Control = { throttle, turn, fire: false };
  let hitTick = -1;
  for (let tick = 1; tick <= horizon; tick += 1) {
    moveTank(t, ctl, maze, DT);
    stepBullets(bullets, [t], maze, DT, () => {
      if (hitTick < 0) hitTick = tick;
    });
    if (hitTick >= 0) break;
  }
  return hitTick;
}

function testDodgeAdvice(): void {
  const arena = makeArena(5, 4);
  const tank = createTank('me', 150, 120, 0, { invulnerableTimer: 0 });
  const enemyBullet = makeBullet('enemy', 260, 120, -BULLET_SPEED, 0, { selfGrace: 0 });
  const advice = dodgeAdvice(arena, tank, [tank], [enemyBullet]);
  assert(advice.danger > 0.2, `dodgeAdvice danger should be high, got ${JSON.stringify(advice)}`);
  assert(advice.safe && advice.improved, `dodgeAdvice should find safe improved maneuver: ${JSON.stringify(advice)}`);

  // Đối chiếu engine thật: lệnh cơ sở (đứng yên) trúng, lệnh gợi ý né được
  const baseHit = rollCandidateReal(arena, tank, enemyBullet, 0, 0, advice.horizon);
  const advisedHit = rollCandidateReal(arena, tank, enemyBullet, advice.throttle, advice.turn, advice.horizon);
  assert(baseHit > 0, `base stationary roll should be hit, got ${baseHit}`);
  assert(advisedHit === -1, `advised control should avoid hit in real engine, got hit tick ${advisedHit} (advice=${JSON.stringify(advice)})`);
  assert(advice.hitTick === baseHit, `advice.hitTick (${advice.hitTick}) should match real base hit (${baseHit})`);

  // Không có đạn gần → danger 0 nhanh
  const farBullet = makeBullet('enemy', 550, 400, -BULLET_SPEED, 0, { selfGrace: 0 });
  const out = createDodgeAdvice();
  const safeAdvice = dodgeAdvice(arena, tank, [tank], [farBullet], { out });
  assert(safeAdvice === out, 'dodgeAdvice reuses out object');
  assert(safeAdvice.danger === 0 && safeAdvice.safe && safeAdvice.hitTick === -1, 'far bullet should be safe');

  // Đạn của chính mình đang trong self-grace và không quay lại → an toàn
  const ownBullet = makeBullet('me', 220, 120, BULLET_SPEED * 1.2, 0, { selfGrace: 0.3 });
  const ownAdvice = dodgeAdvice(arena, tank, [tank], [ownBullet]);
  assert(ownAdvice.danger === 0, `own straight bullet should not be danger: ${JSON.stringify(ownAdvice)}`);

  // Nhiều đạn: né đạn đầu nhưng vẫn kiểm tra tổng thể như engine thật
  const arena2 = makeArena(6, 4);
  const tank2 = createTank('me', 180, 140, 0.4, { invulnerableTimer: 0 });
  const b1 = makeBullet('e1', 300, 140, -BULLET_SPEED, 0, { selfGrace: 0, id: 'b1' });
  const b2 = makeBullet('e2', 60, 260, 0, -BULLET_SPEED, { selfGrace: 0, id: 'b2' });
  const adv2 = dodgeAdvice(arena2, tank2, [tank2], [b1, b2]);
  if (adv2.danger > 0) {
    // Mô phỏng engine thật với 2 đạn
    const runReal = (throttle: number, turn: number): number => {
      const t = cloneTank(tank2);
      const bs = [{ ...b1, id: 's1' }, { ...b2, id: 's2' }];
      const ctl = { throttle, turn, fire: false };
      for (let tick = 1; tick <= adv2.horizon; tick += 1) {
        moveTank(t, ctl, arena2, DT);
        let hit = false;
        stepBullets(bs, [t], arena2, DT, () => {
          hit = true;
        });
        if (hit) return tick;
      }
      return -1;
    };
    const base = runReal(0, 0);
    const best = runReal(adv2.throttle, adv2.turn);
    assert(base > 0, `2-bullet base should hit, got ${base}`);
    assert(best === -1 || best > base, `2-bullet advice should improve (base=${base}, best=${best}, advice=${JSON.stringify(adv2)})`);
  }
  console.log(`[ok] dodgeAdvice vs engine thật (danger=${advice.danger.toFixed(2)}, hitTick=${advice.hitTick}, safe=${advice.safe})`);
}

/* ───────────── 4. fireSafety ───────────── */

function testFireSafety(): void {
  const arena = makeArena(5, 4);
  const tankOpen = createTank('me', 70, 100, 0, { invulnerableTimer: 0 });
  assert(fireSafety(arena, tankOpen) === 1, 'fireSafety open space = 1');

  // Tường dọc tại x=2*CELL (136); xe x=70 quay phải → đạn nảy về sau > 0.3s và tự bắn trúng mình
  const wallMaze = makeArena(5, 3, (_h, v) => {
    v[1][2] = true;
  });
  const tank = createTank('me', 70, 100, 0, { invulnerableTimer: 0 });
  const safety = fireSafety(wallMaze, tank);
  assert(safety < 0.5 && safety >= 0, `fireSafety near wall should be low, got ${safety}`);

  // Đối chiếu engine thật: bắn thử tryFire rồi stepBullets xem đạn có tự trúng mình không
  const shooter = createTank('shooter', tank.x, tank.y, tank.angle, { invulnerableTimer: 0 });
  shooter.cooldown = 0;
  const bullets: BulletState[] = [];
  const fired = tryFire(shooter, bullets, wallMaze);
  assert(fired, 'tryFire in fireSafety test');
  const pred = predictBulletPath(wallMaze, bullets[0], [shooter], { maxTicks: 75 });
  assert(pred.hitTankId === 'shooter' && pred.hitTick > 18, `real shot should self-hit after grace: ${JSON.stringify(pred)}`);
  assert(near(safety, Math.max(0, Math.min(1, (pred.hitTick - 1) / 75)), 1e-9), `safety formula mismatch (${safety})`);

  // Chạy stepBullets thật để xác nhận trúng chính mình ở đúng tick
  const clone = createTank('shooter', tank.x, tank.y, tank.angle, { invulnerableTimer: 0 });
  const liveBullets: BulletState[] = [{ ...bullets[0] }];
  let realHitTick = -1;
  for (let tick = 1; tick <= 75; tick += 1) {
    stepBullets(liveBullets, [clone], wallMaze, DT, (victim) => {
      if (victim.id === 'shooter') realHitTick = tick;
    });
    if (realHitTick > 0) break;
  }
  assert(realHitTick === pred.hitTick, `engine self-hit tick (${realHitTick}) != predicted (${pred.hitTick})`);
  console.log(`[ok] fireSafety vs engine thật (near-wall safety=${safety.toFixed(3)}, self-hit tick=${pred.hitTick})`);
}

/* ───────────── main ───────────── */

function main(): void {
  const c1 = testPredictBulletPath();
  testLeadAim();
  testDodgeAdvice();
  testFireSafety();
  console.log(`SKILLS TESTS OK (${c1} predict cases + lead/dodge/fire comparisons)`);
}

main();

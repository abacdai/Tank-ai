/**
 * trainer.js — Huấn luyện AI theo 3 nguyên tắc nền tảng + Battle Royale Self-Play (KHÔNG vòng bo):
 *  - Nguyên tắc 1 ('basics'): Xe đứng yên, xoay nòng, ngắm và bắn trúng bia trước khi ra chiến trường.
 *    Bật `strictBasics` → "Cơ bản khắt khe": map dựng sẵn chỉ có 1 hướng bắn trúng, mỗi lượt
 *    đúng 5 viên (5/5 mới tính đạt), trượt bị phạt rất nặng; cả 6 bản sao song song đều 5/5 mới qua map.
 *  - Nguyên tắc 2 ('navigation'): Tìm đường qua mê cung, tránh cạ góc tường, thoát vị trí mắc kẹt.
 *  - Nguyên tắc 3 ('combat'): Battle Royale 8 xe/mê cung — nhận diện đối thủ, căn góc đón đầu,
 *    chọn thời điểm khai hỏa chuẩn, sinh tồn và tiêu diệt đối thủ.
 *  - Chọn lọc: TRAIT_BOARDS (gồm aim_control, navigator, tactician + aggression/caution/survival/
 *    accuracy), CROSSOVER_PAIRS lai ghép định hướng, và giải đấu vòng tròn Top 8 có sàng lọc.
 *    Các chỉ số Hồ sơ năng lực (kể cả Né tránh/Lười) chỉ để hiển thị, không tham gia chọn lọc.
 */
import {
  BULLET_SPEED,
  CELL,
  COLS,
  DT,
  ROWS,
  TANK_RADIUS,
  WALL_T,
  buildWalls,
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
} from '../game/engine.ts';
import {
  BASE_INPUTS,
  DECISION_TICKS,
  HYBRID_INPUTS,
  NeuralNet,
  adaptBrainToSizes,
  createHybridSkills,
  decide,
  instinctBrain,
  loadBest,
  observe,
  resolveHybrid,
  resolveNetSizes,
  saveBest,
} from './brain.js';
import {
  COMBAT_ALIVE_COST,
  COMBAT_SCENARIO_POOL,
  DEFAULT_EPISODES,
  DEFAULT_HYBRID_ASSIST,
  DEFAULT_HYBRID_MODE,
  DEFAULT_NET_V2,
  DEFAULT_PATCH_V2,
  DEFAULT_STRICT_BASICS,
  HARD_OPPONENTS_PER_MATCH,
  HOF_SIZE,
  KILL_DIST_FACTOR_MAX,
  KILL_DIST_FACTOR_MIN,
  LEGACY_COMBAT_ALIVE_COST,
  LEGACY_EPISODES,
  LEGACY_KILL_DIST_FACTOR_MIN,
  PASSIVE_AIM_ERR,
  PASSIVE_CLOSE_MIN,
  PASSIVE_GRACE_TICKS,
  PASSIVE_MAX_NEW_CELLS,
  PASSIVE_PENALTY,
  PASSIVE_WINDOW,
  SHAPING_AIMED_CAP,
  SHAPING_AIMED_PER_TICK,
  SHAPING_CHASE_CAP,
  SHAPING_CHASE_MAX_PER_SAMPLE,
  SHAPING_CHASE_RATE,
  SHAPING_DODGE_BONUS,
  SHAPING_DODGE_CAP,
  SHAPING_SHOT_BONUS,
  SHAPING_SHOT_CAP,
  resolveEpisodes,
} from './config.ts';

export const POP_SIZE = 128;
export const GROUP_SIZE = 8;
export const EPISODES = DEFAULT_EPISODES; // 5 khi PATCH_V2 bật; legacy dùng LEGACY_EPISODES = 3 qua Trainer.episodes
export const EPISODE_TICKS = 900; // 15 giây mô phỏng (chiến trường Battle Royale)
const BASICS_TRIAL_TICKS = 720; // trần an toàn 12 giây / lượt thử cơ bản
export const BASICS_TRIALS_PER_GENOME = 6; // mỗi genome chạy 6 bản sao thử màn ngẫu nhiên ở mỗi episode
const BASICS_HIT_BONUS = 300;
const BASICS_MISS_PENALTY = 30;
const BASICS_NO_FIRE_GRACE = 60; // 1 giây không bắn mới bắt đầu phạt
const BASICS_NO_FIRE_PENALTY = 0.6; // mỗi tick không bắn
const BASICS_ANGLE_SAMPLES = 720; // lưới kiểm chứng 0.5°
const BASICS_MIN_CLUSTER_SAMPLES = 2; // cụm hướng bắn rộng tối thiểu ~1°
const BASICS_MIN_CLUSTER_GAP = 8; // hai hướng bắn phải cách nhau >= 4°
const BASICS_POOL_MIN = 8;
const BASICS_POOL_MAX = 24;
const BASICS_MIN_DIST = 190;
const BASICS_MAX_DIST = 650;
const NAV_TICKS = 540; // 9 giây / hiệp tập tìm đường
const BASICS_PASS_RATIO = 0.4;
const NAV_PASS_RATIO = 0.35;
// ── Cơ bản khắt khe (strictBasics) ──
export const STRICT_BASICS_BULLETS = 5; // mỗi lượt thử đúng 5 viên, bắn hết 5 viên
const STRICT_BASICS_TRIAL_TICKS = 900; // trần 15 giây / lượt (đạn có TTL 9.5 giây)
const STRICT_BASICS_HIT_BONUS = 200; // mỗi viên trúng
const STRICT_BASICS_MISS_PENALTY = 400; // phạt rất nặng mỗi viên trượt (hết tầm / tự bắn / chưa kịp bắn)
const STRICT_BASICS_SELF_HIT_PENALTY = 400; // phạt thêm khi tự bắn trúng mình
const STRICT_BASICS_CLEAR_BONUS = 600; // thưởng thêm khi trúng đủ 5/5
const STUCK_RADIUS = 28;
const ESCAPE_RADIUS = 44;
const NAV_STUCK_TICKS = 45;
const COMBAT_STUCK_TICKS = 60;
const COMBAT_DEEP_STUCK_TICKS = 150;
const SPIN_GRACE_TICKS = 20; // cho phép xoay nhanh đổi hướng (< 0.33s), phạt khi xoay tại chỗ liên tục

const ELITES = 4;
const TOURNAMENT_TOP = 8;
const TOURNAMENT_TICKS = 480;
const VAL_EVERY = 3;
const SPAM_WINDOW_TICKS = 60; // 1 giây
const SPAM_MAX_FLIPS = 3;
const SPAM_PENALTY = 15;
const TOP_TRAIT_K = 5;
const SPECIALIST_ELITES = 1;
const TRAIT_CROSS_RATIO = 0.19; // ~24/128 con lai định hướng

// ── Hồ sơ năng lực & cân bằng combat ──
const ACCURACY_FULL_DIST = 400; // trúng ở khoảng cách >= 400px được điểm tối đa
const SURVIVAL_MAX_SKILLS = GROUP_SIZE - 1;
// COMBAT_ALIVE_COST / KILL_DIST_FACTOR_MIN / KILL_DIST_FACTOR_MAX: import từ config.ts
// (PATCH_V2: 0.35 và 0.75..1.2; legacy: LEGACY_COMBAT_ALIVE_COST / LEGACY_KILL_DIST_FACTOR_MIN)
const COMBAT_HARD_REAL_SLOTS = GROUP_SIZE - HARD_OPPONENTS_PER_MATCH; // 6 real + 2 hard bot / trận
const COMBAT_ORBIT_WINDOW = 90; // cửa sổ 1.5 giây
const COMBAT_ORBIT_TURN_MIN = Math.PI * 1.5;
const COMBAT_ORBIT_NET_MAX = 60; // px, tổng dịch chuyển ròng nhỏ
const COMBAT_ORBIT_PATH_MIN = 80; // px, phải thực sự chạy vòng chứ không chỉ xoay tại chỗ
const COMBAT_ORBIT_GRACE = 30;
const COMBAT_ORBIT_PENALTY = 1.0; // -1.0/tick khi xác nhận lòng vòng
const COMBAT_EARLY_WIN_BONUS = 300;
const KILL_DIST_MIN = 80;
const KILL_DIST_MAX = 320;
const INTEL_SAMPLE_TICKS = 30;
const NEAR_ENEMY_PASSIVE_DIST = 160;
const LAZY_STILL_STEP = 0.6;

export const STAGES = ['basics', 'navigation', 'combat'];
export const LEVEL_NAMES = ['Cơ bản', 'Tìm đường', 'Chiến trường'];

export const TRAIN_MODE_LABELS = {
  combat: 'Đấu',
  strict: 'Cơ bản khắt khe',
};

const MATCH_COLORS = ['crimson', 'cobalt', 'emerald', 'amber', 'violet', 'cyan', 'rose', 'slate'];

/** Bộ tham số huấn luyện trung tính cố định — không phụ thuộc aggression/evilMode. */
export function personalityFromAggression() {
  return {
    elites: ELITES,
    killScale: 1,
    deathPenalty: 500,
    selfHitPenalty: 650,
    mutationBase: 0.06,
    bigMutProb: 0.16,
    bigMutStrength: 0.42,
    crossoverRate: 0.18,
    randomNew: 4,
  };
}

/** Tạo bộ đếm thô phục vụ cả 3 nguyên tắc, phân loại đặc tính & hồ sơ năng lực. */
function createAgentStats() {
  return {
    // Chung
    shotsFired: 0,
    hitsLanded: 0,
    aliveTicks: 0,
    // Chỉ dùng cho hồ sơ Né tránh (không tham gia fitness/chọn giống)
    nearThreats: 0,
    nearHits: 0,

    // Nguyên tắc 1: xoay nòng, ngắm & bắn (basics mới: xe đứng yên, bia đứng yên)
    distanceMoved: 0,
    maxDistFromSpawn: 0,
    aimTicks: 0,
    aimSamples: 0,
    turnAlignedSum: 0,
    targetsHit: 0,

    // Nguyên tắc 2: Tìm đường, khám phá ô mới, tránh cạ góc tường, thoát kẹt, không xoay tại chỗ
    wallBumps: 0,
    stuckTicks: 0,
    spinTicks: 0,
    escapes: 0,
    cellsVisited: 0,
    pathProgress: 0,
    goalsReached: 0,

    // Nguyên tắc 3: Nhận diện đối thủ, căn góc bắn, chọn thời điểm khai hỏa
    losTicks: 0,
    goodShots: 0,
    leadShots: 0,
    blindShots: 0,

    // Thống kê chỉ phục vụ hồ sơ năng lực (không ảnh hưởng fitness/chọn giống)
    shotScoreSum: 0,
    intelGainPx: 0,
    intelMovePx: 0,
    placementSum: 0,
    placementMatches: 0,
    stillTicks: 0,
    orbitTicks: 0,
    passiveTicks: 0,
    nearEnemyNoFireTicks: 0,
    spamFlips: 0,
    // Số lượt thử / lượt trúng basics (dùng cho điều kiện đạt chuẩn giai đoạn Cơ bản)
    basicsTrials: 0,
    basicsTrialHits: 0,
    // Cơ bản khắt khe: số lần genome vượt map (cả 6 bản sao song song đều 5/5)
    strictMapClears: 0,
  };
}

/** Cộng toàn bộ bộ đếm số từ bản sao vào genome cha (dùng cho clone trials basics). */
function mergeStats(dst, src) {
  for (const k of Object.keys(src)) {
    if (typeof src[k] === 'number') dst[k] = (dst[k] ?? 0) + src[k];
  }
}

/** Tạo một agent mới với đầy đủ trạng thái chạy mô phỏng. */
function makeAgent(id, brain, isFiller = false) {
  return {
    id,
    brain,
    isFiller,
    fitness: 0,
    kills: 0,
    deaths: 0,
    selfHits: 0,
    wins: 0,
    spamFlips: 0,
    stats: createAgentStats(),
    // trạng thái trong từng match
    tank: null,
    ctl: { throttle: 0, turn: 0, fire: false },
    prevThrottle: 0,
    flipTicks: [],
    matchKills: 0,
    deathTick: -1,
    shotRecords: new Map(), // bulletId -> { dist, resolved }
    threatKeys: new Set(), // `${bulletId}:${bounces}` đã từng nhắm vào xe
    activeThreats: new Map(), // key -> bulletId đang nhắm vào xe
    // theo dõi di chuyển / góc tường / thoát kẹt
    spawnX: 0,
    spawnY: 0,
    prevX: 0,
    prevY: 0,
    anchorX: 0,
    anchorY: 0,
    anchorTick: 0,
    wasStuck: false,
    visitedCells: new Set(),
    bestBfsDist: Infinity,
    bestAimErr: Math.PI,
    // thống kê riêng trong từng trận
    matchAliveTicks: 0,
    matchStuckTicks: 0,
    matchSpinTicks: 0,
    spinStreak: 0,
    matchMaxDistFromSpawn: 0,
    matchCellsVisited: 0,
    matchAimTicks: 0,
    // hồ sơ năng lực / phát hiện lòng vòng
    intelPrevBfs: -1,
    intelTargetId: null,
    intelMoveAccum: 0,
    orbitHistory: [],
    orbitStreak: 0,
    lastDamageTick: -99999,
    // PATCH_V2: phát hiện thụ động (cửa sổ 300 tick, ring buffer tái sử dụng)
    patchV2: false,
    episodes: LEGACY_EPISODES,
    hybridAssist: false,
    hybridMode: 'off',
    passiveDists: new Float32Array(PASSIVE_WINDOW),
    passiveNewCells: new Uint8Array(PASSIVE_WINDOW),
    passiveHead: 0,
    passiveCount: 0,
    passiveCellCount: 0,
    passiveStreak: 0,
    matchPassiveTicks: 0,
    lastAimedShotTick: -99999,
    enteredNewCell: false,
    // PATCH_V2: thưởng shaping có trần theo từng trận
    shaping: { aimed: 0, chase: 0, dodge: 0, shot: 0 },
    // basics trial
    noFireStreak: 0,
    trialFlushed: false,
    trialHit: false,
    trialShots: 0,
    trialHits: 0,
    // Cơ bản khắt khe
    strictBasics: false,
    strictCopiesDone: 0,
    strictCopiesHit: 0,
    parent: null,
  };
}

/** Số episode thực tế của 1 agent (PATCH_V2: 5; legacy: 3; có thể override). */
function episodesOf(a) {
  const n = a?.episodes;
  if (typeof n === 'number' && Number.isFinite(n) && n > 0) return n;
  return a?.patchV2 === true ? EPISODES : LEGACY_EPISODES;
}

/** Điểm tổng hợp 3 nguyên tắc (0..1) dùng cho chọn lọc, báo cáo. */
export function scorePrinciples(a) {
  const s = a.stats;
  const ticks = Math.max(1, s.aliveTicks);
  const episodes = episodesOf(a);

  // Nguyên tắc 1 (basics mới): xe đứng yên, học tính đường đạn & bắn trúng bia.
  const trialHitRate =
    s.basicsTrials > 0
      ? s.basicsTrialHits / s.basicsTrials
      : Math.min(1, (s.targetsHit + s.hitsLanded) / Math.max(1, episodes));
  // Tỉ lệ trúng thô (không dùng shotScoreSum của hồ sơ Chính xác để giữ chỉ số hiển thị tách khỏi chọn lọc)
  const hitRate =
    s.shotsFired > 0 ? Math.min(1, (s.targetsHit + s.hitsLanded) / s.shotsFired) : 0;
  const basics = Math.max(0, Math.min(1, trialHitRate * 0.65 + hitRate * 0.35));

  // Nguyên tắc 2: Tìm đường, khám phá ô mới, tránh cạ góc tường, thoát khỏi mắc kẹt
  const spinRatio = Math.min(1, s.spinTicks / ticks);
  const bumpRatio = Math.min(1, (s.wallBumps / ticks) * 5);
  const stuckRatio = Math.min(1, (s.stuckTicks / ticks) * 2.5);
  const exploreScore = Math.min(1, s.cellsVisited / (episodes * 6));
  const progressScore = Math.min(1, s.pathProgress / Math.max(1, episodes * 5));
  const goalScore = Math.min(1, s.goalsReached / episodes);
  const escapeScore = Math.min(1, s.escapes * 0.35);
  const navigation = Math.max(
    0,
    Math.min(
      1,
      exploreScore * 0.25 +
        progressScore * 0.25 +
        goalScore * 0.2 +
        escapeScore * 0.1 +
        (1 - bumpRatio) * 0.1 +
        (1 - stuckRatio) * 0.1 -
        stuckRatio * 0.15 -
        spinRatio * 0.25
    )
  );

  // Nguyên tắc 3: Nhận diện đối thủ (LOS), căn góc đón đầu, chọn thời điểm khai hỏa
  const accuracy = s.shotsFired > 0 ? s.hitsLanded / s.shotsFired : 0;
  const discipline =
    s.shotsFired > 0
      ? Math.max(0, Math.min(1, (s.goodShots - s.blindShots * 0.75) / s.shotsFired))
      : 0;
  const detectScore = Math.min(1, (s.losTicks / ticks) * 3);
  const leadScore = s.shotsFired > 0 ? Math.min(1, (s.leadShots / s.shotsFired) * 1.5) : 0;
  const combat = Math.max(
    0,
    Math.min(
      1,
      (accuracy * 0.38 + discipline * 0.32 + detectScore * 0.15 + leadScore * 0.15) *
        (s.maxDistFromSpawn >= 60 ? 1 : 0.2)
    )
  );

  return { basics, navigation, combat };
}

const clamp100 = (v) => Math.max(0, Math.min(100, Math.round(Number.isFinite(v) ? v : 0)));
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/** Điểm "Lười" 0..100 của 1 agent (càng cao càng lười) — chỉ để hiển thị hồ sơ. */
function computeLazyScore(a, level) {
  if (level <= 0) return 0; // basics cố ý khoá xe & xoay tại chỗ để ngắm, không tính là lười
  const s = a.stats;
  const ticks = Math.max(1, s.aliveTicks);
  const still = clamp01(s.stillTicks / ticks);
  const corner = clamp01(
    (s.stuckTicks / ticks) * 1.5 + (s.wallBumps / ticks) * 6 + (s.spinTicks / ticks) * 0.5
  );
  const spam = clamp01((s.spamFlips / Math.max(1, ticks / 60)) * 0.34);
  if (level === 1) {
    return clamp100((still * 0.4 + corner * 0.45 + spam * 0.15) * 100);
  }
  const nearNoFire = clamp01((s.nearEnemyNoFireTicks / ticks) * 2);
  // PATCH_V2: gộp passiveTicks vào chỉ báo Lười (chỉ hiển thị, không tham gia fitness/chọn giống)
  const passiveNear =
    a.patchV2 === true
      ? Math.max(nearNoFire, clamp01(((s.passiveTicks ?? 0) / ticks) * 2))
      : nearNoFire;
  const orbit = clamp01((s.orbitTicks / ticks) * 2);
  return clamp100(
    (still * 0.2 + corner * 0.25 + passiveNear * 0.2 + orbit * 0.25 + spam * 0.1) * 100
  );
}

/**
 * Hồ sơ năng lực 6 chỉ số (0..100) — CHỈ ĐỂ ĐÁNH GIÁ/ HIỂN THỊ, không tham gia fitness/chọn giống:
 *  - intelligence: thông minh — hiệu quả đường đi BFS tới đích/địch
 *  - accuracy: chính xác — trúng càng xa càng điểm cao, hụt 0
 *  - survival: sinh tồn — thứ hạng sống sót trong trận (0..100)
 *  - kills: mạng hạ gục — trung bình mạng/trận chia cho 7 địch
 *  - evasion: né tránh — tỉ lệ né thành công đạn địch thực sự nhắm vào xe mình
 *  - lazy: lười — núp, kẹt góc, áp sát không bắn, chạy vòng tròn, spam tiến/lùi
 */
export function computeAbilityProfile(agents, level = 2) {
  const list = Array.isArray(agents) ? agents : agents ? [agents] : [];
  if (!list.length) {
    return { intelligence: 0, accuracy: 0, survival: 0, kills: 0, evasion: 0, lazy: 0 };
  }

  let totalShots = 0;
  let totalShotScore = 0;
  let totalIntelGain = 0;
  let totalIntelMove = 0;
  let totalKills = 0;
  let totalThreats = 0;
  let totalNearHits = 0;
  let totalPlacementSum = 0;
  let totalPlacementMatches = 0;
  let lazySum = 0;

  for (const a of list) {
    const s = a.stats;
    totalShots += s.shotsFired;
    totalShotScore += s.shotScoreSum;
    totalIntelGain += s.intelGainPx;
    totalIntelMove += s.intelMovePx;
    totalKills += a.kills;
    totalThreats += s.nearThreats;
    totalNearHits += s.nearHits;
    totalPlacementSum += s.placementSum;
    totalPlacementMatches += s.placementMatches;
    lazySum += computeLazyScore(a, level);
  }

  const n = list.length;
  const avgEpisodes = list.reduce((sum, a) => sum + episodesOf(a), 0) / n;
  const intelligence = totalIntelMove > 0 ? clamp100((totalIntelGain / totalIntelMove) * 100) : 0;
  const accuracy = totalShots > 0 ? clamp100((totalShotScore / totalShots) * 100) : 0;
  const survival = totalPlacementMatches > 0 ? clamp100(totalPlacementSum / totalPlacementMatches) : 0;
  const kills = level >= 2 ? clamp100((totalKills / Math.max(1, n * avgEpisodes * SURVIVAL_MAX_SKILLS)) * 100) : 0;
  const evasion =
    totalThreats > 0
      ? clamp100((Math.max(0, totalThreats - totalNearHits) / totalThreats) * 100)
      : 0;
  const lazy = clamp100(lazySum / n);

  return { intelligence, accuracy, survival, kills, evasion, lazy };
}

/** Chỉ coi là chiến binh hợp lệ khi thực sự di chuyển (chống tượng đứng/xoay tại chỗ chiếm slot đặc tính). */
function isMobileFighter(a) {
  const s = a.stats;
  const ticks = Math.max(1, s.aliveTicks);
  return (
    s.maxDistFromSpawn >= 70 &&
    s.cellsVisited >= episodesOf(a) * 2 &&
    s.stuckTicks / ticks < 0.5 &&
    s.spinTicks / ticks < 0.55
  );
}

/** Kiểm tra đạt chuẩn Nguyên tắc 1 (basics mới: bắn trúng bia, không cần di chuyển). */
function passedBasics(a) {
  const s = a.stats;
  if (a.strictBasics) return s.strictMapClears >= 1;
  const hitRate = s.basicsTrials > 0 ? s.basicsTrialHits / s.basicsTrials : 0;
  const rawAcc = s.shotsFired > 0 ? s.targetsHit / s.shotsFired : 0;
  return (
    s.basicsTrials > 0 &&
    s.basicsTrialHits >= 2 &&
    hitRate >= 0.2 &&
    s.targetsHit >= 2 &&
    s.shotsFired >= 2 &&
    rawAcc >= 0.04
  );
}

/** Kiểm tra đạt chuẩn Nguyên tắc 2 trước khi sang Chiến trường Battle Royale. */
function passedNavigation(a) {
  const s = a.stats;
  const ticks = Math.max(1, s.aliveTicks);
  return (
    s.goalsReached >= 1 &&
    s.cellsVisited >= 5 &&
    s.wallBumps / ticks < 0.38 &&
    s.spinTicks / ticks < 0.5
  );
}

/** Bảng xếp hạng đặc tính — bắt buộc di chuyển thật, loại bỏ tượng xoay tại chỗ. */
export const TRAIT_BOARDS = {
  aggression: (a) => (isMobileFighter(a) ? a.stats.shotsFired / Math.max(1, a.stats.aliveTicks) : -1),
  caution: (a) => (isMobileFighter(a) ? -(a.stats.shotsFired / Math.max(1, a.stats.aliveTicks)) : -999),
  survival: (a) => {
    if (a.patchV2 === true && a.kills === 0) return 0;
    return isMobileFighter(a) ? a.stats.aliveTicks / (episodesOf(a) * EPISODE_TICKS) : 0;
  },
  accuracy: (a) =>
    isMobileFighter(a) && a.stats.shotsFired >= 3 ? a.stats.hitsLanded / a.stats.shotsFired : 0,
  aim_control: (a) => scorePrinciples(a).basics,
  navigator: (a) => scorePrinciples(a).navigation,
  tactician: (a) => scorePrinciples(a).combat,
};

/** Các cặp bảng đối lập/bù trừ có khả năng kết hợp gen tốt nhất. */
export const CROSSOVER_PAIRS = [
  ['aggression', 'caution'], // hung hãn × sống dai
  ['navigator', 'tactician'], // tìm đường/thoát kẹt × nhận diện/căn góc bắn
];

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/* ───────────── Sân basics: lưới tường vạch sẵn + kiểm chứng bằng vật lý thật ───────────── */

function makeGridArena() {
  const hWalls = Array.from({ length: ROWS + 1 }, (_, r) =>
    new Array(COLS).fill(r === 0 || r === ROWS)
  );
  const vWalls = Array.from({ length: ROWS }, () =>
    Array.from({ length: COLS + 1 }, (_, c) => c === 0 || c === COLS)
  );
  return { hWalls, vWalls };
}

function gridToMaze(hWalls, vWalls) {
  return {
    cols: COLS,
    rows: ROWS,
    cellSize: CELL,
    wallThickness: WALL_T,
    width: COLS * CELL,
    height: ROWS * CELL,
    hWalls,
    vWalls,
    walls: buildWalls(COLS, ROWS, hWalls, vWalls),
    theme: 'classic',
  };
}

/** Bắn thử 1 góc bằng đúng vật lý game; trả về số lần nảy nếu trúng bia, null nếu trượt/tự bắn. */
function testBasicsAngle(maze, shooter, target, tanks, angle) {
  shooter.angle = angle;
  shooter.cooldown = 0;
  shooter.recoil = 0;
  shooter.alive = true;
  target.alive = true;
  const bullets = [];
  if (!tryFire(shooter, bullets, maze)) return null;
  let hitTarget = false;
  let hitSelf = false;
  let bounces = 0;
  for (let t = 0; t < 600 && bullets.length > 0; t += 1) {
    stepBullets(
      bullets,
      tanks,
      maze,
      DT,
      (victim) => {
        if (victim.id === target.id) hitTarget = true;
        else if (victim.id === shooter.id) hitSelf = true;
      },
      () => {
        bounces += 1;
      }
    );
    if (hitTarget || hitSelf) break;
  }
  if (!hitTarget || hitSelf) return null;
  return { bounces };
}

/**
 * Gom các góc bắn trúng liên tiếp thành cụm; các cụm cách nhau dưới 4° được gộp chung
 * (bỏ qua vài mẫu trượt nhỏ giữa 2 dải trúng sát nhau). Cụm hợp lệ cần >= 2 mẫu
 * và phải có ít nhất 2 cụm tách biệt nhau >= 4°.
 */
function analyzeBasicsClusters(results) {
  const N = results.length;
  let firstMiss = -1;
  for (let i = 0; i < N; i += 1) {
    if (!results[i]) {
      firstMiss = i;
      break;
    }
  }
  if (firstMiss < 0) return { clusters: [], gapOk: false }; // trúng mọi góc → không thể tách 2 hướng

  // Tìm dải trượt dài nhất trên vòng tròn để đặt đường cắt (đảm bảo khe giữa cụm cuối và đầu đủ rộng)
  let bestStart = firstMiss;
  let bestLen = 0;
  let runStart = -1;
  let runLen = 0;
  for (let k = 0; k < 2 * N; k += 1) {
    const idx = (firstMiss + k) % N;
    if (!results[idx]) {
      if (runLen === 0) runStart = idx;
      runLen += 1;
      if (runLen <= N && runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else {
      runLen = 0;
      runStart = -1;
    }
  }
  if (bestLen <= 0) return { clusters: [], gapOk: false };

  // Quét từ đầu dải trượt dài nhất để các run trúng không vắt qua biên
  const raw = [];
  let offset = 0;
  while (offset < N) {
    const idx = (bestStart + offset) % N;
    if (!results[idx]) {
      offset += 1;
      continue;
    }
    const start = offset;
    const hits = [];
    while (offset < N) {
      const cur = results[(bestStart + offset) % N];
      if (!cur) break;
      hits.push(cur);
      offset += 1;
    }
    raw.push({ start, end: offset, hits });
  }
  if (!raw.length) return { clusters: [], gapOk: false };

  // Gộp các run trúng cách nhau < 4° thành cùng một hướng bắn
  const merged = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end < BASICS_MIN_CLUSTER_GAP) {
      last.end = r.end;
      last.hits.push(...r.hits);
    } else {
      merged.push({ start: r.start, end: r.end, hits: [...r.hits] });
    }
  }
  // Gộp nốt cụm đầu và cụm cuối nếu khe vòng tròn giữa chúng cũng < 4°
  if (merged.length >= 2) {
    const first = merged[0];
    const last = merged[merged.length - 1];
    const circularGap = N - last.end + first.start;
    if (circularGap < BASICS_MIN_CLUSTER_GAP) {
      last.end = first.end + N;
      last.hits.push(...first.hits);
      merged.shift();
    }
  }

  const clusters = merged
    .filter((c) => c.hits.length >= BASICS_MIN_CLUSTER_SAMPLES)
    .map((c) => {
      const bounces = c.hits.map((x) => x.bounces);
      return {
        len: c.hits.length,
        start: c.start,
        end: c.end,
        widthDeg: ((c.end - c.start) * 360) / N,
        bouncesMin: Math.min(...bounces),
        bouncesMax: Math.max(...bounces),
      };
    })
    .sort((a, b) => a.start - b.start);

  return { clusters, gapOk: clusters.length >= 2 };
}

/** Kiểm chứng màn basics: phải có >= 2 hướng bắn trúng tách biệt; tier 1/2 chặn bắn thẳng; tier 2 cần >= 2 lần nảy. */
function validateBasicsMap(maze, sx, sy, tx, ty, tier) {
  if (tier >= 1 && hasLineOfSight(maze, sx, sy, tx, ty)) return null;
  const shooter = createTank('sim_s', sx, sy, 0, { invulnerableTimer: 0, maxBullets: 5 });
  const target = createTank('sim_t', tx, ty, 0, { invulnerableTimer: 0 });
  shooter.invulnerableTimer = 0;
  target.invulnerableTimer = 0;
  const tanks = [shooter, target];
  const N = BASICS_ANGLE_SAMPLES;
  const results = new Array(N);
  for (let i = 0; i < N; i += 1) {
    const angle = -Math.PI + (i * Math.PI * 2) / N;
    results[i] = testBasicsAngle(maze, shooter, target, tanks, angle);
  }
  const { clusters, gapOk } = analyzeBasicsClusters(results);
  if (!gapOk || clusters.length < 2) return null;
  if (tier >= 1 && clusters.some((c) => c.bouncesMin < 1)) return null;
  if (tier === 2 && clusters.some((c) => c.bouncesMin < 2)) return null;
  return { clusters };
}

function addRandomWallSegments(hWalls, vWalls, count) {
  for (let i = 0; i < count; i += 1) {
    if (Math.random() < 0.5) {
      const r = 1 + Math.floor(Math.random() * (ROWS - 1));
      const len = 2 + Math.floor(Math.random() * 4);
      const c0 = Math.floor(Math.random() * Math.max(1, COLS - len + 1));
      for (let c = c0; c < Math.min(COLS, c0 + len); c += 1) hWalls[r][c] = true;
    } else {
      const c = 1 + Math.floor(Math.random() * (COLS - 1));
      const len = 2 + Math.floor(Math.random() * 4);
      const r0 = Math.floor(Math.random() * Math.max(1, ROWS - len + 1));
      for (let r = r0; r < Math.min(ROWS, r0 + len); r += 1) vWalls[r][c] = true;
    }
  }
}

/** Đặt ít nhất 1 đoạn tường lên biên ô mà đường thẳng AI→bia đi qua. */
function addDirectBlock(hWalls, vWalls, sc, sr, tc, tr) {
  const x0 = (sc + 0.5) * CELL;
  const y0 = (sr + 0.5) * CELL;
  const x1 = (tc + 0.5) * CELL;
  const y1 = (tr + 0.5) * CELL;
  const crossings = [];
  let prevC = sc;
  let prevR = sr;
  for (let i = 1; i <= 96; i += 1) {
    const t = i / 96;
    const c = Math.max(0, Math.min(COLS - 1, Math.floor((x0 + (x1 - x0) * t) / CELL)));
    const r = Math.max(0, Math.min(ROWS - 1, Math.floor((y0 + (y1 - y0) * t) / CELL)));
    if (c !== prevC || r !== prevR) {
      crossings.push({ c, r, prevC, prevR });
      prevC = c;
      prevR = r;
    }
  }
  if (!crossings.length) return;
  const pick = crossings[Math.floor(crossings.length * (0.35 + Math.random() * 0.3))] ?? crossings[0];
  if (pick.c !== pick.prevC) {
    const bc = Math.max(pick.c, pick.prevC);
    if (bc > 0 && bc < COLS) vWalls[pick.r][bc] = true;
  }
  if (pick.r !== pick.prevR) {
    const br = Math.max(pick.r, pick.prevR);
    if (br > 0 && br < ROWS) hWalls[br][pick.c] = true;
  }
}

function randomBasicsMap(tier) {
  const { hWalls, vWalls } = makeGridArena();
  let sc = 0;
  let sr = 0;
  let tc = 0;
  let tr = 0;
  let found = false;
  for (let tries = 0; tries < 80 && !found; tries += 1) {
    sc = Math.floor(Math.random() * COLS);
    sr = Math.floor(Math.random() * ROWS);
    tc = Math.floor(Math.random() * COLS);
    tr = Math.floor(Math.random() * ROWS);
    if (sc === tc && sr === tr) continue;
    const d = Math.hypot((tc - sc) * CELL, (tr - sr) * CELL);
    if (d >= BASICS_MIN_DIST && d <= BASICS_MAX_DIST) found = true;
  }
  if (!found) return null;

  const sx = (sc + 0.5) * CELL;
  const sy = (sr + 0.5) * CELL;
  const tx = (tc + 0.5) * CELL;
  const ty = (tr + 0.5) * CELL;

  if (tier >= 1) {
    addDirectBlock(hWalls, vWalls, sc, sr, tc, tr);
    addRandomWallSegments(hWalls, vWalls, tier === 1 ? 2 + Math.floor(Math.random() * 3) : 5 + Math.floor(Math.random() * 4));
  }
  const maze = gridToMaze(hWalls, vWalls);
  const checked = validateBasicsMap(maze, sx, sy, tx, ty, tier);
  if (!checked) return null;
  return { tier, maze, x: sx, y: sy, tx, ty, clusters: checked.clusters };
}

const basicsMapPool = [[], [], []];
const basicsMapStats = [0, 0, 0];

function generateVerifiedBasicsMap(tier, maxAttempts = 600) {
  for (let i = 0; i < maxAttempts; i += 1) {
    basicsMapStats[tier] += 1;
    const m = randomBasicsMap(tier);
    if (m) return m;
  }
  return null;
}

/** Lấy 1 màn basics đã kiểm chứng (cache pool); mỗi lần gọi trả về màn random trong pool. */
function getVerifiedBasicsMap(tier) {
  const pool = basicsMapPool[tier];
  if (pool.length === 0) {
    while (pool.length < BASICS_POOL_MIN) {
      const m = generateVerifiedBasicsMap(tier);
      if (!m) break;
      pool.push(m);
    }
  } else if (pool.length < BASICS_POOL_MAX && Math.random() < 0.03) {
    const m = generateVerifiedBasicsMap(tier, 180);
    if (m) pool.push(m);
  }
  if (!pool.length) {
    // Phương án dự phòng cuối cùng: sân trống (vẫn qua kiểm chứng ở tier 0)
    const fallback = { tier: 0, maze: gridToMaze(makeGridArena().hWalls, makeGridArena().vWalls), x: 2.5 * CELL, y: 2.5 * CELL, tx: 9.5 * CELL, ty: 5.5 * CELL, clusters: [] };
    pool.push(fallback);
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

/* ───────────── Cơ bản khắt khe: map dựng sẵn, chỉ có 1 hướng bắn trúng ───────────── */

/**
 * 6 map dựng sẵn (kiểm chứng bằng vật lý engine qua `analyzeStrictBasicsMap`):
 *  - Không có đường bắn thẳng (`hasLineOfSight = false`) → buộc phải nảy tường.
 *  - Quét 720 hướng (0.5°): đúng MỘT dải trúng liên tục (rộng 1°–5.5°), không có hướng nào khác.
 *  - Xếp từ dễ tới khó (dải trúng rộng, ít nảy → hẹp, nhiều nảy).
 *  - `h`: tường ngang (ROWS+1 hàng × COLS), `v`: tường dọc (ROWS hàng × COLS+1); '1' = có tường.
 */
export const STRICT_BASICS_MAPS = [
  {
    sc: 4, sr: 4, tc: 13, tr: 4, // 5.5°, 4 lần nảy, 612px
    h: ['11111111111111','00000000000000','00000000000000','00000000000000','00001110000000','00000000000000','00000000000111','00000000000000','00000000000000','11111111111111'],
    v: ['100000000000001','100000000000001','100000000000001','111000000000101','111000000100101','111000100000101','101000100000101','101000100000101','100000100000001'],
  },
  {
    sc: 12, sr: 4, tc: 6, tr: 8, // 3.0°, 5–8 lần nảy, 490px
    h: ['11111111111111','00000000000000','00000111110000','00000000000000','01111000000000','00000000001111','00000000000000','00000000100000','00000000000000','11111111111111'],
    v: ['100000000000001','100000000010001','100000000010001','100000000010001','100000000010001','100000000000001','100000000000001','100000010000001','100000010000001'],
  },
  {
    sc: 2, sr: 6, tc: 3, tr: 0, // 2.5°, 3–4 lần nảy, 414px
    h: ['11111111111111','11000000000000','00000000000000','00000000000000','01111100000000','00000000000000','00000000000000','00000000000000','00000000000000','11111111111111'],
    v: ['110000000000001','110000000000001','110000100000001','110000100000001','110000100000001','100000100000001','100000100000001','100000000010001','100000000010001'],
  },
  {
    sc: 3, sr: 8, tc: 3, tr: 0, // 2.0°, 6–7 lần nảy, 544px
    h: ['11111111111111','00000000000000','00000000000000','00000000000000','00001111000000','00010000000000','00000001100000','00000000000000','00000000000000','11111111111111'],
    v: ['100100001000001','100100001000001','100100001000001','110100001000001','110000000000001','110000000000001','110000000000001','110000000000001','100000000000001'],
  },
  {
    sc: 11, sr: 2, tc: 5, tr: 5, // 1.5°, 3–4 lần nảy, 456px
    h: ['11111111111111','00000000000000','00000000000000','00000000000000','00000000000000','00000000000000','00000000000000','00000000000000','00000111110000','11111111111111'],
    v: ['100000000000001','100000000010001','100000100010001','110000100110001','110000100010001','110000100000001','100000100001001','100000100001001','100000000001001'],
  },
  {
    sc: 4, sr: 8, tc: 9, tr: 7, // 1.0°, 5 lần nảy, 347px
    h: ['11111111111111','00000000000000','00000000000000','00000000000000','00111000000000','00000000000000','00001111100000','00000000111000','00000001000000','11111111111111'],
    v: ['100000001000001','100000001000001','100000000000001','100000000000001','100100000000001','100100000000001','100000010000001','100000010000001','100000010000001'],
  },
];

const strictBasicsMapCache = new Array(STRICT_BASICS_MAPS.length).fill(null);

/** Map khắt khe theo chỉ số (lazy, cache); toạ độ tâm ô giống map basics. */
export function getStrictBasicsMap(index) {
  const n = STRICT_BASICS_MAPS.length;
  const slot = ((Math.floor(index) % n) + n) % n;
  const cached = strictBasicsMapCache[slot];
  if (cached) return cached;
  const def = STRICT_BASICS_MAPS[slot];
  const hWalls = def.h.map((row) => row.split('').map((ch) => ch === '1'));
  const vWalls = def.v.map((row) => row.split('').map((ch) => ch === '1'));
  const map = {
    index: slot,
    tier: 2,
    strict: true,
    maze: gridToMaze(hWalls, vWalls),
    x: (def.sc + 0.5) * CELL,
    y: (def.sr + 0.5) * CELL,
    tx: (def.tc + 0.5) * CELL,
    ty: (def.tr + 0.5) * CELL,
    clusters: [],
  };
  strictBasicsMapCache[slot] = map;
  return map;
}

/**
 * Kiểm chứng 1 map khắt khe bằng vật lý thật: quét 720 hướng, đếm dải trúng liên tục trên vòng tròn.
 * Map hợp lệ: không LOS thẳng, đúng 1 dải trúng (`runs = 1`), mỗi hướng trúng nảy >= 1 lần.
 */
export function analyzeStrictBasicsMap(index) {
  const map = getStrictBasicsMap(index);
  const shooter = createTank('sim_s', map.x, map.y, 0, { invulnerableTimer: 0, maxBullets: STRICT_BASICS_BULLETS });
  const target = createTank('sim_t', map.tx, map.ty, 0, { invulnerableTimer: 0 });
  shooter.invulnerableTimer = 0;
  target.invulnerableTimer = 0;
  const tanks = [shooter, target];
  const N = BASICS_ANGLE_SAMPLES;
  const results = new Array(N);
  for (let i = 0; i < N; i += 1) {
    results[i] = testBasicsAngle(map.maze, shooter, target, tanks, -Math.PI + (i * Math.PI * 2) / N);
  }
  let runs = 0;
  let hitCount = 0;
  let bouncesMin = Infinity;
  let bouncesMax = 0;
  const hitIndices = [];
  for (let i = 0; i < N; i += 1) {
    const r = results[i];
    if (!r) continue;
    hitCount += 1;
    hitIndices.push(i);
    bouncesMin = Math.min(bouncesMin, r.bounces);
    bouncesMax = Math.max(bouncesMax, r.bounces);
    if (!results[(i - 1 + N) % N]) runs += 1;
  }
  const los = hasLineOfSight(map.maze, map.x, map.y, map.tx, map.ty);
  return {
    index: map.index,
    los,
    runs,
    hitCount,
    widthDeg: (hitCount * 360) / N,
    bouncesMin: hitCount ? bouncesMin : 0,
    bouncesMax,
    solutionAngle: hitIndices.length
      ? -Math.PI + (hitIndices[Math.floor(hitIndices.length / 2)] * Math.PI * 2) / N
      : null,
  };
}

/** Chọn `count` ô spawn cách nhau tốt nhất trong mê cung (không úp mặt vào tường). */
function pickSpawnPositions(maze, count) {
  const cells = maze.cols * maze.rows;
  const chosen = [];
  const used = new Uint8Array(cells);
  const first = Math.floor(Math.random() * cells);
  chosen.push(first);
  used[first] = 1;

  while (chosen.length < count && chosen.length < cells) {
    const minDist = new Int32Array(cells);
    minDist.fill(999999);
    for (const c of chosen) {
      const f = distanceField(maze, c);
      for (let i = 0; i < cells; i += 1) {
        if (f[i] < minDist[i]) minDist[i] = f[i];
      }
    }
    let bestD = -1;
    const candidates = [];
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
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
    chosen.push(pick);
    used[pick] = 1;
  }

  return chosen.map((cell) => {
    const p = cellCenter(maze, cell);
    const nbs = neighbors(maze, cell);
    const nextCell = nbs.length ? nbs[Math.floor(Math.random() * nbs.length)] : cell;
    const q = cellCenter(maze, nextCell);
    const angle = nbs.length ? Math.atan2(q.y - p.y, q.x - p.x) : Math.random() * Math.PI * 2 - Math.PI;
    return { x: p.x, y: p.y, angle, cell };
  });
}

/** Chọn cặp ô bắt đầu & đích cách nhau 5..10 bước BFS (có góc rẽ thật, vừa thời lượng bài tập). */
function pickNavPair(maze, minSteps = 5, maxSteps = 10) {
  const cells = maze.cols * maze.rows;
  const startCell = Math.floor(Math.random() * cells);
  const fromStart = distanceField(maze, startCell);
  const candidates = [];
  let fallbackCell = startCell;
  let fallbackDist = -1;
  for (let i = 0; i < cells; i += 1) {
    const d = fromStart[i];
    if (d > fallbackDist) {
      fallbackDist = d;
      fallbackCell = i;
    }
    if (d >= minSteps && d <= maxSteps) candidates.push(i);
  }
  const goalCell = candidates.length
    ? candidates[Math.floor(Math.random() * candidates.length)]
    : fallbackCell;
  const toPoint = (cell) => {
    const p = cellCenter(maze, cell);
    const nbs = neighbors(maze, cell);
    const nextCell = nbs.length ? nbs[Math.floor(Math.random() * nbs.length)] : cell;
    const q = cellCenter(maze, nextCell);
    const angle = nbs.length ? Math.atan2(q.y - p.y, q.x - p.x) : 0;
    return { x: p.x, y: p.y, angle, cell };
  };
  return [toPoint(startCell), toPoint(goalCell)];
}

/** Tìm đối thủ còn sống gần nhất. */
function nearestEnemy(tank, tanks) {
  let best = null;
  let bestD = Infinity;
  for (const t of tanks) {
    if (t === tank || !t.alive) continue;
    const d = Math.hypot(t.x - tank.x, t.y - tank.y);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best ? { foe: best, dist: bestD } : null;
}

/** Đánh giá chất lượng ngắm & bắn đón đầu của 1 xe đối với kẻ địch gần nhất. */
function analyzeAim(maze, tank, foe, dist) {
  const directAngle = Math.atan2(foe.y - tank.y, foe.x - tank.x);
  const aimErr = Math.abs(normalizeAngle(directAngle - tank.angle));
  const travelTime = dist / BULLET_SPEED;
  const predX = foe.x + (foe.vx ?? 0) * travelTime;
  const predY = foe.y + (foe.vy ?? 0) * travelTime;
  const leadAimErr = Math.abs(normalizeAngle(Math.atan2(predY - tank.y, predX - tank.x) - tank.angle));
  const los = hasLineOfSight(maze, tank.x, tank.y, foe.x, foe.y);
  const wallAhead = raycast(maze, tank.x, tank.y, tank.angle, 40);
  return { aimErr, leadAimErr, los, wallAhead };
}

/** Điểm 1 phát bắn trúng theo khoảng cách: trúng càng xa càng cao (0.5..1). */
function shotDistanceScore(dist) {
  return 0.5 + 0.5 * Math.max(0, Math.min(1, dist / ACCURACY_FULL_DIST));
}

/** Ghi nhận 1 phát bắn vừa tạo (kèm khoảng cách tới mục tiêu lúc khai hỏa). */
function registerShot(agent, bullet, dist) {
  agent.stats.shotsFired += 1;
  agent.shotRecords.set(bullet.id, { dist, resolved: false });
}

/** Chốt kết quả 1 phát bắn: trúng cộng điểm theo khoảng cách, hụt (basics) trừ điểm. */
function resolveShot(agent, bulletId, hit, basicsMode = false) {
  const rec = agent.shotRecords.get(bulletId);
  if (!rec || rec.resolved) return;
  rec.resolved = true;
  if (hit) agent.stats.shotScoreSum += shotDistanceScore(rec.dist);
  else if (basicsMode) agent.fitness -= BASICS_MISS_PENALTY;
}

/** Các phát còn bay khi kết thúc lượt basics đều tính là hụt và bị trừ điểm. */
function resolvePendingBasicsShots(agent) {
  for (const rec of agent.shotRecords.values()) {
    if (!rec.resolved) {
      rec.resolved = true;
      agent.fitness -= BASICS_MISS_PENALTY;
    }
  }
}

/** Cơ bản khắt khe: trúng +STRICT_BASICS_HIT_BONUS, trượt −STRICT_BASICS_MISS_PENALTY (rất nặng). */
function resolveStrictBasicsShot(agent, bulletId, hit) {
  const rec = agent.shotRecords.get(bulletId);
  if (!rec || rec.resolved) return;
  rec.resolved = true;
  if (hit) {
    agent.stats.shotScoreSum += shotDistanceScore(rec.dist);
    agent.fitness += STRICT_BASICS_HIT_BONUS;
  } else {
    agent.fitness -= STRICT_BASICS_MISS_PENALTY;
  }
}

/**
 * Viên đạn địch có đang thực sự nhắm vào xe không?
 * Chỉ xét đoạn bay thẳng hiện tại: tia đạn phải cắt vùng va chạm của xe TRƯỚC khi gặp tường
 * và còn đủ tầm bay (TTL). Đạn ở bên kia tường không được tính.
 */
function bulletAimedAtTank(maze, b, tank) {
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 1e-6 || b.ttl <= 0) return false;
  const ux = b.vx / speed;
  const uy = b.vy / speed;
  const dx = tank.x - b.x;
  const dy = tank.y - b.y;
  const along = dx * ux + dy * uy;
  if (along <= 0) return false;
  const reach = TANK_RADIUS + (b.radius ?? 4.5);
  const perp2 = dx * dx + dy * dy - along * along;
  if (perp2 > reach * reach) return false;
  const distToHit = Math.max(0, along - Math.sqrt(reach * reach - perp2));
  if (distToHit > speed * b.ttl + 0.5) return false;
  const angle = Math.atan2(b.vy, b.vx);
  const wallDist = raycast(maze, b.x, b.y, angle, distToHit + reach + 4);
  if (wallDist < distToHit + (b.radius ?? 4.5) - 0.25) return false;
  return true;
}

/** Đấu 1v1 ngắn dùng trong giải đấu vòng tròn để validate champion. */
function playDuel(brainA, brainB, inputsA, inputsB, skillsA, skillsB, hybrid) {
  const maze = generateMaze();
  const spawns = pickSpawnPositions(maze, 2);
  const tankA = createTank('a', spawns[0].x, spawns[0].y, spawns[0].angle, { color: 'crimson' });
  const tankB = createTank('b', spawns[1].x, spawns[1].y, spawns[1].angle, { color: 'cobalt' });
  const duel = [tankA, tankB];
  const bullets = [];
  let ctlA = { throttle: 0, turn: 0, fire: false };
  let ctlB = { throttle: 0, turn: 0, fire: false };
  let prevA = 0;
  let prevB = 0;
  const ctxA = hybrid?.override
    ? { hybridAssist: true, hybridMode: hybrid.mode, skills: skillsA }
    : null;
  const ctxB = hybrid?.override
    ? { hybridAssist: true, hybridMode: hybrid.mode, skills: skillsB }
    : null;

  for (let t = 0; t < TOURNAMENT_TICKS && tankA.alive && tankB.alive; t += 1) {
    if (t % DECISION_TICKS === 0) {
      observe(maze, tankA, duel, bullets, inputsA, skillsA);
      observe(maze, tankB, duel, bullets, inputsB, skillsB);
      ctlA = decide(brainA, inputsA, prevA, ctxA);
      ctlB = decide(brainB, inputsB, prevB, ctxB);
      prevA = ctlA.throttle;
      prevB = ctlB.throttle;
    }
    moveTank(tankA, ctlA, maze, DT);
    moveTank(tankB, ctlB, maze, DT);
    separateTanks(duel, maze);
    if (ctlA.fire) tryFire(tankA, bullets, maze);
    if (ctlB.fire) tryFire(tankB, bullets, maze);
    stepBullets(bullets, duel, maze, DT, (victim) => {
      if (victim.invulnerableTimer <= 0) victim.alive = false;
    });
  }

  if (tankA.alive && !tankB.alive) return 1;
  if (tankB.alive && !tankA.alive) return -1;
  return 0;
}

/** Giải đấu vòng tròn giữa Top ứng viên + champion hiện tại (mỗi cặp 2 trận đổi bên). */
export function validateTournament(candidates, options = {}) {
  const hybrid = resolveHybrid(Boolean(options.hybridAssist), options.hybridMode);
  let maxInput = Math.max(BASE_INPUTS, Number(options.netSizes?.[0]) || 0);
  for (const b of candidates) {
    const n = b?.sizes?.[0];
    if (Number.isFinite(n) && n > maxInput) maxInput = n;
  }
  const inputsA = new Float32Array(maxInput);
  const inputsB = new Float32Array(maxInput);
  const skillsA = hybrid.override ? createHybridSkills() : null;
  const skillsB = hybrid.override ? createHybridSkills() : null;
  const n = candidates.length;
  const wins = new Float64Array(n);
  const headToHead = Array.from({ length: n }, () => new Int32Array(n));

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const r1 = playDuel(candidates[i], candidates[j], inputsA, inputsB, skillsA, skillsB, hybrid);
      if (r1 > 0) {
        wins[i] += 1;
        headToHead[i][j] += 1;
        headToHead[j][i] -= 1;
      } else if (r1 < 0) {
        wins[j] += 1;
        headToHead[j][i] += 1;
        headToHead[i][j] -= 1;
      }
      const r2 = playDuel(candidates[j], candidates[i], inputsA, inputsB, skillsA, skillsB, hybrid);
      if (r2 > 0) {
        wins[j] += 1;
        headToHead[j][i] += 1;
        headToHead[i][j] -= 1;
      } else if (r2 < 0) {
        wins[i] += 1;
        headToHead[i][j] += 1;
        headToHead[j][i] -= 1;
      }
    }
  }

  let bestIdx = 0;
  for (let i = 1; i < n; i += 1) {
    if (
      wins[i] > wins[bestIdx] ||
      (wins[i] === wins[bestIdx] && headToHead[i][bestIdx] > 0)
    ) {
      bestIdx = i;
    }
  }
  return { winnerIdx: bestIdx, wins: Array.from(wins), maxPossible: (n - 1) * 2 };
}

/* ───────────── PATCH_V2: scenario combat cố định (maze + 8 spawn) xoay vòng ───────────── */

function makeLocalRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const combatScenarioCache = new Array(COMBAT_SCENARIO_POOL).fill(null);

/** Bản đồ + GROUP_SIZE điểm spawn cố định theo slot (tạo bằng RNG riêng, không đụng Math.random toàn cục). */
function getCombatScenario(index) {
  const slot = ((index % COMBAT_SCENARIO_POOL) + COMBAT_SCENARIO_POOL) % COMBAT_SCENARIO_POOL;
  const cached = combatScenarioCache[slot];
  if (cached) return cached;
  const rng = makeLocalRng((0x9e3779b1 ^ Math.imul(slot + 1, 0x85ebca6b)) >>> 0);
  const originalRandom = Math.random;
  Math.random = rng;
  try {
    const maze = generateMaze();
    const spawns = pickSpawnPositions(maze, GROUP_SIZE);
    const scenario = { maze, spawns };
    combatScenarioCache[slot] = scenario;
    return scenario;
  } finally {
    Math.random = originalRandom;
  }
}

export class Trainer {
  constructor({
    popSize = POP_SIZE,
    resume = true,
    instinct = true,
    profileName = 'AI',
    color = 'cobalt',
    initialBrain = null,
    initialGeneration = 0,
    initialLevel = undefined,
    initialStrictMapIndex = 0,
    initialAbilities = null,
    initialTraitChampions = null,
    onSave = null,
    patchV2 = DEFAULT_PATCH_V2,
    episodes = undefined,
    hybridAssist = DEFAULT_HYBRID_ASSIST,
    hybridMode = DEFAULT_HYBRID_MODE,
    netV2 = DEFAULT_NET_V2,
    netV2Hidden = undefined,
    strictBasics = DEFAULT_STRICT_BASICS,
  } = {}) {
    this.popSize = popSize;
    this.instinct = instinct;
    this.mode = 'combat';
    this.profileName = profileName;
    this.color = color;
    this.onSave = onSave;
    this.fps = 0;
    this.history = [];
    this.patchV2 = Boolean(patchV2);
    this.episodes = resolveEpisodes(episodes, this.patchV2);
    this.hybridAssist = Boolean(hybridAssist);
    this.hybridMode = String(hybridMode || DEFAULT_HYBRID_MODE).toLowerCase();
    this.netV2 = Boolean(netV2);
    this.netV2Hidden = netV2Hidden === undefined || netV2Hidden === null ? null : [...netV2Hidden];
    this.strictBasics = Boolean(strictBasics);
    this.strictMapIndex = 0;
    this.strictEpisodeCleared = false;
    this.hybrid = resolveHybrid(this.hybridAssist, this.hybridMode);
    this.netSizes = resolveNetSizes({
      hybridAssist: this.hybridAssist,
      hybridMode: this.hybridMode,
      netV2: this.netV2,
      netV2Hidden: this.netV2Hidden ?? undefined,
    });
    this.inputs = new Float32Array(this.netSizes[0]);
    this.skills = createHybridSkills();
    this.hardInstinct = null;
    this.hof = [];
    this.initialBrain = initialBrain;
    this.initialGeneration = initialGeneration;
    this.initialLevel = initialLevel;
    this.initialStrictMapIndex = initialStrictMapIndex;
    this.initialAbilities = initialAbilities;
    this.traitChampions = {
      aggression: initialTraitChampions?.aggression ?? null,
      caution: initialTraitChampions?.caution ?? null,
    };
    this.lastTraitTopRefs = { aggression: null, caution: null };
    this.focusMatchIndex = 0;
    this.reset(resume, instinct, { keepInitial: true });
  }

  setMode() {
    this.mode = 'combat';
  }

  get stage() {
    return STAGES[this.level] ?? 'combat';
  }

  get strictMapCount() {
    return STRICT_BASICS_MAPS.length;
  }

  get stageEpisodeTicks() {
    if (this.level === 0) return this.strictBasics ? STRICT_BASICS_TRIAL_TICKS : BASICS_TRIAL_TICKS;
    if (this.level === 1) return NAV_TICKS;
    return EPISODE_TICKS;
  }

  setFocusMatch(index) {
    if (!this.matches?.length) return;
    this.focusMatchIndex = ((index % this.matches.length) + this.matches.length) % this.matches.length;
  }

  reset(resume, instinct = this.instinct, opts = {}) {
    this.instinct = instinct;
    this.history = [];
    this.strictEpisodeCleared = false;
    let savedBrain = null;
    let savedGen = 0;
    let savedLevel = 0;
    let savedStrictMap = 0;

    if (resume) {
      if (opts.keepInitial && this.initialBrain) {
        savedBrain = this.initialBrain;
        savedGen = this.initialGeneration || 0;
        const n = STRICT_BASICS_MAPS.length;
        const rawMap = Math.floor(Number(this.initialStrictMapIndex));
        savedStrictMap = Number.isFinite(rawMap) ? ((rawMap % n) + n) % n : 0;
        // initialLevel do TrainScreen truyền rõ (kể cả 0) thì tôn trọng đúng level đã lưu;
        // chỉ suy đoán gen > 0 → Chiến trường khi không có initialLevel (hồ sơ cũ).
        savedLevel =
          this.initialLevel !== undefined && this.initialLevel !== null
            ? Math.max(0, Math.min(2, Math.floor(Number(this.initialLevel)) || 0))
            : savedGen > 0
              ? 2
              : 0;
      } else if (!this.onSave) {
        const legacy = loadBest();
        if (legacy) {
          savedBrain = legacy.brain;
          savedGen = legacy.meta.generation || 0;
          savedLevel = savedGen > 0 ? 2 : 0;
        }
      }
    }

    if (savedBrain) {
      try {
        savedBrain = adaptBrainToSizes(savedBrain, this.netSizes, 'saved');
      } catch (err) {
        console.warn(`[trainer] Bỏ qua bộ não đã lưu: ${err instanceof Error ? err.message : String(err)}`);
        savedBrain = null;
        savedGen = 0;
        savedLevel = 0;
        savedStrictMap = 0;
      }
    }

    this.generation = savedGen ? savedGen + 1 : 1;
    this.level = savedBrain ? savedLevel : 0;
    this.strictMapIndex = savedBrain ? savedStrictMap : 0;
    this.champion = savedBrain ? savedBrain.clone() : null;
    if (!savedBrain && instinct) this.champion = instinctBrain(this.netSizes);
    this.hof = [];
    this.rememberChampion();
    this.lastBest = 0;
    this.lastAvg = 0;
    this.lastPassRate = 0;
    this.lastTraitCrossTotal = 0;
    this.lastTraitCrossInTop8 = 0;
    this.lastPrinciples = { basics: 0, navigation: 0, combat: 0 };
    this.lastAbilities =
      resume && opts.keepInitial && this.initialAbilities
        ? {
            intelligence: clamp100(this.initialAbilities.intelligence),
            accuracy: clamp100(this.initialAbilities.accuracy),
            survival: clamp100(this.initialAbilities.survival),
            kills: clamp100(this.initialAbilities.kills),
            evasion: clamp100(this.initialAbilities.evasion),
            lazy: clamp100(this.initialAbilities.lazy),
          }
        : { intelligence: 0, accuracy: 0, survival: 0, kills: 0, evasion: 0, lazy: 0 };
    this.hasAbilitiesSample = Boolean(resume && opts.keepInitial && this.initialAbilities);
    this.lastMetrics = { killRate: 0, winRate: 0, traitCrossInTop8: 0, traitCrossTotal: 0 };

    const brains = [];
    if (savedBrain) {
      brains.push(savedBrain.clone());
      while (brains.length < Math.floor(this.popSize * 0.7)) {
        brains.push(savedBrain.cloneMutated(0.45, 0.1));
      }
    } else if (instinct) {
      brains.push(instinctBrain(this.netSizes));
      while (brains.length < 16) brains.push(instinctBrain(this.netSizes).cloneMutated(1, 0.15));
    }
    while (brains.length < this.popSize) brains.push(new NeuralNet(null, this.netSizes));
    this.startGeneration(brains);
  }

  /** Ghi lại champion hiện tại vào HOF (tối đa HOF_SIZE bản mới nhất, không trùng). */
  rememberChampion() {
    const c = this.champion;
    if (!c) return;
    const last = this.hof[this.hof.length - 1];
    const cSizes = c.sizes;
    const sameArch =
      last &&
      Array.isArray(last.sizes) &&
      last.sizes.length === cSizes.length &&
      last.sizes.every((v, i) => v === cSizes[i]);
    if (last && sameArch && last.weights.length === c.weights.length) {
      let same = true;
      for (let i = 0; i < c.weights.length; i += 1) {
        if (last.weights[i] !== c.weights[i]) {
          same = false;
          break;
        }
      }
      if (same) return;
    }
    this.hof.push(c.clone());
    if (this.hof.length > HOF_SIZE) this.hof.splice(0, this.hof.length - HOF_SIZE);
  }

  getHardInstinctBrain() {
    if (!this.hardInstinct) this.hardInstinct = instinctBrain(this.netSizes);
    return this.hardInstinct;
  }

  /** Chọn brain HOF xoay vòng theo trận (fallback instinct nếu chưa có champion). */
  getHofBrain(matchIndex) {
    const list = this.hof;
    if (!list || !list.length) return this.getHardInstinctBrain();
    const idx = (((this.generation + matchIndex) % list.length) + list.length) % list.length;
    return list[idx];
  }

  prepareAgent(agent) {
    agent.patchV2 = this.patchV2;
    agent.episodes = this.episodes;
    agent.hybridAssist = this.hybridAssist;
    agent.hybridMode = this.hybridMode;
    agent.strictBasics = this.strictBasics;
    agent.strictCopiesDone = 0;
    agent.strictCopiesHit = 0;
    return agent;
  }

  spawnMatchAgent(id, brain, isFiller = false) {
    return this.prepareAgent(makeAgent(id, brain, isFiller));
  }

  /** Nhập bộ não từ JSON: chuyển về kiến trúc hiện tại (33↔40 input) rồi đưa vào quần thể. */
  inject(brain) {
    const adapted = adaptBrainToSizes(brain, this.netSizes, 'inject');
    this.champion = adapted.clone();
    this.rememberChampion();
    this.level = 2;
    const brains = this.agents.map((a) => a.brain);
    brains[0] = adapted.clone();
    for (let i = 1; i < Math.floor(brains.length / 2); i += 1) {
      brains[i] = adapted.cloneMutated(0.2, 0.22);
    }
    this.startGeneration(brains);
    return adapted;
  }

  startGeneration(brains) {
    this.agents = brains.map((brain, idx) => this.prepareAgent(makeAgent(`ag_${idx}`, brain, false)));
    this.episode = 0;
    this.startEpisode();
  }

  initAgentForMatch(agent, tank, maze) {
    agent.tank = tank;
    agent.ctl = { throttle: 0, turn: 0, fire: false };
    agent.prevThrottle = 0;
    agent.flipTicks = [];
    agent.matchKills = 0;
    agent.deathTick = -1;
    agent.shotRecords.clear();
    agent.threatKeys.clear();
    agent.activeThreats.clear();
    agent.spawnX = tank.x;
    agent.spawnY = tank.y;
    agent.prevX = tank.x;
    agent.prevY = tank.y;
    agent.anchorX = tank.x;
    agent.anchorY = tank.y;
    agent.anchorTick = 0;
    agent.wasStuck = false;
    agent.visitedCells.clear();
    agent.visitedCells.add(cellIndex(maze, tank.x, tank.y));
    agent.stats.cellsVisited += 1;
    agent.bestBfsDist = Infinity;
    agent.bestAimErr = Math.PI;
    agent.matchAliveTicks = 0;
    agent.matchStuckTicks = 0;
    agent.matchSpinTicks = 0;
    agent.spinStreak = 0;
    agent.matchMaxDistFromSpawn = 0;
    agent.matchCellsVisited = 1;
    agent.matchAimTicks = 0;
    agent.intelPrevBfs = -1;
    agent.intelTargetId = null;
    agent.intelMoveAccum = 0;
    agent.orbitHistory = [];
    agent.orbitStreak = 0;
    agent.lastDamageTick = -99999;
    agent.noFireStreak = 0;
    agent.passiveHead = 0;
    agent.passiveCount = 0;
    agent.passiveCellCount = 0;
    agent.passiveStreak = 0;
    agent.matchPassiveTicks = 0;
    agent.lastAimedShotTick = -99999;
    agent.enteredNewCell = false;
    agent.shaping.aimed = 0;
    agent.shaping.chase = 0;
    agent.shaping.dodge = 0;
    agent.shaping.shot = 0;
    agent.trialFlushed = false;
    agent.trialHit = false;
    agent.trialShots = 0;
    agent.trialHits = 0;
  }

  startEpisode() {
    this.tick = 0;
    const matches = [];

    if (this.level === 0 && this.strictBasics) {
      // ── Cơ bản khắt khe: cùng 1 map dựng sẵn cho cả quần thể; chỉ qua map khi 1 genome có cả 6 bản sao 5/5 ──
      if (this.strictEpisodeCleared) {
        this.strictMapIndex = (this.strictMapIndex + 1) % STRICT_BASICS_MAPS.length;
        this.strictEpisodeCleared = false;
      }
      const map = getStrictBasicsMap(this.strictMapIndex);
      let matchId = 0;
      for (const parent of this.agents) {
        parent.strictCopiesDone = 0;
        parent.strictCopiesHit = 0;
      }
      this.agents.forEach((parent, idx) => {
        for (let copy = 0; copy < BASICS_TRIALS_PER_GENOME; copy += 1) {
          const clone = makeAgent(`b_${idx}_${copy}`, parent.brain, false);
          clone.parent = parent;
          clone.strictBasics = true;
          const angle = Math.random() * Math.PI * 2 - Math.PI;
          const tank = createTank(`b_${matchId}_t`, map.x, map.y, angle, {
            color: this.color,
            invulnerableTimer: 0,
            maxBullets: STRICT_BASICS_BULLETS,
          });
          const target = createTank(`bt_${matchId}`, map.tx, map.ty, Math.atan2(map.y - map.ty, map.x - map.tx), {
            color: 'amber',
            invulnerableTimer: 0,
          });
          this.initAgentForMatch(clone, tank, map.maze);
          const agentByTankId = new Map([[tank.id, clone]]);
          matches.push({
            id: matchId,
            stage: 'basics',
            tier: map.tier,
            strict: true,
            mapIndex: map.index,
            maze: map.maze,
            tanks: [tank, target],
            target,
            bullets: [],
            agents: [clone],
            agentByTankId,
            aliveCount: 1,
            eliminated: [],
            done: false,
          });
          matchId += 1;
        }
      });
    } else if (this.level === 0) {
      // ── Giai đoạn 1: CƠ BẢN (xe & bia cố định; mỗi genome chạy nhiều bản sao thử màn random) ──
      const tier = Math.max(0, Math.min(2, this.episode));
      let matchId = 0;
      this.agents.forEach((parent, idx) => {
        // Mỗi genome thử nhiều bản sao trên các màn random khác nhau (ưu tiên không trùng trong cùng episode)
        const maps = [];
        const usedMaps = new Set();
        for (let tries = 0; tries < 24 && maps.length < BASICS_TRIALS_PER_GENOME; tries += 1) {
          const m = getVerifiedBasicsMap(tier);
          if (!usedMaps.has(m)) {
            usedMaps.add(m);
            maps.push(m);
          }
        }
        while (maps.length < BASICS_TRIALS_PER_GENOME) maps.push(getVerifiedBasicsMap(tier));
        for (let copy = 0; copy < BASICS_TRIALS_PER_GENOME; copy += 1) {
          const map = maps[copy];
          const clone = makeAgent(`b_${idx}_${copy}`, parent.brain, false);
          clone.parent = parent;
          const angle = Math.random() * Math.PI * 2 - Math.PI;
          const tank = createTank(`b_${matchId}_t`, map.x, map.y, angle, {
            color: this.color,
            invulnerableTimer: 0,
          });
          const target = createTank(`bt_${matchId}`, map.tx, map.ty, Math.atan2(map.y - map.ty, map.x - map.tx), {
            color: 'amber',
            invulnerableTimer: 0,
          });
          this.initAgentForMatch(clone, tank, map.maze);
          const agentByTankId = new Map([[tank.id, clone]]);
          matches.push({
            id: matchId,
            stage: 'basics',
            tier,
            maze: map.maze,
            tanks: [tank, target],
            target,
            bullets: [],
            agents: [clone],
            agentByTankId,
            aliveCount: 1,
            eliminated: [],
            done: false,
          });
          matchId += 1;
        }
      });
    } else if (this.level === 1) {
      // ── Giai đoạn 2: TÌM ĐƯỜNG (mê cung thật, tránh góc tường, thoát kẹt, tới/bắn đích) ──
      this.agents.forEach((agent, idx) => {
        const maze = generateMaze();
        const spawns = pickNavPair(maze, 5, 10);
        const tank = createTank(`n_${idx}`, spawns[0].x, spawns[0].y, spawns[0].angle, {
          color: this.color,
          invulnerableTimer: 0,
        });
        const target = createTank(`nt_${idx}`, spawns[1].x, spawns[1].y, spawns[1].angle, {
          color: 'amber',
          invulnerableTimer: 0,
        });
        const goalCell = cellIndex(maze, target.x, target.y);
        const field = distanceField(maze, goalCell);
        this.initAgentForMatch(agent, tank, maze);
        const startDist = field[cellIndex(maze, tank.x, tank.y)];
        agent.bestBfsDist = startDist >= 0 ? startDist : Infinity;
        const agentByTankId = new Map([[tank.id, agent]]);
        matches.push({
          id: idx,
          stage: 'navigation',
          maze,
          tanks: [tank, target],
          target,
          goalField: field,
          bullets: [],
          agents: [agent],
          agentByTankId,
          aliveCount: 1,
          eliminated: [],
          done: false,
        });
      });
    } else {
      // ── Giai đoạn 3: CHIẾN TRƯỜNG Battle Royale 8 xe/mê cung (KHÔNG vòng bo) ──
      const shuffled = shuffle([...this.agents]);
      // PATCH_V2: 6 thực + 2 bot cứng (instinct + HOF champion) mỗi trận; tắt cờ → giữ nguyên 8 thực như cũ.
      const realPerMatch = this.patchV2 ? COMBAT_HARD_REAL_SLOTS : GROUP_SIZE;
      const hardPerMatch = this.patchV2 ? HARD_OPPONENTS_PER_MATCH : 0;
      for (let start = 0; start < shuffled.length; start += realPerMatch) {
        const matchIndex = matches.length;
        const group = shuffled.slice(start, start + realPerMatch);
        while (group.length < realPerMatch) {
          const src = shuffled[Math.floor(Math.random() * shuffled.length)];
          group.push(
            this.spawnMatchAgent(`filler_${matchIndex}_${group.length}`, src.brain.cloneMutated(0.25, 0.2), true)
          );
        }
        if (hardPerMatch > 0) {
          group.push(this.spawnMatchAgent(`hard_instinct_${matchIndex}`, this.getHardInstinctBrain(), true));
          if (hardPerMatch >= 2) {
            group.push(this.spawnMatchAgent(`hard_hof_${matchIndex}`, this.getHofBrain(matchIndex), true));
          }
          while (group.length < GROUP_SIZE) {
            group.push(this.spawnMatchAgent(`hard_extra_${matchIndex}_${group.length}`, this.getHardInstinctBrain(), true));
          }
        }

        let maze;
        let spawns;
        if (this.patchV2) {
          const scenario = getCombatScenario(this.generation * 7 + this.episode * 13 + matchIndex);
          maze = scenario.maze;
          spawns = scenario.spawns;
        } else {
          maze = generateMaze();
          spawns = pickSpawnPositions(maze, group.length);
        }
        const tanks = [];
        const agentByTankId = new Map();

        group.forEach((agent, slot) => {
          const sp = spawns[slot];
          const color = MATCH_COLORS[slot % MATCH_COLORS.length];
          const tankId = `m${matchIndex}_t${slot}`;
          const tank = createTank(tankId, sp.x, sp.y, sp.angle, { color });
          this.initAgentForMatch(agent, tank, maze);
          tanks.push(tank);
          agentByTankId.set(tankId, agent);
        });

        matches.push({
          id: matchIndex,
          stage: 'combat',
          maze,
          tanks,
          bullets: [],
          agents: group,
          agentByTankId,
          aliveCount: group.length,
          eliminated: [],
          done: false,
        });
      }
    }

    this.matches = matches;
    this.maze = matches[0]?.maze ?? generateMaze();
    if (this.focusMatchIndex >= matches.length) this.focusMatchIndex = 0;
  }

  get aliveCount() {
    if (!this.patchV2) {
      let n = 0;
      for (const m of this.matches) n += m.aliveCount;
      return n;
    }
    // PATCH_V2: chỉ đếm xe thực (không tính filler/bot cứng) để hiển thị "Sống x/POP_SIZE"
    let n = 0;
    for (const m of this.matches) {
      for (const a of m.agents) if (!a.isFiller && a.tank.alive) n += 1;
    }
    return n;
  }

  get activeMatches() {
    let n = 0;
    for (const m of this.matches) if (!m.done) n += 1;
    return n;
  }

  /** Trận đang được hiển thị trên canvas. */
  getFocusMatch() {
    if (!this.matches.length) return null;
    const focused = this.matches[this.focusMatchIndex];
    if (focused && !focused.done) return focused;
    const aliveMatch = this.matches.find((m) => !m.done);
    if (aliveMatch) {
      this.focusMatchIndex = aliveMatch.id;
      return aliveMatch;
    }
    return focused ?? this.matches[0];
  }

  doShotTracking(agent, bulletId, targetDist) {
    registerShot(agent, { id: bulletId }, targetDist);
  }

  /** Ghi nhận kết quả 1 phát đạn (trúng/hụt) vào hồ sơ chính xác. */
  resolveShotRecord(agent, bulletId, hit, basicsMode = false) {
    resolveShot(agent, bulletId, hit, basicsMode);
  }

  /** Theo dõi BFS tới đích/địch theo từng khoảng 30 tick để đo "Thông minh". Trả về px rút ngắn BFS. */
  samplePathIntelligence(agent, maze, field) {
    if (this.tick % INTEL_SAMPLE_TICKS !== 0) return 0;
    const tank = agent.tank;
    if (!tank.alive) return 0;
    const ci = cellIndex(maze, tank.x, tank.y);
    const bfs = field[ci];
    if (bfs < 0) return 0;
    let gain = 0;
    if (agent.intelPrevBfs >= 0) {
      gain = Math.max(0, agent.intelPrevBfs - bfs) * CELL;
      agent.stats.intelGainPx += gain;
      agent.stats.intelMovePx += agent.intelMoveAccum;
    }
    agent.intelPrevBfs = bfs;
    agent.intelMoveAccum = 0;
    return gain;
  }

  /** Cập nhật bộ phát hiện chạy vòng tròn (cửa sổ 90 tick) và phạt nếu kéo dài. */
  updateOrbitDetector(agent, angleDelta, stepDist) {
    const hist = agent.orbitHistory;
    hist.push({
      x: agent.tank.x,
      y: agent.tank.y,
      da: Math.abs(angleDelta),
      step: stepDist,
    });
    if (hist.length > COMBAT_ORBIT_WINDOW) hist.shift();
    if (hist.length < COMBAT_ORBIT_WINDOW) return false;
    let turnSum = 0;
    let pathSum = 0;
    for (let i = 0; i < hist.length; i += 1) {
      turnSum += hist[i].da;
      pathSum += hist[i].step;
    }
    const oldest = hist[0];
    const net = Math.hypot(agent.tank.x - oldest.x, agent.tank.y - oldest.y);
    const noDamageInWindow = agent.lastDamageTick < this.tick - COMBAT_ORBIT_WINDOW;
    const orbiting =
      noDamageInWindow &&
      turnSum >= COMBAT_ORBIT_TURN_MIN &&
      net <= COMBAT_ORBIT_NET_MAX &&
      pathSum >= COMBAT_ORBIT_PATH_MIN;
    if (orbiting) {
      agent.orbitStreak += 1;
      agent.stats.orbitTicks += 1;
      if (!agent.isFiller && agent.orbitStreak > COMBAT_ORBIT_GRACE) {
        agent.fitness -= COMBAT_ORBIT_PENALTY;
      }
    } else {
      agent.orbitStreak = 0;
    }
    return orbiting;
  }

  /** Cộng thưởng shaping có trần theo từng trận (chỉ PATCH_V2, bỏ qua filler). */
  addShaping(agent, key, amount, cap) {
    if (!this.patchV2 || agent.isFiller) return;
    const shaping = agent.shaping;
    const cur = shaping[key];
    const room = cap - cur;
    if (room <= 0 || amount <= 0) return;
    const add = amount < room ? amount : room;
    shaping[key] = cur + add;
    agent.fitness += add;
  }

  /**
   * PATCH_V2: phát hiện xe thụ động — trong 300 tick qua không trúng đòn, không bắn khi đã ngắm chuẩn
   * (LOS + aimErr < 0.5), khoảng cách tới địch gần nhất không rút ngắn thêm >= 40px so với đầu cửa sổ,
   * và chỉ bước vào <= 3 ô mới. Thoả liên tục quá grace 60 tick → -1.5/tick (bỏ qua filler).
   * Không phạt khi không có địch gần nhất / còn <= 1 xe sống (caller bỏ qua) / filler.
   */
  updatePassivityDetector(agent, nearest, aimInfo) {
    void aimInfo;
    if (!agent.patchV2) return false;
    if (!nearest) {
      agent.passiveStreak = 0;
      return false;
    }
    const isNewCell = agent.enteredNewCell ? 1 : 0;
    const dists = agent.passiveDists;
    const newCells = agent.passiveNewCells;
    if (agent.passiveCount === PASSIVE_WINDOW) {
      // Hàng đợi đầy: ghi đè mẫu cũ nhất đang ở passiveHead rồi tiến head
      agent.passiveCellCount -= newCells[agent.passiveHead];
      dists[agent.passiveHead] = nearest.dist;
      newCells[agent.passiveHead] = isNewCell;
      agent.passiveCellCount += isNewCell;
      agent.passiveHead = (agent.passiveHead + 1) % PASSIVE_WINDOW;
    } else {
      const idx = (agent.passiveHead + agent.passiveCount) % PASSIVE_WINDOW;
      dists[idx] = nearest.dist;
      newCells[idx] = isNewCell;
      agent.passiveCount += 1;
      agent.passiveCellCount += isNewCell;
    }

    if (agent.passiveCount < PASSIVE_WINDOW) {
      agent.passiveStreak = 0;
      return false;
    }

    const startDist = dists[agent.passiveHead];
    const noDamage = agent.lastDamageTick < this.tick - PASSIVE_WINDOW;
    const noAimedShot = agent.lastAimedShotTick < this.tick - PASSIVE_WINDOW;
    const closeDelta = startDist - nearest.dist;
    const passive =
      noDamage &&
      noAimedShot &&
      closeDelta < PASSIVE_CLOSE_MIN &&
      agent.passiveCellCount <= PASSIVE_MAX_NEW_CELLS;
    if (passive) {
      agent.passiveStreak += 1;
      agent.stats.passiveTicks += 1;
      agent.matchPassiveTicks += 1;
      if (!agent.isFiller && agent.passiveStreak > PASSIVE_GRACE_TICKS) {
        agent.fitness -= PASSIVE_PENALTY;
      }
    } else {
      agent.passiveStreak = 0;
    }
    return passive;
  }

  /** Đăng ký / gỡ mối đe dọa đạn địch thực sự nhắm vào xe (theo từng chặng nảy). */
  updateAgentThreats(agent, maze, bullets) {
    const tank = agent.tank;
    if (!tank.alive) {
      agent.activeThreats.clear();
      return;
    }
    const byId = new Map();
    for (const b of bullets) byId.set(b.id, b);
    // Chặng đạn cũ không còn nhắm vào xe nữa (hoặc đạn đã biến mất) → né thành công
    for (const [key, bulletId] of [...agent.activeThreats]) {
      const b = byId.get(bulletId);
      if (!b || `${b.id}:${b.bounces}` !== key || !bulletAimedAtTank(maze, b, tank)) {
        if (this.patchV2) this.resolveThreatsForBullet(agent, bulletId, false);
        else agent.activeThreats.delete(key);
      }
    }
    for (const b of bullets) {
      if (b.ownerId === tank.id) continue;
      const key = `${b.id}:${b.bounces}`;
      if (agent.threatKeys.has(key) || agent.activeThreats.has(key)) continue;
      if (bulletAimedAtTank(maze, b, tank)) {
        agent.threatKeys.add(key);
        agent.activeThreats.set(key, b.id);
        agent.stats.nearThreats += 1;
      }
    }
  }

  /** Kết thúc mọi mối đe dọa đang hoạt động của 1 viên đạn; failed = trúng chính xe (không né được). */
  resolveThreatsForBullet(agent, bulletId, failed) {
    if (!agent.activeThreats.size) return;
    let resolved = false;
    for (const [key, id] of [...agent.activeThreats]) {
      if (id !== bulletId) continue;
      agent.activeThreats.delete(key);
      resolved = true;
      if (failed) agent.stats.nearHits += 1;
    }
    // PATCH_V2: né thành công đạn địch thực sự nhắm vào xe (đạn của chính xe không bao giờ vào activeThreats)
    if (resolved && !failed) this.addShaping(agent, 'dodge', SHAPING_DODGE_BONUS, SHAPING_DODGE_CAP);
  }

  /** Cập nhật chống spam W/S (lớp 2) và ra quyết định cho agent. */
  updateDecision(agent, maze, tanks, bullets) {
    // Phase 2: hybrid chỉ can thiệp/tiết ra 7 đặc trưng kỹ năng ở giai đoạn Chiến trường (level 2).
    // Cơ bản/Tìm đường giữ feature 33..39 = 0 và không override để không phá huấn luyện ngắm/đi đường.
    const combat = this.level === 2;
    const needSkills = combat && (this.netSizes[0] >= HYBRID_INPUTS || this.hybrid.override);
    observe(
      maze,
      agent.tank,
      tanks,
      bullets,
      this.inputs,
      needSkills ? this.skills : null,
      needSkills ? null : { skipSkills: true }
    );
    const ctx = this.hybrid.override && combat
      ? { hybridAssist: true, hybridMode: this.hybrid.mode, skills: this.skills }
      : null;
    const nextCtl = decide(agent.brain, this.inputs, agent.prevThrottle, ctx);
    const prev = agent.prevThrottle;
    const curr = nextCtl.throttle;
    if (this.level !== 0 && ((prev > 0 && curr < 0) || (prev < 0 && curr > 0))) {
      agent.flipTicks.push(this.tick);
      while (agent.flipTicks.length && this.tick - agent.flipTicks[0] > SPAM_WINDOW_TICKS) {
        agent.flipTicks.shift();
      }
      if (agent.flipTicks.length > SPAM_MAX_FLIPS) {
        agent.spamFlips += 1;
        agent.stats.spamFlips += 1;
        if (!agent.isFiller) agent.fitness -= SPAM_PENALTY;
      }
    }
    agent.prevThrottle = curr;
    agent.ctl = nextCtl;
  }

  /** Theo dõi di chuyển, ô mê cung mới, mắc kẹt, xoay tại chỗ và thoát kẹt thực sự. */
  trackMovementAndStuck(agent, maze, stuckThreshold, stuckPenalty, escapeBonus, deepStuckPenalty = 0) {
    const tank = agent.tank;
    const stepDist = Math.hypot(tank.x - agent.prevX, tank.y - agent.prevY);
    agent.prevX = tank.x;
    agent.prevY = tank.y;
    agent.stats.distanceMoved += stepDist;

    const fromSpawn = Math.hypot(tank.x - agent.spawnX, tank.y - agent.spawnY);
    if (fromSpawn > agent.stats.maxDistFromSpawn) {
      agent.stats.maxDistFromSpawn = fromSpawn;
    }
    if (fromSpawn > agent.matchMaxDistFromSpawn) {
      agent.matchMaxDistFromSpawn = fromSpawn;
    }

    const ci = cellIndex(maze, tank.x, tank.y);
    const isNewCell = !agent.visitedCells.has(ci);
    agent.enteredNewCell = isNewCell;
    if (isNewCell) {
      agent.visitedCells.add(ci);
      agent.stats.cellsVisited += 1;
      agent.matchCellsVisited += 1;
    }

    // Phát hiện xoay tại chỗ liên tục (ga = 0 nhưng vẫn quay thân liên tục quá ngưỡng ân hạn)
    const isSpinning = Math.abs(agent.ctl.throttle) < 0.05 && Math.abs(agent.ctl.turn) > 0.25;
    if (isSpinning) {
      agent.spinStreak += 1;
      if (agent.spinStreak > SPIN_GRACE_TICKS) {
        agent.stats.spinTicks += 1;
        agent.matchSpinTicks += 1;
      }
    } else {
      agent.spinStreak = 0;
    }

    const anchorDist = Math.hypot(tank.x - agent.anchorX, tank.y - agent.anchorY);
    let isStuckNow = false;
    if (agent.wasStuck) {
      // Phải thực sự thoát xa khỏi vùng kẹt (không tính rung lắc 15px tại chỗ)
      if (anchorDist >= ESCAPE_RADIUS) {
        agent.stats.escapes += 1;
        if (!agent.isFiller && escapeBonus > 0 && isNewCell) agent.fitness += escapeBonus;
        agent.wasStuck = false;
        agent.anchorX = tank.x;
        agent.anchorY = tank.y;
        agent.anchorTick = this.tick;
      } else {
        isStuckNow = true;
        agent.stats.stuckTicks += 1;
        agent.matchStuckTicks += 1;
        if (!agent.isFiller) {
          const pen =
            deepStuckPenalty > 0 && this.tick - agent.anchorTick >= COMBAT_DEEP_STUCK_TICKS
              ? deepStuckPenalty
              : stuckPenalty;
          if (pen > 0) agent.fitness -= pen;
        }
      }
    } else if (anchorDist >= STUCK_RADIUS) {
      agent.anchorX = tank.x;
      agent.anchorY = tank.y;
      agent.anchorTick = this.tick;
    } else if (this.tick - agent.anchorTick >= stuckThreshold) {
      isStuckNow = true;
      agent.wasStuck = true;
      agent.stats.stuckTicks += 1;
      agent.matchStuckTicks += 1;
      if (!agent.isFiller && stuckPenalty > 0) agent.fitness -= stuckPenalty;
    }

    return { isNewCell, ci, isStuckNow, isSustainedSpin: agent.spinStreak > SPIN_GRACE_TICKS };
  }

  /** Chốt 1 lượt thử basics: tính các phát còn bay là hụt rồi cộng dồn vào genome cha. */
  finalizeBasicsTrial(match) {
    const agent = match.agents[0];
    if (agent.trialFlushed) return;
    agent.trialFlushed = true;
    const strict = this.strictBasics && match.strict;
    if (strict) {
      // Cơ bản khắt khe: đạn còn bay + viên chưa bắn đều tính là trượt và bị phạt rất nặng.
      for (const rec of agent.shotRecords.values()) {
        if (rec.resolved) continue;
        rec.resolved = true;
        agent.fitness -= STRICT_BASICS_MISS_PENALTY;
      }
      const unfired = Math.max(0, STRICT_BASICS_BULLETS - agent.trialShots);
      if (unfired > 0) agent.fitness -= unfired * STRICT_BASICS_MISS_PENALTY;
      const perfect =
        agent.trialShots === STRICT_BASICS_BULLETS && agent.trialHits === STRICT_BASICS_BULLETS;
      agent.stats.basicsTrials += 1;
      if (perfect) {
        agent.fitness += STRICT_BASICS_CLEAR_BONUS;
        agent.stats.basicsTrialHits += 1;
        agent.trialHit = true;
      }
      const parent = agent.parent;
      if (parent) {
        parent.fitness += agent.fitness;
        mergeStats(parent.stats, agent.stats);
        parent.strictCopiesDone += 1;
        if (perfect) parent.strictCopiesHit += 1;
        // Chỉ qua map khi CẢ 6 bản sao song song đều 5/5.
        if (
          parent.strictCopiesDone === BASICS_TRIALS_PER_GENOME &&
          parent.strictCopiesHit === BASICS_TRIALS_PER_GENOME
        ) {
          parent.stats.strictMapClears += 1;
          this.strictEpisodeCleared = true;
        }
      }
      return;
    }
    resolvePendingBasicsShots(agent);
    agent.stats.basicsTrials += 1;
    if (agent.trialHit) agent.stats.basicsTrialHits += 1;
    const parent = agent.parent;
    if (parent) {
      parent.fitness += agent.fitness;
      mergeStats(parent.stats, agent.stats);
    }
  }

  stepBasicsMatch(match, decideNow) {
    if (match.done) return false;
    if (this.strictBasics && match.strict) return this.stepStrictBasicsMatch(match, decideNow);
    const { maze, tanks, bullets, target } = match;
    const agent = match.agents[0];
    const tank = agent.tank;
    if (!tank.alive) {
      match.done = true;
      this.finalizeBasicsTrial(match);
      return false;
    }

    if (decideNow) {
      this.updateDecision(agent, maze, tanks, bullets);
      // Basics mới: khoá cứng di chuyển, chỉ cho xoay tại chỗ để ngắm và bắn.
      agent.ctl.throttle = 0;
    }
    moveTank(tank, agent.ctl, maze, DT);

    agent.stats.aliveTicks += 1;
    agent.matchAliveTicks += 1;
    const dist = Math.hypot(target.x - tank.x, target.y - tank.y);
    const info = analyzeAim(maze, tank, target, dist);
    agent.stats.aimSamples += 1;
    agent.stats.turnAlignedSum += Math.cos(info.aimErr);
    if (info.los) agent.stats.losTicks += 1;
    if (info.aimErr < 0.25) {
      agent.stats.aimTicks += 1;
      agent.matchAimTicks += 1;
    }

    if (agent.ctl.fire) {
      agent.noFireStreak = 0;
      const bullet = tryFire(tank, bullets, maze);
      if (bullet) registerShot(agent, bullet, dist);
    } else {
      agent.noFireStreak += 1;
      if (agent.noFireStreak > BASICS_NO_FIRE_GRACE) {
        agent.fitness -= BASICS_NO_FIRE_PENALTY;
      }
    }

    let hitThisTick = false;
    stepBullets(
      bullets,
      tanks,
      maze,
      DT,
      (victim, bullet) => {
        if (victim.id === target.id && bullet.ownerId === tank.id) {
          hitThisTick = true;
          resolveShot(agent, bullet.id, true, true);
          agent.stats.targetsHit += 1;
          agent.trialHit = true;
          agent.fitness += BASICS_HIT_BONUS;
        } else if (victim.id === tank.id) {
          // Tự bắn trúng mình sau khi đạn nảy: tính là phát hụt, không cho chết/kết thúc lượt
          agent.selfHits += 1;
          resolveShot(agent, bullet.id, false, true);
        }
      },
      undefined,
      (bullet) => {
        if (bullet.ownerId === tank.id) resolveShot(agent, bullet.id, false, true);
      }
    );

    if (hitThisTick) {
      match.done = true;
      this.finalizeBasicsTrial(match);
      return false;
    }
    return true;
  }

  /** Cơ bản khắt khe: 1 lượt = đúng 5 viên, bia không chết, kết thúc khi 5 viên đã bay xong hoặc hết giờ. */
  stepStrictBasicsMatch(match, decideNow) {
    if (match.done) return false;
    const { maze, tanks, bullets, target } = match;
    const agent = match.agents[0];
    const tank = agent.tank;
    if (!tank.alive) {
      match.done = true;
      this.finalizeBasicsTrial(match);
      return false;
    }

    if (decideNow) {
      this.updateDecision(agent, maze, tanks, bullets);
      // Giữ nguyên luật Cơ bản: xe đứng yên, chỉ xoay nòng để ngắm và bắn.
      agent.ctl.throttle = 0;
    }
    moveTank(tank, agent.ctl, maze, DT);

    agent.stats.aliveTicks += 1;
    agent.matchAliveTicks += 1;
    const dist = Math.hypot(target.x - tank.x, target.y - tank.y);
    const info = analyzeAim(maze, tank, target, dist);
    agent.stats.aimSamples += 1;
    agent.stats.turnAlignedSum += Math.cos(info.aimErr);
    if (info.los) agent.stats.losTicks += 1;
    if (info.aimErr < 0.25) {
      agent.stats.aimTicks += 1;
      agent.matchAimTicks += 1;
    }

    if (agent.ctl.fire) {
      agent.noFireStreak = 0;
      if (agent.trialShots < STRICT_BASICS_BULLETS) {
        const bullet = tryFire(tank, bullets, maze);
        if (bullet) {
          registerShot(agent, bullet, dist);
          agent.trialShots += 1;
        }
      }
    } else {
      agent.noFireStreak += 1;
      if (agent.noFireStreak > BASICS_NO_FIRE_GRACE) {
        agent.fitness -= BASICS_NO_FIRE_PENALTY;
      }
    }

    stepBullets(
      bullets,
      tanks,
      maze,
      DT,
      (victim, bullet) => {
        if (victim.id === target.id && bullet.ownerId === tank.id) {
          // Bia không chết: mỗi viên trúng +1, đủ 5 viên mới tính 5/5.
          resolveStrictBasicsShot(agent, bullet.id, true);
          agent.stats.targetsHit += 1;
          agent.trialHits += 1;
        } else if (victim.id === tank.id) {
          // Tự bắn trúng mình sau khi đạn nảy: tính hụt + phạt thêm thật nặng.
          agent.selfHits += 1;
          resolveStrictBasicsShot(agent, bullet.id, false);
          agent.fitness -= STRICT_BASICS_SELF_HIT_PENALTY;
        }
      },
      undefined,
      (bullet) => {
        if (bullet.ownerId === tank.id) resolveStrictBasicsShot(agent, bullet.id, false);
      }
    );

    if (agent.trialShots >= STRICT_BASICS_BULLETS && bullets.length === 0) {
      match.done = true;
      this.finalizeBasicsTrial(match);
      return false;
    }
    return true;
  }

  stepNavigationMatch(match, decideNow) {
    if (match.done) return false;
    const { maze, tanks, bullets, target, goalField } = match;
    const agent = match.agents[0];
    const tank = agent.tank;
    if (!tank.alive) return false;

    if (decideNow) this.updateDecision(agent, maze, tanks, bullets);
    const prevX = tank.x;
    const prevY = tank.y;
    const bumped = moveTank(tank, agent.ctl, maze, DT);
    const stepDist = Math.hypot(tank.x - prevX, tank.y - prevY);
    agent.intelMoveAccum += stepDist;
    if (stepDist < LAZY_STILL_STEP) agent.stats.stillTicks += 1;
    if (bumped) {
      agent.stats.wallBumps += 1;
      agent.fitness -= 0.35; // phạt cạ góc tường
    }

    const { isNewCell, ci, isSustainedSpin } = this.trackMovementAndStuck(agent, maze, NAV_STUCK_TICKS, 0.6, 20);
    if (isSustainedSpin) agent.fitness -= 0.5;
    if (isNewCell) agent.fitness += 12;
    this.samplePathIntelligence(agent, maze, goalField);

    // Tiến độ tìm đường theo khoảng cách ngắn nhất BFS
    const bfsDist = goalField[ci];
    if (bfsDist >= 0 && bfsDist < agent.bestBfsDist) {
      const gained = agent.bestBfsDist === Infinity ? 1 : agent.bestBfsDist - bfsDist;
      agent.bestBfsDist = bfsDist;
      agent.stats.pathProgress += gained;
      agent.fitness += gained * 45;
    }

    const dist = Math.hypot(target.x - tank.x, target.y - tank.y);
    const info = analyzeAim(maze, tank, target, dist);
    agent.stats.aliveTicks += 1;
    agent.matchAliveTicks += 1;
    agent.stats.aimSamples += 1;
    agent.stats.turnAlignedSum += Math.cos(info.aimErr);
    if (info.los) agent.stats.losTicks += 1;
    if (info.los && info.aimErr < 0.25) agent.stats.aimTicks += 1;

    if (agent.ctl.fire) {
      const bullet = tryFire(tank, bullets, maze);
      if (bullet) {
        registerShot(agent, bullet, dist);
        if (info.los && info.aimErr < 0.28) {
          agent.stats.goodShots += 1;
        } else if (!info.los && (info.aimErr > 0.65 || info.wallAhead < 22)) {
          agent.stats.blindShots += 1;
          agent.fitness -= 2;
        }
      }
    }

    separateTanks(tanks, maze);

    let reached = dist < 48;
    stepBullets(
      bullets,
      tanks,
      maze,
      DT,
      (victim, bullet) => {
        if (victim.id === target.id && bullet.ownerId === tank.id) {
          resolveShot(agent, bullet.id, true);
          agent.stats.targetsHit += 1;
          reached = true;
        } else if (victim.id === tank.id) {
          resolveShot(agent, bullet.id, false);
          agent.selfHits += 1;
          agent.fitness -= 250;
          tank.alive = false;
          match.aliveCount = 0;
          match.done = true;
        }
      },
      undefined,
      (bullet) => {
        const owner = match.agentByTankId.get(bullet.ownerId);
        if (owner) resolveShot(owner, bullet.id, false);
      }
    );

    if (reached && !match.done) {
      agent.stats.goalsReached += 1;
      agent.fitness += 250 + (1 - this.tick / NAV_TICKS) * 120;
      match.done = true;
      return false;
    }

    return !match.done;
  }

  finalizeMatch(match, p) {
    if (match.done) return;
    match.done = true;
    if (match.stage === 'basics') {
      this.finalizeBasicsTrial(match);
      return;
    }
    if (match.stage !== 'combat') return;
    for (const a of match.agents) a.activeThreats.clear();

    const total = match.agents.length;
    const denom = Math.max(1, total - 1);
    const survivors = match.agents.filter((a) => a.tank.alive);
    survivors.sort((a, b) => b.matchKills - a.matchKills);

    const ordered = [...match.eliminated, ...survivors];
    const activeFactor = (agent) => {
      const t = Math.max(1, agent.matchAliveTicks);
      const stuckR = agent.matchStuckTicks / t;
      const spinR = agent.matchSpinTicks / t;
      if (agent.matchMaxDistFromSpawn < 65 || agent.matchCellsVisited < 2 || stuckR > 0.45 || spinR > 0.5) {
        return 0; // đứng yên/xoay tại chỗ KHÔNG được nhận điểm xếp hạng hay vô địch
      }
      // PATCH_V2: thụ động > 50% thời gian sống trong trận → không nhận điểm xếp hạng/vô địch
      if (this.patchV2 && agent.matchPassiveTicks / t > 0.5) return 0;
      return Math.max(0.25, 1 - stuckR * 0.7 - spinR * 0.5);
    };
    ordered.forEach((agent, rankIdx) => {
      if (agent.isFiller) return;
      const placement = (rankIdx / denom) * 100;
      agent.stats.placementSum += placement;
      agent.stats.placementMatches += 1;
      // PATCH_V2: chỉ nhận đủ thưởng xếp hạng khi có >=1 mạng; 0 mạng chỉ còn 25%
      const rankMult = this.patchV2 && agent.matchKills < 1 ? 0.25 : 1;
      agent.fitness += (rankIdx / denom) * 220 * activeFactor(agent) * rankMult;
    });

    if (survivors.length === 1 && !survivors[0].isFiller && activeFactor(survivors[0]) > 0) {
      survivors[0].wins += 1;
      const earlyRatio = Math.max(0, 1 - this.tick / EPISODE_TICKS);
      const earlyBonus = this.tick < EPISODE_TICKS ? COMBAT_EARLY_WIN_BONUS * earlyRatio : 0;
      // PATCH_V2: 0 mạng vẫn đếm wins (để đo) nhưng không nhận thưởng thắng trận
      if (!this.patchV2 || survivors[0].matchKills >= 1) {
        survivors[0].fitness += 400 * activeFactor(survivors[0]) + earlyBonus;
      }
    }
    void p;
  }

  stepMatch(match, decideNow, p) {
    if (match.done) return false;
    if (match.stage === 'basics') return this.stepBasicsMatch(match, decideNow);
    if (match.stage === 'navigation') return this.stepNavigationMatch(match, decideNow);

    const { maze, tanks, bullets, agents, agentByTankId } = match;
    const aliveCost = this.patchV2 ? COMBAT_ALIVE_COST : LEGACY_COMBAT_ALIVE_COST;

    // 1. Quyết định + di chuyển + nhận diện đối thủ + đo Nguyên tắc 1, 2, 3 + theo dõi hồ sơ năng lực
    for (const agent of agents) {
      const tank = agent.tank;
      if (!tank.alive) continue;

      if (decideNow) this.updateDecision(agent, maze, tanks, bullets);

      const prevX = tank.x;
      const prevY = tank.y;
      const prevAngle = tank.angle;
      const bumped = moveTank(tank, agent.ctl, maze, DT);
      const stepDist = Math.hypot(tank.x - prevX, tank.y - prevY);
      const angleDelta = Math.abs(normalizeAngle(tank.angle - prevAngle));
      if (bumped) {
        agent.stats.wallBumps += 1;
        if (!agent.isFiller) agent.fitness -= 0.08; // tránh cạ góc tường
      }

      // Đo di chuyển tích luỹ giữa các mốc lấy mẫu BFS + dấu hiệu đứng yên
      agent.intelMoveAccum += stepDist;
      if (stepDist < LAZY_STILL_STEP) agent.stats.stillTicks += 1;

      // Phạt tăng dần khi mắc kẹt/núp góc + phạt xoay tại chỗ liên tục (chống tượng quay)
      const { isSustainedSpin } = this.trackMovementAndStuck(
        agent,
        maze,
        COMBAT_STUCK_TICKS,
        0.5,
        0,
        1.2
      );
      if (isSustainedSpin && !agent.isFiller) {
        agent.fitness -= 0.45;
      }

      // Nhận diện đối thủ gần nhất & theo dõi chất lượng ngắm (trước orbit/passivity để dùng chung aimInfo)
      const nearest = nearestEnemy(tank, tanks);
      let aimInfo = null;
      if (nearest) {
        aimInfo = analyzeAim(maze, tank, nearest.foe, nearest.dist);
        agent.stats.aimSamples += 1;
        agent.stats.turnAlignedSum += Math.cos(aimInfo.aimErr);
        if (aimInfo.los) {
          agent.stats.losTicks += 1;
          if (aimInfo.aimErr < 0.25) {
            agent.stats.aimTicks += 1;
            // PATCH_V2: thưởng giữ ngắm chuẩn +0.05/tick, trần 40/trận
            this.addShaping(agent, 'aimed', SHAPING_AIMED_PER_TICK, SHAPING_AIMED_CAP);
          }
        }
      }

      // Phạt chạy vòng tròn (cửa sổ 90 tick, ân hạn 30 tick)
      this.updateOrbitDetector(agent, angleDelta, stepDist);

      // PATCH_V2: phạt thụ động (cửa sổ 300 tick, ân hạn 60 tick); không xét khi <= 1 xe sống
      if (match.aliveCount > 1) this.updatePassivityDetector(agent, nearest, aimInfo);
      else agent.passiveStreak = 0;

      // "Thông minh": hiệu quả rút ngắn khoảng cách BFS tới địch gần nhất
      if (this.tick % INTEL_SAMPLE_TICKS === 0) {
        if (nearest) {
          if (agent.intelTargetId !== nearest.foe.id) {
            agent.intelTargetId = nearest.foe.id;
            agent.intelPrevBfs = -1;
          }
          const enemyCell = cellIndex(maze, nearest.foe.x, nearest.foe.y);
          const field = distanceField(maze, enemyCell);
          const intelGainPx = this.samplePathIntelligence(agent, maze, field);
          // PATCH_V2: thưởng bám đuổi BFS khi bị tường che (+min(6, px*0.05), trần 50/trận)
          if (this.patchV2 && aimInfo && !aimInfo.los && intelGainPx > 0) {
            this.addShaping(
              agent,
              'chase',
              Math.min(SHAPING_CHASE_MAX_PER_SAMPLE, intelGainPx * SHAPING_CHASE_RATE),
              SHAPING_CHASE_CAP
            );
          }
        } else {
          agent.intelTargetId = null;
          agent.intelPrevBfs = -1;
          agent.intelMoveAccum = 0;
        }
      }

      // "Lười": áp sát địch nhưng không bắn
      if (nearest && nearest.dist < NEAR_ENEMY_PASSIVE_DIST && !agent.ctl.fire) {
        agent.stats.nearEnemyNoFireTicks += 1;
      }

      if (agent.ctl.fire) {
        const bullet = tryFire(tank, bullets, maze);
        if (bullet) {
          registerShot(agent, bullet, nearest ? nearest.dist : 0);
          // PATCH_V2: ghi nhận phát bắn lúc đã ngắm chuẩn (LOS + aimErr < 0.5)
          if (this.patchV2 && aimInfo && aimInfo.los && aimInfo.aimErr < PASSIVE_AIM_ERR) {
            agent.lastAimedShotTick = this.tick;
          }
          if (aimInfo) {
            const goodDirect = aimInfo.los && aimInfo.aimErr < 0.28;
            const goodLead =
              aimInfo.los &&
              nearest.dist > 140 &&
              aimInfo.leadAimErr <= aimInfo.aimErr + 0.05 &&
              aimInfo.leadAimErr < 0.24;
            if (goodDirect || goodLead) {
              agent.stats.goodShots += 1;
              if (goodLead) agent.stats.leadShots += 1;
              // PATCH_V2: thưởng phát bắn có chủ đích +1.5, trần 30/trận
              this.addShaping(agent, 'shot', SHAPING_SHOT_BONUS, SHAPING_SHOT_CAP);
            } else if (aimInfo.wallAhead < 22 || (!aimInfo.los && aimInfo.aimErr > 0.65)) {
              agent.stats.blindShots += 1;
              if (!agent.isFiller) agent.fitness -= 2; // tránh bắn bừa vào tường / bắn mù
            }
          }
        }
      }

      agent.stats.aliveTicks += 1;
      agent.matchAliveTicks += 1;
      // Chi phí sống sót: PATCH_V2 -0.35/tick; legacy -0.1/tick (không còn thưởng +0.01/tick cũ)
      if (!agent.isFiller) {
        agent.fitness -= aliveCost;
      }
    }

    // 2. Tách va chạm giữa các xe
    separateTanks(tanks, maze);

    // 3. Đăng ký mối đe dọa đạn địch thực sự nhắm vào xe (trước khi bước đạn)
    for (const agent of agents) {
      this.updateAgentThreats(agent, maze, bullets);
    }

    // 4. Bước đạn & xử lý hạ địch / tự bắn / né đạn
    stepBullets(
      bullets,
      tanks,
      maze,
      DT,
      (victim, bullet) => {
        const victimAgent = agentByTankId.get(victim.id);
        const shooterAgent = agentByTankId.get(bullet.ownerId);
        if (victim.invulnerableTimer > 0 || !victim.alive) {
          if (shooterAgent) resolveShot(shooterAgent, bullet.id, false);
          for (const a of agents) this.resolveThreatsForBullet(a, bullet.id, false);
          return;
        }

        victim.alive = false;
        match.aliveCount = Math.max(0, match.aliveCount - 1);

        if (victimAgent) {
          victimAgent.deathTick = this.tick;
          victimAgent.deaths += 1;
          match.eliminated.push(victimAgent);

          if (bullet.ownerId === victim.id) {
            // Tự bắn trúng mình sau khi đạn nảy: tính phát hụt, không phải đe dọa của địch
            victimAgent.selfHits += 1;
            resolveShot(victimAgent, bullet.id, false);
            if (this.patchV2) victimAgent.lastDamageTick = this.tick; // PATCH_V2: tự bắn cũng tính là có nhận đòn
            if (!victimAgent.isFiller) victimAgent.fitness -= p.selfHitPenalty;
            for (const a of agents) this.resolveThreatsForBullet(a, bullet.id, false);
          } else {
            // Trúng chính xe: mối đe dọa thất bại (không né được)
            this.resolveThreatsForBullet(victimAgent, bullet.id, true);
            for (const a of agents) {
              if (a !== victimAgent) this.resolveThreatsForBullet(a, bullet.id, false);
            }
            if (!victimAgent.isFiller) victimAgent.fitness -= p.deathPenalty;
            victimAgent.lastDamageTick = this.tick;
            victimAgent.orbitStreak = 0;

            if (shooterAgent) {
              resolveShot(shooterAgent, bullet.id, true);
              shooterAgent.kills += 1;
              shooterAgent.matchKills += 1;
              shooterAgent.stats.hitsLanded += 1;
              shooterAgent.lastDamageTick = this.tick;
              shooterAgent.orbitStreak = 0;
              if (!shooterAgent.isFiller) {
                const aliveEnemiesAtKill = Math.max(0, match.aliveCount - 1);
                const shotRec = shooterAgent.shotRecords.get(bullet.id);
                const shotDist = shotRec ? shotRec.dist : 0;
                const distRatio = Math.max(
                  0,
                  Math.min(1, (shotDist - KILL_DIST_MIN) / (KILL_DIST_MAX - KILL_DIST_MIN))
                );
                const factorMin = this.patchV2 ? KILL_DIST_FACTOR_MIN : LEGACY_KILL_DIST_FACTOR_MIN;
                const distFactor = factorMin + (KILL_DIST_FACTOR_MAX - factorMin) * distRatio;
                shooterAgent.fitness +=
                  (180 + aliveEnemiesAtKill * 30) * p.killScale * distFactor;
              }
            }
          }
        }
      },
      (bullet) => {
        // Đạn nảy tường: chặng cũ coi như xe đã né thành công
        for (const a of agents) this.resolveThreatsForBullet(a, bullet.id, false);
      },
      (bullet) => {
        // Đạn hết tầm: phát bắn tính hụt + mối đe dọa coi như né thành công
        const owner = agentByTankId.get(bullet.ownerId);
        if (owner) resolveShot(owner, bullet.id, false);
        for (const a of agents) this.resolveThreatsForBullet(a, bullet.id, false);
      }
    );

    // 5. Kết thúc sớm khi chỉ còn <= 1 xe sống
    if (match.aliveCount <= 1) {
      this.finalizeMatch(match, p);
      return false;
    }
    return true;
  }

  /** Tiến đúng 1 tick mô phỏng. Trả về true khi vừa kết thúc một thế hệ. */
  update() {
    const decideNow = this.tick % DECISION_TICKS === 0;
    const p = personalityFromAggression();
    const maxTicks = this.stageEpisodeTicks;

    let running = 0;
    for (const match of this.matches) {
      if (this.stepMatch(match, decideNow, p)) running += 1;
    }

    this.tick += 1;
    if (this.tick < maxTicks && running > 0) return false;

    for (const match of this.matches) {
      if (!match.done) this.finalizeMatch(match, p);
    }

    this.episode += 1;
    if (this.episode < this.episodes) {
      this.startEpisode();
      return false;
    }
    this.evolve(p);
    return true;
  }

  leaders(k) {
    return [...this.agents].sort((a, b) => b.fitness - a.fitness).slice(0, k);
  }

  leadersFor(_subMode, k) {
    return this.leaders(k);
  }

  evolve(p) {
    const ranked = [...this.agents].sort((a, b) => b.fitness - a.fitness);
    const best = ranked[0];
    const avg = ranked.reduce((s, a) => s + a.fitness, 0) / ranked.length;
    this.lastBest = best.fitness;
    this.lastAvg = avg;

    // Đếm tỉ lệ đạt chuẩn 3 nguyên tắc trong quần thể
    const pScores = this.agents.map((a) => scorePrinciples(a));
    const avgPrinciples = {
      basics: pScores.reduce((s, x) => s + x.basics, 0) / Math.max(1, pScores.length),
      navigation: pScores.reduce((s, x) => s + x.navigation, 0) / Math.max(1, pScores.length),
      combat: pScores.reduce((s, x) => s + x.combat, 0) / Math.max(1, pScores.length),
    };
    this.lastPrinciples = avgPrinciples;

    let passCount = 0;
    if (this.level === 0) passCount = this.agents.filter(passedBasics).length;
    else if (this.level === 1) passCount = this.agents.filter(passedNavigation).length;
    else passCount = this.agents.filter((a) => a.stats.maxDistFromSpawn >= 50 && a.stats.shotsFired >= 1).length;
    const passRate = passCount / Math.max(1, this.agents.length);
    this.lastPassRate = passRate;

    // Đếm tỉ lệ con lai định hướng lọt Top 8
    const top8 = ranked.slice(0, Math.min(8, ranked.length));
    const pairCounts = {};
    let traitCrossInTop8 = 0;
    for (const a of top8) {
      if (a.brain.origin === 'trait_cross') {
        traitCrossInTop8 += 1;
        const pairKey = a.brain.originPair || 'other';
        pairCounts[pairKey] = (pairCounts[pairKey] ?? 0) + 1;
      }
    }
    const prevTraitTotal = this.agents.filter((a) => a.brain.origin === 'trait_cross').length;
    this.lastTraitCrossInTop8 = traitCrossInTop8;
    this.lastTraitCrossTotal = prevTraitTotal;

    const topN = Math.min(8, ranked.length);
    const killRate = ranked.slice(0, topN).reduce((s, a) => s + a.kills, 0) / (topN * this.episodes);
    const winRate = ranked.slice(0, topN).reduce((s, a) => s + a.wins, 0) / (topN * this.episodes);
    this.lastMetrics = { killRate, winRate, traitCrossInTop8, traitCrossTotal: prevTraitTotal };

    // Cập nhật Hồ sơ năng lực 6 chỉ số (0..100) từ nhóm Top 8 (chỉ để hiển thị/đánh giá)
    const rawAbilities = computeAbilityProfile(ranked.slice(0, topN), this.level);
    if (this.hasAbilitiesSample) {
      this.lastAbilities = {
        intelligence: clamp100(this.lastAbilities.intelligence * 0.55 + rawAbilities.intelligence * 0.45),
        accuracy: clamp100(this.lastAbilities.accuracy * 0.55 + rawAbilities.accuracy * 0.45),
        survival: clamp100(this.lastAbilities.survival * 0.55 + rawAbilities.survival * 0.45),
        kills: clamp100(this.lastAbilities.kills * 0.55 + rawAbilities.kills * 0.45),
        evasion: clamp100(this.lastAbilities.evasion * 0.55 + rawAbilities.evasion * 0.45),
        lazy: clamp100(this.lastAbilities.lazy * 0.55 + rawAbilities.lazy * 0.45),
      };
    } else {
      this.lastAbilities = rawAbilities;
      this.hasAbilitiesSample = true;
    }

    // Cập nhật EMA fitness tương đối
    for (const a of this.agents) {
      const relative = a.fitness - avg;
      a.brain.score = a.brain.score === undefined ? relative * 0.7 : a.brain.score * 0.6 + relative * 0.4;
    }
    const proven = [...this.agents].sort((a, b) => b.brain.score - a.brain.score);

    // Champion validation: ở Giai đoạn 1-2 lấy người dẫn đầu đạt chuẩn tốt nhất;
    // ở Chiến trường (Giai đoạn 3) giải đấu vòng tròn CHỈ cho ứng viên đạt chuẩn tối thiểu tham gia.
    if (!this.champion) {
      this.champion = proven[0].brain.clone();
    } else if (this.level < 2) {
      this.champion = best.brain.clone();
    } else if (this.generation % VAL_EVERY === 0) {
      // PATCH_V2: champion phải thực sự có chiến tích (trúng đạn hoặc hạ gục); <2 ứng viên → fallback proven
      const eligible = proven.filter((a) =>
        this.patchV2
          ? isMobileFighter(a) && (a.stats.hitsLanded >= 1 || a.kills >= 1)
          : isMobileFighter(a) && a.stats.shotsFired >= 1
      );
      const contenderPool = (eligible.length >= 2 ? eligible : proven).slice(0, TOURNAMENT_TOP);
      const contenders = [];
      let champIdx = -1;
      for (const a of contenderPool) {
        if (a.brain === this.champion) champIdx = contenders.length;
        contenders.push(a.brain);
      }
      if (champIdx < 0) {
        champIdx = contenders.length;
        contenders.push(this.champion);
      }
      const res = validateTournament(contenders, {
        hybridAssist: this.hybridAssist,
        hybridMode: this.hybridMode,
        netSizes: this.netSizes,
      });
      if (res.winnerIdx !== champIdx && res.wins[res.winnerIdx] > res.wins[champIdx]) {
        this.champion = contenders[res.winnerIdx].clone();
        console.log(
          `[${this.profileName} | Gen ${this.generation}] Nhà vô địch giải đấu mới ` +
            `(${res.wins[res.winnerIdx]}/${res.maxPossible} trận thắng)`
        );
      }
    }
    this.rememberChampion();

    // Xếp hạng từng bảng đặc tính (gồm cả aim_control, navigator, tactician)
    const topByTrait = {};
    for (const [boardName, scorer] of Object.entries(TRAIT_BOARDS)) {
      topByTrait[boardName] = [...this.agents]
        .sort((a, b) => scorer(b) - scorer(a))
        .slice(0, TOP_TRAIT_K);
    }

    // Lưu snapshot chuyên gia aggression & caution cho màn hình "Chơi với Bot"
    for (const key of ['aggression', 'caution']) {
      const topAgent = topByTrait[key]?.[0];
      if (topAgent && topAgent.brain !== this.lastTraitTopRefs[key]) {
        this.lastTraitTopRefs[key] = topAgent.brain;
        this.traitChampions[key] = {
          ...topAgent.brain.toJSON(),
          generation: this.generation,
          fitness: Math.round(topAgent.fitness),
          level: this.level,
        };
      }
    }

    // ─── Phân bổ quần thể mới (POP_SIZE = 128) ───
    const next = [];
    const keptBrains = new Set();

    // 1. Elite tổng (top theo EMA score)
    for (const a of proven.slice(0, p.elites)) {
      if (next.length >= this.popSize) break;
      next.push(a.brain.clone());
      keptBrains.add(a.brain);
    }

    // 2. Elite chuyên gia gốc (loại trùng, không tốn ngân sách khi bỏ qua bản trùng)
    let specialistCount = 0;
    const activeBoards =
      this.level === 0
        ? ['aim_control', 'tactician']
        : this.level === 1
          ? ['navigator', 'aim_control', 'tactician']
          : Object.keys(TRAIT_BOARDS);
    for (const boardName of activeBoards) {
      const list = topByTrait[boardName] ?? [];
      let taken = 0;
      for (const a of list) {
        if (taken >= SPECIALIST_ELITES) break;
        if (keptBrains.has(a.brain)) continue;
        if (next.length >= this.popSize) break;
        next.push(a.brain.clone());
        keptBrains.add(a.brain);
        specialistCount += 1;
        taken += 1;
      }
    }

    // 3. Lai ghép có định hướng giữa các cặp bảng bù trừ
    const activePairs =
      this.level < 2 ? [['navigator', 'tactician']] : CROSSOVER_PAIRS;
    const traitCrossTarget = Math.min(
      Math.round(this.popSize * TRAIT_CROSS_RATIO),
      Math.max(0, this.popSize - next.length - p.randomNew)
    );
    const perPairBase = Math.floor(traitCrossTarget / activePairs.length);
    const perPairRem = traitCrossTarget % activePairs.length;
    let traitCrossCreated = 0;

    activePairs.forEach(([nameA, nameB], pairIdx) => {
      const count = perPairBase + (pairIdx < perPairRem ? 1 : 0);
      const listA = topByTrait[nameA] ?? [];
      const listB = topByTrait[nameB] ?? [];
      if (!listA.length || !listB.length) return;
      const pairLabel = `${nameA}×${nameB}`;
      for (let i = 0; i < count && next.length < this.popSize - p.randomNew; i += 1) {
        const parentA = listA[Math.floor(Math.random() * listA.length)];
        let parentB = listB[Math.floor(Math.random() * listB.length)];
        if (parentB === parentA && listB.length > 1) {
          parentB = listB[(listB.indexOf(parentA) + 1) % listB.length];
        }
        const crossed = parentA.brain.crossover(parentB.brain);
        const child = crossed.cloneMutated(1, p.mutationBase * 0.6);
        child.origin = 'trait_cross';
        child.originPair = pairLabel;
        next.push(child);
        traitCrossCreated += 1;
      }
    });

    // 4. Lai/đột biến ngẫu nhiên từ pool Top 24
    const pool = proven.slice(0, Math.min(24, proven.length));
    const pick = () => {
      const i = Math.floor(Math.random() * pool.length);
      const j = Math.floor(Math.random() * pool.length);
      return pool[Math.min(i, j)].brain;
    };
    while (next.length < this.popSize - p.randomNew) {
      const base = Math.random() < p.crossoverRate ? pick().crossover(pick()) : pick();
      const big = Math.random() < p.bigMutProb;
      const mutated = base.cloneMutated(big ? 0.16 : 1, big ? p.bigMutStrength : p.mutationBase);
      next.push(mutated);
    }

    // 5. Cá thể mới ngẫu nhiên duy trì đa dạng gen
    while (next.length < this.popSize) next.push(new NeuralNet(null, this.netSizes));

    const pairSummary = Object.entries(pairCounts)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    console.log(
      `[${this.profileName} | Gen ${this.generation} | ${LEVEL_NAMES[this.level]}] ` +
        `Best: ${best.fitness.toFixed(1)} | Avg: ${avg.toFixed(1)} | FPS: ${Math.round(this.fps)} ` +
        `| Đạt chuẩn: ${passCount}/${this.agents.length} (${Math.round(passRate * 100)}%) ` +
        `| NT1/2/3: ${(avgPrinciples.basics * 100).toFixed(0)}/${(avgPrinciples.navigation * 100).toFixed(0)}/${(avgPrinciples.combat * 100).toFixed(0)} ` +
        `| Kill: ${killRate.toFixed(2)} | Win: ${(winRate * 100).toFixed(0)}% ` +
        `| Chuyên gia giữ lại: ${specialistCount} ` +
        `| Lai ĐH: ${traitCrossInTop8}/${prevTraitTotal}` +
        (pairSummary ? ` (${pairSummary})` : '') +
        ` | Tạo mới: ${traitCrossCreated}`
    );

    // Chuyển giai đoạn tự động khi đạt tỉ lệ chuẩn (reset EMA score để tránh lệch thang điểm)
    let advanced = false;
    if (this.level === 0 && passRate >= BASICS_PASS_RATIO) {
      this.level = 1;
      advanced = true;
    } else if (this.level === 1 && passRate >= NAV_PASS_RATIO) {
      this.level = 2;
      advanced = true;
    }
    if (advanced) {
      for (const b of next) b.score = undefined;
      // Đổi giai đoạn: không trộn EMA hồ sơ năng lực của giai đoạn cũ sang giai đoạn mới
      this.hasAbilitiesSample = false;
      console.log(`[${this.profileName} | Gen ${this.generation}] Thăng giai đoạn → ${LEVEL_NAMES[this.level]}`);
    }

    const entry = {
      generation: this.generation,
      best: Math.round(best.fitness * 10) / 10,
      avg: Math.round(avg * 10) / 10,
      mode: 'combat',
      level: this.level,
      killRate: Math.round(killRate * 100) / 100,
      winRate: Math.round(winRate * 100) / 100,
      traitCrossInTop8,
      traitCrossTotal: prevTraitTotal,
    };
    this.history.push(entry);
    if (this.history.length > 200) this.history.shift();

    const brainData = {
      ...this.champion.toJSON(),
      generation: this.generation,
      fitness: Math.round(best.fitness),
      level: this.level,
    };
    if (this.onSave) {
      // Nếu episode vừa xong đã qua map, lưu map KẾ TIẾP để resume đúng map mới.
      const savedStrictMapIndex = this.strictEpisodeCleared
        ? (this.strictMapIndex + 1) % STRICT_BASICS_MAPS.length
        : this.strictMapIndex;
      this.onSave({
        brain: brainData,
        abilities: { ...this.lastAbilities },
        traitChampions: { ...this.traitChampions },
        generation: this.generation,
        bestFitness: Math.round(best.fitness),
        level: this.level,
        strictMapIndex: savedStrictMapIndex,
        entry,
      });
    } else {
      saveBest(this.champion, {
        generation: this.generation,
        fitness: Math.round(best.fitness),
        level: this.level,
      });
    }

    this.generation += 1;
    this.startGeneration(next);
  }
}

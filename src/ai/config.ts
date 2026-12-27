/**
 * config.ts — Cờ tính năng & tham số cho các phase nâng cấp AI Tank.
 *
 * Mặc định sau Phase 2:
 *  - PATCH_V2 = true  (tắt → quay lại hành vi legacy của Trainer)
 *  - HYBRID_ASSIST = false (Phase 2; bật + HYBRID_MODE = override|observe|both)
 *  - NET_V2 = false (Phase 3; bật → mạng lớn hơn [input, 48, 24, 4])
 *  - EPISODES = 5 khi PATCH_V2 bật, 3 khi tắt (hoặc override qua constructor/CLI)
 */

export const DEFAULT_PATCH_V2 = true;
export const DEFAULT_HYBRID_ASSIST = false;
export const DEFAULT_HYBRID_MODE = 'override';
export const DEFAULT_NET_V2 = false;
/** Chế độ "Cơ bản khắt khe": map dựng sẵn 1 hướng bắn trúng, 5 viên/lượt, phạt trượt rất nặng, cả 6 bản sao phải 5/5 mới qua map. */
export const DEFAULT_STRICT_BASICS = false;
/** Phase 3 NET_V2: các lớp ẩn mặc định của mạng lớn hơn (input 33/40 → 48 → 24 → 4 output). */
export const DEFAULT_NET_V2_HIDDEN = [48, 24];

export const DEFAULT_EPISODES = 5;
export const LEGACY_EPISODES = 3;

/* ───────────── Phase 1: PATCH_V2 ───────────── */

export const HARD_OPPONENTS_PER_MATCH = 2;
export const HOF_SIZE = 5;
export const COMBAT_SCENARIO_POOL = 24;

export const PASSIVE_WINDOW = 300;
export const PASSIVE_CLOSE_MIN = 40;
export const PASSIVE_MAX_NEW_CELLS = 3;
export const PASSIVE_AIM_ERR = 0.5;
export const PASSIVE_GRACE_TICKS = 60;
export const PASSIVE_PENALTY = 1.5;

export const COMBAT_ALIVE_COST = 0.35;
export const LEGACY_COMBAT_ALIVE_COST = 0.1;
export const KILL_DIST_FACTOR_MIN = 0.75;
export const LEGACY_KILL_DIST_FACTOR_MIN = 0.2;
export const KILL_DIST_FACTOR_MAX = 1.2;

export const SHAPING_AIMED_PER_TICK = 0.05;
export const SHAPING_AIMED_CAP = 40;
export const SHAPING_CHASE_MAX_PER_SAMPLE = 6;
export const SHAPING_CHASE_RATE = 0.05;
export const SHAPING_CHASE_CAP = 50;
export const SHAPING_DODGE_BONUS = 8;
export const SHAPING_DODGE_CAP = 48;
export const SHAPING_SHOT_BONUS = 1.5;
export const SHAPING_SHOT_CAP = 30;

/* ───────────── Phase 2: HYBRID_ASSIST ───────────── */

/** Số input quan sát khi bật lớp quan sát kỹ năng (33 gốc + 7 đặc trưng kỹ năng). */
export const HYBRID_OBSERVE_INPUTS = 40;
/** Ngưỡng danger của dodgeAdvice để lớp override áp lệnh né thay cho mạng. */
export const HYBRID_DODGE_DANGER_MIN = 0.15;
/** Ngưỡng fireSafety tối thiểu để được phép khai hỏa (dưới ngưỡng → chặn bắn). */
export const HYBRID_FIRE_SAFETY_MIN = 0.35;
/** Ngưỡng tự tin tối thiểu của leadAim để override cho phép bắn đón. */
export const HYBRID_LEAD_CONFIDENCE_MIN = 0.6;
/** Sai lệch góc tối đa (radian) giữa nòng và điểm đón để override cho phép bắn. */
export const HYBRID_LEAD_ERROR_MAX = 0.09;

/** Số episode mỗi thế hệ (PATCH_V2: 5; legacy: 3) — override hợp lệ 1..20. */
export function resolveEpisodes(episodes: unknown, patchV2: boolean): number {
  if (episodes !== undefined && episodes !== null) {
    const n = Math.floor(Number(episodes));
    if (Number.isFinite(n) && n >= 1) return Math.min(20, n);
  }
  return patchV2 ? DEFAULT_EPISODES : LEGACY_EPISODES;
}

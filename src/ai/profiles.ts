import type { AvatarId, TankColorId } from '../shared/gameTypes.ts';
import type { BrainData } from './brain.js';
import { NeuralNet, STORAGE_KEY, LEGACY_STORAGE_KEY } from './brain.js';

export type TrainMode = 'combat' | 'strict';

export interface TrainHistoryEntry {
  generation: number;
  best: number;
  avg: number;
  mode: TrainMode;
  legacyMode?: string;
  level?: number;
  killRate?: number;
  winRate?: number;
  traitCrossInTop8?: number;
  traitCrossTotal?: number;
  // Legacy fields retained only for backwards compatibility with saved JSON
  goalRate?: number;
  dodgeRatio?: number;
}

export type BotPersonality = 'caution' | 'balanced' | 'aggression';

export interface AIAbilityProfile {
  /** Thông minh (0–100) */
  intelligence: number;
  /** Chính xác (0–100) */
  accuracy: number;
  /** Sinh tồn (0–100) */
  survival: number;
  /** Mạng hạ gục (0–100) */
  kills: number;
  /** Né tránh (0–100) */
  evasion: number;
  /** Lười (0–100, càng cao càng lười) */
  lazy: number;
}

export type AbilityKey = keyof AIAbilityProfile;

export const ABILITY_META: Array<{
  key: AbilityKey;
  label: string;
  shortLabel: string;
  color: string;
}> = [
  { key: 'intelligence', label: 'Thông minh', shortLabel: 'TM', color: '#2563EB' },
  { key: 'accuracy', label: 'Chính xác', shortLabel: 'CX', color: '#D93829' },
  { key: 'survival', label: 'Sinh tồn', shortLabel: 'ST', color: '#059669' },
  { key: 'kills', label: 'Mạng hạ gục', shortLabel: 'HG', color: '#D97706' },
  { key: 'evasion', label: 'Né tránh', shortLabel: 'NT', color: '#7C3AED' },
  { key: 'lazy', label: 'Lười', shortLabel: 'LU', color: '#64748B' },
];

export function emptyAbilities(): AIAbilityProfile {
  return { intelligence: 0, accuracy: 0, survival: 0, kills: 0, evasion: 0, lazy: 0 };
}

export function clampAbilityScore(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function sanitizeAbilities(raw: unknown): AIAbilityProfile {
  if (!raw || typeof raw !== 'object') return emptyAbilities();
  const obj = raw as Partial<Record<AbilityKey, unknown>>;
  return {
    intelligence: clampAbilityScore(obj.intelligence),
    accuracy: clampAbilityScore(obj.accuracy),
    survival: clampAbilityScore(obj.survival),
    kills: clampAbilityScore(obj.kills),
    evasion: clampAbilityScore(obj.evasion),
    lazy: clampAbilityScore(obj.lazy),
  };
}

export function averageAbilityScore(abilities: AIAbilityProfile): number {
  const values = ABILITY_META.map((m) => abilities[m.key]);
  // Hồ sơ trống/chưa có dữ liệu thì không cộng oan điểm 100 - lazy
  if (values.every((v) => v === 0)) return 0;
  const sum =
    abilities.intelligence +
    abilities.accuracy +
    abilities.survival +
    abilities.kills +
    abilities.evasion +
    (100 - abilities.lazy);
  return clampAbilityScore(sum / ABILITY_META.length);
}

export interface TraitChampions {
  aggression?: BrainData | null;
  caution?: BrainData | null;
}

export interface AIProfile {
  id: string;
  name: string;
  avatarId: AvatarId;
  color: TankColorId;
  /** Giữ tương thích ngược cho hồ sơ cũ */
  aggression: number;
  /** Giữ tương thích ngược cho hồ sơ cũ */
  evilMode?: boolean;
  generation: number;
  bestFitness: number;
  level: number;
  /** Chế độ đang train gần nhất: 'combat' (thường) hoặc 'strict' (Cơ bản khắt khe). */
  trainMode?: TrainMode;
  /** Tiến độ map ở Cơ bản khắt khe (0-based), lưu khi resume strict. */
  strictMapIndex?: number;
  brain: BrainData | null;
  abilities?: AIAbilityProfile;
  traitChampions?: TraitChampions;
  history: TrainHistoryEntry[];
  createdAt: number;
  updatedAt: number;
}

export const PROFILES_STORAGE_KEY = 'mr_thank_ai_profiles_v1';

export const AGGRESSION_GRADIENT =
  'linear-gradient(90deg, #01f601 0%, #8be800 28%, #f59e0b 56%, #dc2626 80%, #8b0000 100%)';

const COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [0, [1, 246, 1]],      // #01f601
  [0.28, [139, 232, 0]], // #8be800
  [0.56, [245, 158, 11]],// #f59e0b
  [0.8, [220, 38, 38]],  // #dc2626
  [1, [139, 0, 0]],      // #8b0000
];

export function aggressionToColor(aggression: number): string {
  const t = Math.max(0, Math.min(1, aggression));
  for (let i = 1; i < COLOR_STOPS.length; i += 1) {
    const [t1, c1] = COLOR_STOPS[i];
    if (t <= t1) {
      const [t0, c0] = COLOR_STOPS[i - 1];
      const u = (t - t0) / (t1 - t0 || 1);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * u);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * u);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * u);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return '#8b0000';
}

export function aggressionLabel(aggression: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, aggression)) * 100);
  if (pct < 30) return `Nhút nhát (${pct}%)`;
  if (pct < 70) return `Cân bằng (${pct}%)`;
  return `Bạo lực (${pct}%)`;
}

function makeId(): string {
  return `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeProfile(raw: Partial<AIProfile>): AIProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  let brain: BrainData | null = null;
  if (raw.brain) {
    try {
      const net = NeuralNet.fromJSON(raw.brain);
      brain = {
        ...raw.brain,
        ...net.toJSON(),
      };
    } catch {
      brain = null;
    }
  }
  const sanitizeTraitBrain = (b: BrainData | null | undefined): BrainData | null => {
    if (!b) return null;
    try {
      const net = NeuralNet.fromJSON(b);
      return { ...b, ...net.toJSON() };
    } catch {
      return null;
    }
  };
  const traitChampions: TraitChampions | undefined = raw.traitChampions
    ? {
        aggression: sanitizeTraitBrain(raw.traitChampions.aggression),
        caution: sanitizeTraitBrain(raw.traitChampions.caution),
      }
    : undefined;
  const now = Date.now();
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : makeId(),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 32) : 'AI Tank',
    avatarId: raw.avatarId ?? 'cyber',
    color: raw.color ?? 'cobalt',
    aggression: Number.isFinite(raw.aggression) ? Math.max(0, Math.min(1, raw.aggression as number)) : 0.5,
    evilMode: Boolean(raw.evilMode),
    generation: Number.isFinite(raw.generation) ? Math.max(0, Math.floor(raw.generation as number)) : 0,
    bestFitness: Number.isFinite(raw.bestFitness) ? (raw.bestFitness as number) : 0,
    level: Number.isFinite(raw.level) ? Math.max(0, Math.floor(raw.level as number)) : 0,
    trainMode: raw.trainMode === 'strict' ? 'strict' : 'combat',
    strictMapIndex: Number.isFinite(raw.strictMapIndex)
      ? Math.max(0, Math.floor(raw.strictMapIndex as number))
      : 0,
    brain,
    abilities: sanitizeAbilities(raw.abilities),
    traitChampions,
    history: Array.isArray(raw.history)
      ? raw.history.slice(-200).map((h) => {
          const entry = h as Partial<TrainHistoryEntry> & { mode?: string };
          if (entry && entry.mode && entry.mode !== 'combat') {
            return {
              generation: Number(entry.generation) || 0,
              best: Number(entry.best) || 0,
              avg: Number(entry.avg) || 0,
              mode: 'combat' as const,
              legacyMode: entry.mode,
              level: entry.level,
              killRate: entry.killRate,
              goalRate: entry.goalRate,
              dodgeRatio: entry.dodgeRatio,
            };
          }
          return {
            generation: Number(entry?.generation) || 0,
            best: Number(entry?.best) || 0,
            avg: Number(entry?.avg) || 0,
            mode: 'combat' as const,
            level: entry?.level,
            killRate: entry?.killRate,
            winRate: entry?.winRate,
            traitCrossInTop8: entry?.traitCrossInTop8,
            traitCrossTotal: entry?.traitCrossTotal,
          };
        })
      : [],
    createdAt: Number.isFinite(raw.createdAt) ? (raw.createdAt as number) : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? (raw.updatedAt as number) : now,
  };
}

/**
 * Trạng thái bắt đầu train theo chế độ người dùng chọn:
 *  - Chọn 'strict' (Cơ bản khắt khe): nếu hồ sơ chưa ở chế độ strict → đưa bộ não hiện tại về level 0,
 *    map 0 để train Cơ bản khắt khe (giữ nguyên trọng số); nếu đang ở strict → resume đúng level/map đã lưu.
 *  - Chọn 'combat' (thường): giữ nguyên level đã lưu, tắt strict.
 */
export function resolveTrainingStart(
  profile: Pick<AIProfile, 'level' | 'trainMode' | 'strictMapIndex'>,
  mode: TrainMode
): { strictBasics: boolean; level: number; strictMapIndex: number; trainMode: TrainMode } {
  const savedLevel = Math.max(0, Math.min(2, Math.floor(Number(profile.level) || 0)));
  if (mode !== 'strict') {
    return { strictBasics: false, level: savedLevel, strictMapIndex: 0, trainMode: 'combat' };
  }
  const resumeStrict = profile.trainMode === 'strict';
  if (!resumeStrict) {
    return { strictBasics: true, level: 0, strictMapIndex: 0, trainMode: 'strict' };
  }
  return {
    strictBasics: true,
    level: savedLevel,
    strictMapIndex: Math.max(0, Math.floor(Number(profile.strictMapIndex) || 0)),
    trainMode: 'strict',
  };
}

export function loadProfiles(): AIProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((p) => normalizeProfile(p)).filter((p): p is AIProfile => p !== null);
      }
    }
    // Import single saved brain once if it exists (v3 ưu tiên, fallback khóa legacy v2)
    const legacy = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const meta = JSON.parse(legacy) as BrainData;
      const net = NeuralNet.fromJSON(meta);
      const migrated: AIProfile = {
        id: makeId(),
        name: 'AI Legacy',
        avatarId: 'cyber',
        color: 'cobalt',
        aggression: 0.55,
        generation: meta.generation ?? 0,
        bestFitness: meta.fitness ?? 0,
        level: meta.level ?? 0,
        brain: { ...meta, ...net.toJSON() },
        history: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      saveProfiles([migrated]);
      return [migrated];
    }
  } catch (err) {
    console.warn('Không đọc được danh sách hồ sơ AI:', err);
  }
  return [];
}

export function saveProfiles(profiles: AIProfile[]): void {
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch (err) {
    console.warn('Không lưu được danh sách hồ sơ AI:', err);
  }
}

export function getProfileById(id: string): AIProfile | null {
  return loadProfiles().find((p) => p.id === id) ?? null;
}

export function createProfile(input: {
  name: string;
  avatarId: AvatarId;
  color: TankColorId;
  aggression: number;
  evilMode?: boolean;
  brain?: BrainData | null;
}): AIProfile {
  const now = Date.now();
  const profile: AIProfile = {
    id: makeId(),
    name: input.name.trim().slice(0, 32) || 'AI Tank',
    avatarId: input.avatarId,
    color: input.color,
    aggression: Math.max(0, Math.min(1, input.aggression)),
    evilMode: Boolean(input.evilMode),
    generation: input.brain?.generation ?? 0,
    bestFitness: input.brain?.fitness ?? 0,
    level: input.brain?.level ?? 0,
    trainMode: 'combat',
    strictMapIndex: 0,
    brain: input.brain ?? null,
    abilities: emptyAbilities(),
    history: [],
    createdAt: now,
    updatedAt: now,
  };
  const all = loadProfiles();
  all.unshift(profile);
  saveProfiles(all);
  return profile;
}

export function updateProfile(id: string, patch: Partial<AIProfile>): AIProfile | null {
  const all = loadProfiles();
  const idx = all.findIndex((p) => p.id === id);
  if (idx < 0) return null;
  const updated: AIProfile = {
    ...all[idx],
    ...patch,
    id: all[idx].id,
    updatedAt: Date.now(),
  };
  all[idx] = updated;
  saveProfiles(all);
  return updated;
}

export function deleteProfile(id: string): AIProfile[] {
  const next = loadProfiles().filter((p) => p.id !== id);
  saveProfiles(next);
  return next;
}

export function exportProfileJSON(profile: AIProfile): string {
  return JSON.stringify(
    {
      format: 'mr-thank-ai-profile-v1',
      name: profile.name,
      avatarId: profile.avatarId,
      color: profile.color,
      aggression: profile.aggression,
      evilMode: Boolean(profile.evilMode),
      generation: profile.generation,
      bestFitness: profile.bestFitness,
      level: profile.level,
      trainMode: profile.trainMode ?? 'combat',
      strictMapIndex: profile.strictMapIndex ?? 0,
      brain: profile.brain,
      abilities: sanitizeAbilities(profile.abilities),
      traitChampions: profile.traitChampions,
      history: profile.history.slice(-200),
      sizes: profile.brain?.sizes,
      weights: profile.brain?.weights,
    },
    null,
    0
  );
}

/** Accepts either full AIProfile JSON or raw BrainData JSON ({ sizes, weights }). */
export function importProfileJSON(rawJson: string): AIProfile {
  const obj = JSON.parse(rawJson) as Record<string, unknown>;
  if (!obj || typeof obj !== 'object') {
    throw new Error('File JSON không hợp lệ');
  }
  const rawBrain = (obj.brain ?? (obj.sizes && obj.weights ? obj : null)) as BrainData | null;
  let validatedBrain: BrainData | null = null;
  if (rawBrain) {
    const net = NeuralNet.fromJSON(rawBrain);
    validatedBrain = {
      generation: typeof rawBrain.generation === 'number' ? rawBrain.generation : (typeof obj.generation === 'number' ? obj.generation : 0),
      fitness: typeof rawBrain.fitness === 'number' ? rawBrain.fitness : (typeof obj.bestFitness === 'number' ? obj.bestFitness : 0),
      level: typeof rawBrain.level === 'number' ? rawBrain.level : (typeof obj.level === 'number' ? obj.level : 0),
      ...net.toJSON(),
    };
  } else {
    throw new Error('Không tìm thấy trọng số bộ não trong JSON');
  }

  const profile = createProfile({
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : `AI Nhập ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
    avatarId: (typeof obj.avatarId === 'string' ? obj.avatarId : 'cyber') as AvatarId,
    color: (typeof obj.color === 'string' ? obj.color : 'emerald') as TankColorId,
    aggression: typeof obj.aggression === 'number' ? obj.aggression : 0.5,
    evilMode: Boolean(obj.evilMode),
    brain: validatedBrain,
  });

  const rawTraits = obj.traitChampions as TraitChampions | undefined;
  let validTraits: TraitChampions | undefined;
  if (rawTraits && typeof rawTraits === 'object') {
    const parseTrait = (b: BrainData | null | undefined): BrainData | null => {
      if (!b) return null;
      try {
        const net = NeuralNet.fromJSON(b);
        return { ...b, ...net.toJSON() };
      } catch {
        return null;
      }
    };
    validTraits = {
      aggression: parseTrait(rawTraits.aggression),
      caution: parseTrait(rawTraits.caution),
    };
  }

  const hasAbilities = obj.abilities && typeof obj.abilities === 'object';
  if (Array.isArray(obj.history) || validTraits || hasAbilities) {
    updateProfile(profile.id, {
      history: Array.isArray(obj.history) ? (obj.history as TrainHistoryEntry[]).slice(-200) : [],
      traitChampions: validTraits,
      abilities: hasAbilities ? sanitizeAbilities(obj.abilities) : emptyAbilities(),
      generation: validatedBrain.generation ?? 0,
      bestFitness: validatedBrain.fitness ?? 0,
      level: validatedBrain.level ?? 0,
      trainMode: obj.trainMode === 'strict' ? 'strict' : 'combat',
      strictMapIndex: Number.isFinite(obj.strictMapIndex)
        ? Math.max(0, Math.floor(obj.strictMapIndex as number))
        : 0,
    });
    return getProfileById(profile.id) ?? profile;
  }
  return profile;
}

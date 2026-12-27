import { useEffect, useMemo, useState } from 'react';
import { Bot, Play, Plus, Skull, Trash2, User, X } from 'lucide-react';
import { TANK_COLOR_ORDER, TANK_PALETTES, type TankColorId } from '../shared/gameTypes.ts';
import { loadProfiles, type AIProfile, type BotPersonality } from '../ai/profiles.ts';
import { AbilityProfile } from './AbilityProfile.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';

export interface BotMatchSlot {
  id: string;
  profileId: string | 'default';
  color: TankColorId;
  personality: BotPersonality;
  evilMode: boolean;
}

export interface BotMatchConfig {
  includeHuman: boolean;
  slots: BotMatchSlot[];
  targetScore: number;
}

interface SoloBotModalProps {
  targetScore: number;
  onTargetScoreChange: (score: number) => void;
  onStart: (config: BotMatchConfig) => void;
  onClose: () => void;
}

const TARGET_SCORES = [3, 5, 7, 10];

const PERSONALITY_OPTIONS: Array<{ id: BotPersonality; label: string; activeClass: string }> = [
  { id: 'caution', label: 'Thận trọng', activeClass: 'bg-[#059669] text-white' },
  { id: 'balanced', label: 'Cân bằng', activeClass: 'bg-[#1C2026] text-white' },
  { id: 'aggression', label: 'Hung hãn', activeClass: 'bg-[#DC2626] text-white' },
];

function makeInitialSlots(profiles: AIProfile[], _includeHuman: boolean): BotMatchSlot[] {
  const count = 2;
  const fallbackColors: TankColorId[] = ['cobalt', 'emerald', 'amber', 'violet'];
  return Array.from({ length: count }, (_, i) => {
    const p = profiles[i % Math.max(1, profiles.length)];
    return {
      id: `slot_${Date.now()}_${i}`,
      profileId: p ? p.id : 'default',
      color: p ? p.color : fallbackColors[i % fallbackColors.length],
      personality: 'balanced',
      evilMode: false,
    };
  });
}

export function SoloBotModal({
  targetScore,
  onTargetScoreChange,
  onStart,
  onClose,
}: SoloBotModalProps) {
  const profiles = useMemo(() => loadProfiles(), []);
  const [includeHuman, setIncludeHuman] = useState(true);
  const [slots, setSlots] = useState<BotMatchSlot[]>(() => makeInitialSlots(profiles, true));

  const maxSlots = includeHuman ? 3 : 4;
  const minSlots = includeHuman ? 1 : 2;

  useEffect(() => {
    setSlots((prev) => {
      let next = prev.slice(0, maxSlots);
      while (next.length < minSlots) {
        const idx = next.length;
        const p = profiles[idx % Math.max(1, profiles.length)];
        next = [
          ...next,
          {
            id: `slot_${Date.now()}_${idx}`,
            profileId: p ? p.id : 'default',
            color: TANK_COLOR_ORDER[(idx + 1) % TANK_COLOR_ORDER.length],
            personality: 'balanced',
            evilMode: false,
          },
        ];
      }
      return next;
    });
  }, [includeHuman, maxSlots, minSlots, profiles]);

  const updateSlotProfile = (slotId: string, profileId: string) => {
    const p = profiles.find((x) => x.id === profileId);
    setSlots((prev) =>
      prev.map((s) =>
        s.id === slotId
          ? { ...s, profileId, color: p ? p.color : s.color, personality: 'balanced' }
          : s
      )
    );
  };

  const updateSlotPersonality = (slotId: string, personality: BotPersonality) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, personality } : s)));
  };

  const toggleSlotEvil = (slotId: string) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, evilMode: !s.evilMode } : s)));
  };

  const addSlot = () => {
    if (slots.length >= maxSlots) return;
    const idx = slots.length;
    const p = profiles[idx % Math.max(1, profiles.length)];
    setSlots((prev) => [
      ...prev,
      {
        id: `slot_${Date.now()}_${idx}`,
        profileId: p ? p.id : 'default',
        color: p ? p.color : TANK_COLOR_ORDER[(idx + 1) % TANK_COLOR_ORDER.length],
        personality: 'balanced',
        evilMode: false,
      },
    ]);
  };

  const removeSlot = (slotId: string) => {
    if (slots.length <= minSlots) return;
    setSlots((prev) => prev.filter((s) => s.id !== slotId));
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#1C2026]/55 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl bg-[#FAF8F4] p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 shrink-0 text-[#2563EB]" />
            <h2 className="font-display text-xl font-bold text-[#1C2026]">Chơi với Bot</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#4B5563] hover:bg-[#EAE5DA]"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto">
          {/* Human / AI vs AI switch */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#EAE5DA]/85 p-1">
            <button
              type="button"
              onClick={() => setIncludeHuman(true)}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg font-display text-sm font-bold transition-all ${
                includeHuman ? 'bg-[#1C2026] text-white shadow-sm' : 'text-[#4B5563]'
              }`}
            >
              <User className="h-4 w-4" />
              <span>Người vs AI</span>
            </button>
            <button
              type="button"
              onClick={() => setIncludeHuman(false)}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg font-display text-sm font-bold transition-all ${
                !includeHuman ? 'bg-[#1C2026] text-white shadow-sm' : 'text-[#4B5563]'
              }`}
            >
              <Bot className="h-4 w-4" />
              <span>AI vs AI</span>
            </button>
          </div>

          {/* Fighter slots */}
          <div className="space-y-2.5">
            {includeHuman && (
              <div className="flex items-center gap-3 rounded-xl border border-[#D93829]/30 bg-white px-3 py-2">
                <span
                  className="h-4 w-4 shrink-0 rounded-full"
                  style={{ backgroundColor: TANK_PALETTES.crimson.body }}
                />
                <span className="font-display text-sm font-bold text-[#1C2026]">Người chơi</span>
              </div>
            )}

            {slots.map((slot, idx) => {
              const selected = profiles.find((p) => p.id === slot.profileId);
              const hasCaution = Boolean(selected?.traitChampions?.caution);
              const hasAggression = Boolean(selected?.traitChampions?.aggression);
              return (
                <div
                  key={slot.id}
                  className={`space-y-2 rounded-xl border bg-white px-3 py-2.5 transition-all ${
                    slot.evilMode ? 'border-[#DC2626] animate-evil-pulse' : 'border-[#1C2026]/10'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {selected ? (
                      <PlayerAvatar avatarId={selected.avatarId} size={32} className="shrink-0" />
                    ) : (
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
                        style={{ backgroundColor: TANK_PALETTES[slot.color].body }}
                      >
                        <Bot className="h-4 w-4" />
                      </div>
                    )}

                    <select
                      value={slot.profileId}
                      onChange={(e) => updateSlotProfile(slot.id, e.target.value)}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-[#1C2026]/15 bg-[#FAF8F4] px-2.5 text-sm font-bold text-[#1C2026] outline-none"
                    >
                      <option value="default">Bot mặc định #{idx + 1}</option>
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Gen {p.generation})
                        </option>
                      ))}
                    </select>

                    {slots.length > minSlots && (
                      <button
                        type="button"
                        onClick={() => removeSlot(slot.id)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FEE2E2] hover:text-[#D93829]"
                        aria-label="Xóa"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {/* Trait personality selector (loads traitChampions brains) + play-time Skull boost */}
                  {selected && (
                    <div className="flex items-center gap-1.5">
                      <div className="grid flex-1 grid-cols-3 gap-1 rounded-lg bg-[#EAE5DA]/80 p-1">
                        {PERSONALITY_OPTIONS.map((opt) => {
                          const available =
                            opt.id === 'balanced'
                              ? Boolean(selected.brain)
                              : opt.id === 'caution'
                                ? hasCaution
                                : hasAggression;
                          const active = slot.personality === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!available}
                              onClick={() => updateSlotPersonality(slot.id, opt.id)}
                              className={`h-7 rounded-md text-xs font-bold transition-all ${
                                active
                                  ? `${opt.activeClass} shadow-sm`
                                  : available
                                    ? 'text-[#4B5563] hover:text-[#1C2026]'
                                    : 'cursor-not-allowed text-[#9CA3AF]/70'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleSlotEvil(slot.id)}
                        aria-label="Tăng phản xạ"
                        aria-pressed={slot.evilMode}
                        title="Đầu lâu"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-all ${
                          slot.evilMode
                            ? 'border-[#DC2626] bg-[#070709] text-[#EF4444]'
                            : 'border-[#C8CBC5] bg-[#FAF8F4] text-[#1C2026] hover:bg-[#1C2026] hover:text-white'
                        }`}
                      >
                        <Skull className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {selected && (
                    <div className="border-t border-[#1C2026]/6 pt-1.5">
                      <AbilityProfile abilities={selected.abilities} compact />
                    </div>
                  )}
                </div>
              );
            })}

            {slots.length < maxSlots && (
              <button
                type="button"
                onClick={addSlot}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#1C2026]/25 text-xs font-bold text-[#4B5563] hover:bg-white hover:text-[#1C2026]"
              >
                <Plus className="h-4 w-4" />
                <span>Thêm AI</span>
              </button>
            )}
          </div>

          {/* Target Score */}
          <div className="space-y-2 border-t border-[#1C2026]/8 pt-3">
            <span className="block text-sm font-semibold text-[#1C2026]">Điểm thắng</span>
            <div className="grid grid-cols-4 gap-2 rounded-xl bg-[#EAE5DA]/80 p-1">
              {TARGET_SCORES.map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => onTargetScoreChange(score)}
                  className={`h-10 rounded-lg font-mono-tabular text-sm font-bold transition-all ${
                    targetScore === score
                      ? 'bg-[#1C2026] text-white shadow-sm'
                      : 'text-[#4B5563] hover:text-[#1C2026]'
                  }`}
                >
                  {score}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 shrink-0">
          <button
            type="button"
            onClick={() => onStart({ includeHuman, slots, targetScore })}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#D93829] px-6 font-display text-base font-bold text-white hover:bg-[#B91C1C]"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Bắt đầu</span>
          </button>
        </div>
      </div>
    </div>
  );
}

import { RotateCcw, Trophy } from 'lucide-react';
import type { GameWorldState } from '../shared/gameTypes.ts';
import { TANK_PALETTES } from '../shared/gameTypes.ts';
import { TankSkinBadge } from './TankSkinBadge.tsx';

interface VictoryTributeModalProps {
  world: GameWorldState;
  isLocalMulti: boolean;
  localTankId?: string | null;
  showTouchControls?: boolean;
  canRematch: boolean;
  rematchLabel: string;
  waitingText?: string;
  backLabel: string;
  onRematch: () => void;
  onBack: () => void;
}

export function VictoryTributeModal({
  world,
  canRematch,
  rematchLabel,
  waitingText,
  backLabel,
  onRematch,
  onBack,
}: VictoryTributeModalProps) {
  const ranked = [...world.tanks].sort((a, b) => b.score - a.score);
  const winnerName = world.matchWinnerName ?? ranked[0]?.name ?? 'Kết thúc';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C2026]/60 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-2xl bg-[#FAF8F4] p-5 shadow-2xl sm:p-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#D97706]">
            <Trophy className="h-6 w-6" />
          </div>
          <h2 className="mt-3 font-display text-2xl font-bold text-[#1C2026]">
            {winnerName} thắng!
          </h2>
        </div>

        <div className="mt-4 space-y-2">
          {ranked.map((t, idx) => (
            <div
              key={t.id}
              className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 ${
                idx === 0 ? 'border-[#D97706]/50 bg-[#FEF3C7]/60' : 'border-[#1C2026]/10 bg-white'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="font-mono-tabular w-5 text-xs font-bold text-[#6B7280]">
                  #{idx + 1}
                </span>
                <TankSkinBadge skinId={t.skinId ?? 'classic'} color={t.color} size={28} />
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: TANK_PALETTES[t.color].body }}
                />
                <span className="truncate text-sm font-bold text-[#1C2026]">{t.name}</span>
              </div>
              <span className="font-mono-tabular text-sm font-bold text-[#1C2026]">{t.score}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          {canRematch ? (
            <button
              type="button"
              onClick={onRematch}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#D93829] py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#B91C1C]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>{rematchLabel}</span>
            </button>
          ) : (
            <p className="flex-1 py-2 text-center text-xs font-semibold text-[#6B7280]">
              {waitingText ?? 'Đang chờ...'}
            </p>
          )}
          <button
            type="button"
            onClick={onBack}
            className="flex-1 rounded-xl border border-[#1C2026]/15 bg-white py-2.5 text-sm font-semibold text-[#1C2026] transition-colors hover:bg-[#EAE5DA]"
          >
            {backLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

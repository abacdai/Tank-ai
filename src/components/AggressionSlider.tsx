import { Skull } from 'lucide-react';

interface AggressionSliderProps {
  value: number;
  onChange: (value: number) => void;
  evilMode?: boolean;
  onEvilModeChange?: (evil: boolean) => void;
  compact?: boolean;
}

const VARIANT_STOPS: Array<{ t: number; rgb: [number, number, number] }> = [
  { t: 0, rgb: [78, 148, 62] },
  { t: 0.33, rgb: [11, 159, 135] },
  { t: 0.66, rgb: [2, 132, 199] },
  { t: 1, rgb: [124, 58, 237] },
];

const VARIANT_GRADIENT =
  'linear-gradient(90deg, #5C9844 0%, #10A882 32%, #0284C7 66%, #7C3AED 100%)';

const NOTCH_POSITIONS = [0, 1 / 3, 2 / 3, 1];

const SPARKLES = [
  { left: 10, top: 28, size: 3, delay: 0, duration: 2.6 },
  { left: 18, top: 68, size: 3, delay: 0.7, duration: 3.1 },
  { left: 26, top: 42, size: 4, delay: 1.4, duration: 2.8 },
  { left: 37, top: 72, size: 2.5, delay: 0.3, duration: 2.5 },
  { left: 45, top: 26, size: 3, delay: 1.9, duration: 3.2 },
  { left: 54, top: 60, size: 3, delay: 1.1, duration: 2.7 },
  { left: 63, top: 32, size: 3.5, delay: 2.2, duration: 3.0 },
  { left: 72, top: 68, size: 2.5, delay: 0.5, duration: 2.4 },
  { left: 81, top: 38, size: 3, delay: 1.6, duration: 2.9 },
  { left: 90, top: 62, size: 3.5, delay: 0.9, duration: 2.6 },
];

const EVIL_EMBERS = [
  { left: 8, top: 72, size: 3, delay: 0, duration: 1.8 },
  { left: 19, top: 66, size: 2.5, delay: 0.4, duration: 1.5 },
  { left: 30, top: 76, size: 3.5, delay: 0.9, duration: 2.0 },
  { left: 42, top: 62, size: 2.5, delay: 0.2, duration: 1.6 },
  { left: 54, top: 74, size: 3, delay: 1.2, duration: 1.9 },
  { left: 66, top: 64, size: 3.5, delay: 0.6, duration: 1.7 },
  { left: 78, top: 76, size: 2.5, delay: 1.4, duration: 2.1 },
  { left: 89, top: 66, size: 3, delay: 0.3, duration: 1.5 },
];

function variantColorAt(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < VARIANT_STOPS.length - 1; i += 1) {
    const a = VARIANT_STOPS[i];
    const b = VARIANT_STOPS[i + 1];
    if (clamped >= a.t && clamped <= b.t) {
      const f = (clamped - a.t) / (b.t - a.t);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f);
      return `rgb(${r}, ${g}, ${bl})`;
    }
  }
  const last = VARIANT_STOPS[VARIANT_STOPS.length - 1].rgb;
  return `rgb(${last[0]}, ${last[1]}, ${last[2]})`;
}

export function AggressionSlider({
  value,
  onChange,
  evilMode = false,
  onEvilModeChange,
  compact = false,
}: AggressionSliderProps) {
  const clamped = Math.max(0, Math.min(1, value));
  const thumbSize = compact ? 22 : 28;
  const trackH = compact ? 30 : 36;
  const notchSize = compact ? 4.5 : 5.5;
  const accentColor = evilMode ? '#EF4444' : variantColorAt(clamped);
  const thumbLeft = `calc(${clamped * 100}% - ${clamped * thumbSize}px)`;
  const glowStrength = clamped > 0.7 ? 14 : 8;

  return (
    <div
      key={evilMode ? 'evil-state' : 'normal-state'}
      className={`${compact ? 'flex items-center gap-2' : 'space-y-1.5'} ${evilMode ? 'animate-evil-pop' : ''}`}
    >
      {!compact && (
        <div className="flex items-center justify-between text-xs font-bold">
          <span className={evilMode ? 'text-[#991B1B]/60' : 'text-[#065F46]'}>Nhút nhát</span>
          <span
            className={`font-mono-tabular ${evilMode ? 'text-[#B91C1C]' : 'text-[#1C2026]'}`}
          >
            {evilMode ? 'ĐỘC ĐOÁN' : `${Math.round(clamped * 100)}%`}
          </span>
          <span className={evilMode ? 'text-[#DC2626]' : 'text-[#8B0000]'}>Bạo lực</span>
        </div>
      )}

      {compact && (
        <span
          className={`text-[11px] font-bold whitespace-nowrap ${
            evilMode ? 'text-[#B91C1C]' : 'text-[#065F46]'
          }`}
        >
          {evilMode ? 'Độc đoán' : 'Nhút nhát'}
        </span>
      )}

      <div className="flex items-center gap-2">
        {/* Codex Variant pill slider track */}
        <div
          className={`relative flex shrink-0 items-center overflow-hidden p-[3px] transition-all duration-300 ${
            compact ? 'w-32 sm:w-44 rounded-[9px]' : 'flex-1 rounded-[11px]'
          } ${
            evilMode
              ? 'border border-[#DC2626] animate-evil-pulse'
              : 'border border-[#C8CBC5] bg-[#E3E6E2] shadow-[inset_0_1px_2px_rgba(28,32,38,0.12)]'
          }`}
          style={{
            height: `${trackH}px`,
            background: evilMode
              ? 'linear-gradient(90deg, #050507 0%, #1F060A 45%, #070406 100%)'
              : undefined,
            boxShadow:
              !evilMode && clamped > 0.08
                ? `0 0 ${glowStrength}px -3px ${accentColor}`
                : undefined,
          }}
        >
          <div className="relative h-full w-full">
            {/* Active gradient fill (normal mode) */}
            {!evilMode && (
              <div
                className="pointer-events-none absolute inset-0 overflow-hidden transition-[opacity] duration-150"
                style={{
                  clipPath: `inset(0 calc((1 - ${clamped}) * (100% - ${thumbSize}px)) 0 0 round ${compact ? 6 : 7}px)`,
                  opacity: clamped <= 0.005 ? 0 : 1,
                }}
              >
                <div
                  className="absolute inset-0"
                  style={{ background: VARIANT_GRADIENT }}
                />
                {/* Shimmer sweep */}
                <div
                  className="animate-variant-shimmer absolute inset-0 opacity-35"
                  style={{
                    backgroundImage:
                      'linear-gradient(110deg, transparent 20%, rgba(255,255,255,0.55) 48%, transparent 76%)',
                  }}
                />
                {/* Floating pixel sparkles */}
                {SPARKLES.map((p, idx) => (
                  <span
                    key={idx}
                    className="pointer-events-none absolute rounded-[1.5px] bg-white/90"
                    style={{
                      left: `${p.left}%`,
                      top: `${p.top}%`,
                      width: `${p.size}px`,
                      height: `${p.size}px`,
                      boxShadow: '0 0 4px rgba(255,255,255,0.85)',
                      animation: `variant-particle-float ${p.duration}s ease-in-out ${p.delay}s infinite`,
                    }}
                  />
                ))}
              </div>
            )}

            {/* Evil tyrant dark scan + embers */}
            {evilMode && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[7px]">
                <div
                  className="animate-evil-scan absolute inset-y-0 w-1/2 opacity-40"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(220,38,38,0.55) 50%, transparent 100%)',
                  }}
                />
                {EVIL_EMBERS.map((e, idx) => (
                  <span
                    key={idx}
                    className="pointer-events-none absolute rounded-[1px]"
                    style={{
                      left: `${e.left}%`,
                      top: `${e.top}%`,
                      width: `${e.size}px`,
                      height: `${e.size}px`,
                      backgroundColor: idx % 2 === 0 ? '#EF4444' : '#FCA5A5',
                      boxShadow: '0 0 6px #DC2626',
                      animation: `evil-ember-rise ${e.duration}s ease-out ${e.delay}s infinite`,
                    }}
                  />
                ))}
              </div>
            )}

            {/* 4 rounded-square notch dots along travel lane */}
            {NOTCH_POSITIONS.map((pos, idx) => {
              const covered = clamped > pos - 0.03;
              return (
                <span
                  key={idx}
                  className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[1.5px] transition-colors duration-150"
                  style={{
                    left: `calc(${pos} * (100% - ${thumbSize}px) + ${thumbSize / 2}px)`,
                    width: `${notchSize}px`,
                    height: `${notchSize}px`,
                    backgroundColor: evilMode
                      ? '#EF4444'
                      : covered
                        ? 'rgba(255, 255, 255, 0.96)'
                        : '#4B5563',
                    boxShadow: evilMode
                      ? '0 0 5px rgba(239,68,68,0.9)'
                      : covered
                        ? '0 0 3px rgba(255,255,255,0.65)'
                        : 'none',
                  }}
                />
              );
            })}

            {/* Chunky rounded-square thumb */}
            <div
              className="pointer-events-none absolute top-0 flex items-center justify-center border-2 transition-[border-color,background-color,box-shadow] duration-150"
              style={{
                left: thumbLeft,
                width: `${thumbSize}px`,
                height: `${thumbSize}px`,
                borderRadius: compact ? '6px' : '7px',
                backgroundColor: evilMode ? '#111115' : '#FFFFFF',
                borderColor: accentColor,
                boxShadow: evilMode
                  ? '0 0 10px rgba(239,68,68,0.8), inset 0 0 6px rgba(220,38,38,0.45)'
                  : '0 1px 3px rgba(0,0,0,0.2)',
              }}
            >
              {evilMode && (
                <Skull className="text-[#EF4444]" style={{ width: compact ? 12 : 14, height: compact ? 12 : 14 }} />
              )}
            </div>

            {/* Accessible native range input */}
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(clamped * 100)}
              onChange={(e) => onChange(Number(e.target.value) / 100)}
              aria-label="Tính cách AI"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
        </div>

        {/* Skull tyrant toggle button */}
        {onEvilModeChange && (
          <button
            type="button"
            onClick={() => onEvilModeChange(!evilMode)}
            aria-label="Chế độ độc đoán"
            aria-pressed={evilMode}
            title="Chế độ độc đoán"
            style={{ height: `${trackH}px`, width: `${trackH}px` }}
            className={`flex shrink-0 items-center justify-center rounded-[10px] border transition-all duration-200 ${
              evilMode
                ? 'border-[#DC2626] bg-[#070709] text-[#EF4444] animate-evil-pulse'
                : 'border-[#C8CBC5] bg-white text-[#1C2026] hover:border-[#1C2026] hover:bg-[#1C2026] hover:text-white'
            }`}
          >
            <Skull className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} />
          </button>
        )}
      </div>
    </div>
  );
}

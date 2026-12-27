import {
  ABILITY_META,
  averageAbilityScore,
  sanitizeAbilities,
  type AIAbilityProfile,
} from '../ai/profiles.ts';

interface AbilityProfileProps {
  abilities?: AIAbilityProfile | null;
  accentColor?: string;
  compact?: boolean;
  showRadar?: boolean;
}

const RADAR_SIZE = 156;
const CENTER = RADAR_SIZE / 2;
const MAX_R = 52;
const RINGS = [0.25, 0.5, 0.75, 1];

function vertex(index: number, total: number, ratio: number) {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / total;
  return {
    x: CENTER + Math.cos(angle) * MAX_R * ratio,
    y: CENTER + Math.sin(angle) * MAX_R * ratio,
  };
}

function polygonPoints(ratios: number[]): string {
  return ratios
    .map((r, i) => {
      const p = vertex(i, ratios.length, r);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
}

export function AbilityRadar({
  abilities,
  accentColor = '#2563EB',
}: {
  abilities: AIAbilityProfile;
  accentColor?: string;
}) {
  // Trục radar luôn biểu diễn "năng lực" hướng ra ngoài: Lười càng thấp thì điểm càng cao
  const values = ABILITY_META.map((m) =>
    (m.key === 'lazy' ? 100 - abilities[m.key] : abilities[m.key]) / 100
  );
  const count = ABILITY_META.length;

  return (
    <svg
      width={RADAR_SIZE}
      height={RADAR_SIZE}
      viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}
      className="shrink-0 overflow-visible"
      aria-label="Biểu đồ năng lực AI"
    >
      {RINGS.map((ring) => (
        <polygon
          key={ring}
          points={polygonPoints(Array(count).fill(ring))}
          fill="none"
          stroke="#1C2026"
          strokeOpacity={ring === 1 ? 0.2 : 0.1}
          strokeWidth={ring === 1 ? 1.25 : 1}
        />
      ))}

      {ABILITY_META.map((m, i) => {
        const edge = vertex(i, count, 1);
        const labelPos = vertex(i, count, 1.28);
        return (
          <g key={m.key}>
            <line
              x1={CENTER}
              y1={CENTER}
              x2={edge.x}
              y2={edge.y}
              stroke="#1C2026"
              strokeOpacity={0.12}
              strokeWidth={1}
            />
            <text
              x={labelPos.x}
              y={labelPos.y}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-[#4B5563] font-mono-tabular text-[10px] font-bold"
            >
              {m.shortLabel}
            </text>
          </g>
        );
      })}

      <polygon
        points={polygonPoints(values)}
        fill={accentColor}
        fillOpacity={0.22}
        stroke={accentColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />

      {ABILITY_META.map((m, i) => {
        const p = vertex(i, count, values[i]);
        return (
          <circle
            key={m.key}
            cx={p.x}
            cy={p.y}
            r={3}
            fill={m.color}
            stroke="#FFFFFF"
            strokeWidth={1.25}
          />
        );
      })}
    </svg>
  );
}

export function AbilityProfile({
  abilities: raw,
  accentColor = '#2563EB',
  compact = false,
  showRadar = true,
}: AbilityProfileProps) {
  const abilities = sanitizeAbilities(raw);
  const avg = averageAbilityScore(abilities);

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono-tabular text-[11px] font-bold text-[#4B5563]">
        {ABILITY_META.map((m) => (
          <span key={m.key} className="inline-flex items-center gap-1" title={m.label}>
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: m.color }}
            />
            <span>{m.shortLabel}</span>
            <span className="text-[#1C2026]">{abilities[m.key]}</span>
          </span>
        ))}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#1C2026]/10 bg-[#FAF8F4] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-display text-xs font-bold uppercase tracking-wide text-[#4B5563]">
          Hồ sơ năng lực
        </span>
        <span className="font-mono-tabular text-xs font-bold text-[#1C2026]">
          TB {avg}/100
        </span>
      </div>

      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-center">
        {showRadar && <AbilityRadar abilities={abilities} accentColor={accentColor} />}

        <div className="w-full min-w-0 flex-1 space-y-2">
          {ABILITY_META.map((m) => {
            const score = abilities[m.key];
            return (
              <div key={m.key} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className="text-[#4B5563]">{m.label}</span>
                  <span className="font-mono-tabular text-[#1C2026]">{score}/100</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#EAE5DA]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${score}%`, backgroundColor: m.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

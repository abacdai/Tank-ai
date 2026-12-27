import { useEffect, useRef, useState } from 'react';
import { BarChart3, ChevronRight, Download, Eye, EyeOff, RotateCcw, Upload, X } from 'lucide-react';
import {
  EPISODES,
  GROUP_SIZE,
  LEVEL_NAMES,
  Trainer,
  type PrincipleScores,
  type TrainerSavePayload,
} from '../ai/trainer.js';
import { NeuralNet } from '../ai/brain.js';
import {
  emptyAbilities,
  exportProfileJSON,
  getProfileById,
  resolveTrainingStart,
  sanitizeAbilities,
  updateProfile,
  type AIAbilityProfile,
  type AIProfile,
  type TrainMode,
} from '../ai/profiles.ts';
import {
  beginArena,
  drawBullet,
  drawTank,
  resizeCanvas,
} from '../game/render.ts';
import { soundFx } from '../utils/soundFx.ts';
import { TANK_PALETTES } from '../shared/gameTypes.ts';
import { AbilityProfile } from './AbilityProfile.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';

const SPEEDS = [
  { id: 1, label: '1x' },
  { id: 5, label: '5x' },
  { id: 10, label: '10x' },
  { id: 0, label: 'Max' },
];

const BUTTON =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-white px-2.5 text-xs font-bold text-[#1C2026] shadow-sm transition-colors hover:bg-[#F3EFE6] whitespace-nowrap';

interface Stats {
  generation: number;
  level: number;
  episode: number;
  episodes: number;
  tick: number;
  maxTicks: number;
  alive: number;
  totalPop: number;
  matchId: number;
  matchCount: number;
  activeMatches: number;
  best: number;
  avg: number;
  passRate: number;
  principles: PrincipleScores;
  abilities: AIAbilityProfile;
  speed: number;
  killRate: number;
  winRate: number;
  traitCrossInTop8: number;
  traitCrossTotal: number;
  strictBasics: boolean;
  strictMapIndex: number;
  strictMapCount: number;
}

interface TrainScreenProps {
  profile: AIProfile;
  initialMode?: TrainMode;
  onExit: () => void;
}

export function TrainScreen({ profile: initialProfile, initialMode = 'combat', onExit }: TrainScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const trainerRef = useRef<Trainer | null>(null);
  const profileRef = useRef<AIProfile>(initialProfile);

  const [speed, setSpeed] = useState(5);
  const [render, setRender] = useState(true);
  const [showAbilities, setShowAbilities] = useState(false);
  const [notice, setNotice] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);

  const settingsRef = useRef({ speed, render });
  settingsRef.current = { speed, render };

  const handleSave = useRef((payload: TrainerSavePayload) => {
    const cur = profileRef.current;
    const nextHistory = [...cur.history, payload.entry].slice(-200);
    const updated = updateProfile(cur.id, {
      brain: payload.brain,
      abilities: payload.abilities ?? cur.abilities ?? emptyAbilities(),
      traitChampions: payload.traitChampions ?? cur.traitChampions,
      generation: payload.generation,
      bestFitness: Math.max(cur.bestFitness, payload.bestFitness),
      level: payload.level,
      strictMapIndex: payload.strictMapIndex ?? cur.strictMapIndex ?? 0,
      history: nextHistory,
    });
    if (updated) profileRef.current = updated;
  });

  if (!trainerRef.current) {
    const fresh = getProfileById(initialProfile.id) ?? initialProfile;
    // Chọn Cơ bản khắt khe cho hồ sơ đang ở level khác → đưa bộ não hiện tại về level 0 (giữ trọng số).
    const start = resolveTrainingStart(fresh, initialMode ?? 'combat');
    const synced = updateProfile(fresh.id, {
      trainMode: start.trainMode,
      level: start.level,
      strictMapIndex: start.strictMapIndex,
    });
    const profile = synced ?? {
      ...fresh,
      trainMode: start.trainMode,
      level: start.level,
      strictMapIndex: start.strictMapIndex,
    };
    profileRef.current = profile;
    let brain: NeuralNet | null = null;
    if (profile.brain) {
      try {
        brain = NeuralNet.fromJSON(profile.brain);
      } catch {
        brain = null;
      }
    }
    trainerRef.current = new Trainer({
      resume: Boolean(brain),
      profileName: profile.name,
      color: profile.color,
      initialBrain: brain,
      initialGeneration: profile.generation,
      initialLevel: start.level,
      initialStrictMapIndex: start.strictMapIndex,
      initialAbilities: sanitizeAbilities(profile.abilities),
      initialTraitChampions: profile.traitChampions ?? null,
      strictBasics: start.strictBasics,
      onSave: (payload) => handleSave.current(payload),
    });
  }

  useEffect(() => {
    soundFx.setTrainingMode(true);
    return () => {
      soundFx.setTrainingMode(false);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    const trainer = trainerRef.current!;
    if (!canvas || !ctx) return;

    let raf = 0;
    let last = performance.now();
    let statsAt = last;
    let ticks = 0;
    let acc = 0;
    let fps = 60;

    const draw = (now: number) => {
      resizeCanvas(canvas);
      const time = now * 0.001;
      const topPad = (panelRef.current?.getBoundingClientRect().height ?? 96) + 8;
      const match = trainer.getFocusMatch();
      if (!match) return;

      beginArena(ctx, match.maze, { top: topPad, side: 12, bottom: 28 });

      const tankById = new Map(match.tanks.map((t) => [t.id, t]));
      for (const b of match.bullets) {
        drawBullet(ctx, b, tankById.get(b.ownerId), time);
      }

      // Highlight top-performing alive tank inside the focused match
      let leaderTankId = '';
      let bestFit = -Infinity;
      for (const ag of match.agents) {
        if (ag.tank.alive && ag.fitness > bestFit) {
          bestFit = ag.fitness;
          leaderTankId = ag.tank.id;
        }
      }
      for (const t of match.tanks) {
        if (t.alive) drawTank(ctx, t, time, { self: t.id === leaderTankId });
      }
      ctx.restore();
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
      last = now;
      fps = fps * 0.95 + (1 / elapsed) * 0.05;
      trainer.fps = fps;
      const { speed: mult, render: visible } = settingsRef.current;

      acc = mult === 0 ? Infinity : Math.min(acc + elapsed * 60 * mult, mult * 4);
      const deadline = performance.now() + (mult === 0 && !visible ? 30 : 14);
      while (acc >= 1) {
        trainer.update();
        acc -= 1;
        ticks += 1;
        if (performance.now() > deadline) break;
      }

      if (visible) draw(now);

      if (now - statsAt >= 250) {
        const focus = trainer.getFocusMatch();
        setStats({
          generation: trainer.generation,
          level: trainer.level,
          episode: trainer.episode + 1,
          episodes: trainer.episodes,
          tick: trainer.tick,
          maxTicks: trainer.stageEpisodeTicks,
          alive: trainer.aliveCount,
          totalPop: trainer.popSize,
          matchId: focus ? focus.id + 1 : 1,
          matchCount: trainer.matches.length,
          activeMatches: trainer.activeMatches,
          best: trainer.lastBest,
          avg: trainer.lastAvg,
          passRate: trainer.lastPassRate,
          principles: trainer.lastPrinciples,
          abilities: trainer.lastAbilities,
          speed: ticks / ((now - statsAt) / 1000) / 60,
          killRate: trainer.lastMetrics.killRate,
          winRate: trainer.lastMetrics.winRate,
          traitCrossInTop8: trainer.lastMetrics.traitCrossInTop8,
          traitCrossTotal: trainer.lastMetrics.traitCrossTotal,
          strictBasics: trainer.strictBasics,
          strictMapIndex: trainer.strictMapIndex,
          strictMapCount: trainer.strictMapCount,
        });
        statsAt = now;
        ticks = 0;
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyH') setRender((r) => !r);
      else if (e.code === 'Digit1') setSpeed(1);
      else if (e.code === 'Digit2') setSpeed(5);
      else if (e.code === 'Digit3') setSpeed(10);
      else if (e.code === 'Digit4') setSpeed(0);
      else if (e.code === 'ArrowRight') trainerRef.current?.setFocusMatch(trainerRef.current.focusMatchIndex + 1);
      else if (e.code === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  const handleExport = () => {
    const cur = getProfileById(profileRef.current.id) ?? profileRef.current;
    if (!cur.brain) {
      setNotice('Chưa có bộ não — chờ hết thế hệ 1');
      return;
    }
    const json = exportProfileJSON(cur);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-${cur.name.toLowerCase().replace(/\s+/g, '-')}-gen${cur.generation}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Đã xuất JSON');
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text()) as Record<string, unknown>;
      const rawBrain = obj.brain ?? obj;
      const net = NeuralNet.fromJSON(rawBrain as Parameters<typeof NeuralNet.fromJSON>[0]);
      const adapted = trainerRef.current!.inject(net);
      const updated = updateProfile(profileRef.current.id, {
        brain: {
          ...adapted.toJSON(),
          generation: typeof obj.generation === 'number' ? obj.generation : profileRef.current.generation,
          fitness: typeof obj.bestFitness === 'number' ? obj.bestFitness : profileRef.current.bestFitness,
        },
      });
      if (updated) profileRef.current = updated;
      setNotice('Đã nạp bộ não vào hồ sơ');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'File lỗi');
    }
  };

  const handleReset = () => {
    if (!window.confirm(`Reset bộ não của "${profileRef.current.name}"?`)) return;
    const updated = updateProfile(profileRef.current.id, {
      brain: null,
      abilities: emptyAbilities(),
      traitChampions: undefined,
      generation: 0,
      bestFitness: 0,
      level: 0,
      strictMapIndex: 0,
      history: [],
    });
    if (updated) profileRef.current = updated;
    trainerRef.current!.traitChampions = { aggression: null, caution: null };
    trainerRef.current!.reset(false, true);
    setNotice('Đã reset bộ não');
  };

  return (
    <div className="relative h-full w-full bg-[#EAE5DA]">
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="Sân train AI Battle Royale" />

      {!render && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#EAE5DA] px-4 text-center">
          <div className="rounded-2xl bg-[#FAF8F4] p-6 shadow-lg">
            <p className="font-display text-xl font-bold text-[#1C2026]">Headless</p>
            <p className="font-mono-tabular mt-1.5 text-sm text-[#6B7280]">
              Gen {stats?.generation ?? 1} · {stats ? stats.speed.toFixed(0) : 0}x · Trận {stats?.activeMatches ?? 0}/{stats?.matchCount ?? 0}
            </p>
          </div>
        </div>
      )}

      <div
        ref={panelRef}
        className="absolute inset-x-0 top-0 flex flex-col gap-1.5 px-2.5 pt-1.5 sm:px-5 sm:pt-2.5 [@media(max-height:500px)]:[zoom:0.7]"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 rounded-xl border border-[#1C2026]/15 bg-[#FAF8F4]/95 px-2.5 py-1 shadow-md">
            <PlayerAvatar avatarId={initialProfile.avatarId} size={26} className="shrink-0" />
            <span className="max-w-[110px] truncate font-display text-sm font-bold text-[#1C2026]">
              {initialProfile.name}
            </span>
            <span className="font-mono-tabular text-[11px] font-bold text-[#6B7280]">
              {stats?.strictBasics && (stats?.level ?? 0) === 0
                ? 'Cơ bản khắt khe'
                : (LEVEL_NAMES[stats?.level ?? 0] ?? 'Chiến trường')}{' '}
              · Gen {stats?.generation ?? 1} · Ep {stats?.episode ?? 1}/{stats?.episodes ?? EPISODES}
              {stats?.strictBasics && (stats?.level ?? 0) === 0
                ? ` · Map ${(stats?.strictMapIndex ?? 0) + 1}/${stats?.strictMapCount ?? 1}`
                : ''}{' '}
              · {stats?.tick ?? 0}/{stats?.maxTicks ?? 360}
              {(stats?.level ?? 0) === 2 ? ` · Sống ${stats?.alive ?? 0}/${stats?.totalPop ?? 0}` : ` · Đạt ${Math.round((stats?.passRate ?? 0) * 100)}%`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#DDD7C9] p-1">
              {SPEEDS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSpeed(s.id)}
                  className={`h-7 rounded-lg px-2 font-display text-xs font-bold transition-all ${
                    speed === s.id ? 'bg-[#1C2026] text-white shadow-sm' : 'text-[#4B5563] hover:text-[#1C2026]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                const t = trainerRef.current;
                if (t) t.setFocusMatch(t.focusMatchIndex + 1);
              }}
              title={`Xem trận khác (${GROUP_SIZE} xe/trận)`}
            >
              <span>Trận {stats?.matchId ?? 1}/{stats?.matchCount ?? 1}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>

            <button type="button" className={BUTTON} onClick={() => setRender((r) => !r)}>
              {render ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{render ? 'Tắt hình' : 'Bật hình'}</span>
            </button>
            <button
              type="button"
              onClick={onExit}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#D93829] text-white shadow-sm hover:bg-[#B91C1C]"
              aria-label="Thoát"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tabular rounded-xl border border-[#1C2026]/15 bg-[#FAF8F4]/95 px-2.5 py-1.5 text-[11px] font-bold text-[#1C2026] shadow-sm">
              Best {(stats?.best ?? 0).toFixed(0)} · Avg {(stats?.avg ?? 0).toFixed(0)} · NT {Math.round((stats?.principles.basics ?? 0) * 100)}/{Math.round((stats?.principles.navigation ?? 0) * 100)}/{Math.round((stats?.principles.combat ?? 0) * 100)}
              {(stats?.level ?? 0) === 2 ? ` · Kill ${(stats?.killRate ?? 0).toFixed(2)} · Win ${Math.round((stats?.winRate ?? 0) * 100)}%` : ''}
              {` · Lai ĐH ${stats?.traitCrossInTop8 ?? 0}/${stats?.traitCrossTotal ?? 0} · ${(stats?.speed ?? 0).toFixed(1)}x`}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={`${BUTTON} ${showAbilities ? '!bg-[#1C2026] !text-white' : ''}`}
              onClick={() => setShowAbilities((v) => !v)}
              aria-pressed={showAbilities}
            >
              <BarChart3 className="h-3.5 w-3.5" /> Năng lực
            </button>
            <button type="button" className={BUTTON} onClick={handleExport}>
              <Download className="h-3.5 w-3.5" /> Export
            </button>
            <button type="button" className={BUTTON} onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> Import
            </button>
            <button type="button" className={BUTTON} onClick={handleReset}>
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                void handleImport(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {showAbilities && (
          <div className="w-full max-w-sm self-end shadow-lg">
            <AbilityProfile
              abilities={stats?.abilities ?? initialProfile.abilities}
              accentColor={TANK_PALETTES[initialProfile.color].body}
            />
          </div>
        )}

        {notice && (
          <p className="w-fit rounded-lg bg-[#1C2026]/85 px-2.5 py-1 text-[11px] font-medium text-[#F7F4ED]">
            {notice}
          </p>
        )}
      </div>
    </div>
  );
}

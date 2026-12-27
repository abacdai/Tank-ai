import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Gamepad2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ClientInputState, GameWorldState } from './shared/gameTypes.ts';
import { TANK_COLOR_ORDER } from './shared/gameTypes.ts';
import { createWorld } from './game/engine.ts';
import { installBrainConsole, NeuralNet } from './ai/brain.js';
import { loadProfiles, type AIProfile, type TrainMode } from './ai/profiles.ts';
import { GameCanvas } from './components/GameCanvas.tsx';
import { TrainScreen } from './components/TrainScreen.tsx';
import { FpsCounter } from './components/FpsCounter.tsx';
import { SoloBotModal, type BotMatchConfig } from './components/SoloBotModal.tsx';
import { AIProfileModal } from './components/AIProfileModal.tsx';
import { MrThankLogo } from './components/TankIcon.tsx';
import { TankSkinBadge } from './components/TankSkinBadge.tsx';
import { TouchControls } from './components/TouchControls.tsx';
import { VictoryTributeModal } from './components/VictoryTributeModal.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { soundFx } from './utils/soundFx.ts';
import {
  enterGameFullscreen,
  exitGameFullscreen,
  useFullscreenState,
} from './utils/fullscreen.ts';

type ScreenMode = 'TITLE_MENU' | 'PLAYING' | 'TRAINING';

const EMPTY_INPUT: ClientInputState = {
  up: false,
  down: false,
  left: false,
  right: false,
  fire: false,
  joyX: 0,
  joyY: 0,
};

const KEYS: Record<string, 'up' | 'down' | 'left' | 'right' | 'fire'> = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'fire', Enter: 'fire', Slash: 'fire',
};

function attractWorld(): GameWorldState {
  return createWorld(
    [
      { id: 'at_1', name: 'Đỏ', color: 'crimson', skinId: 'classic', isBot: true },
      { id: 'at_2', name: 'Xanh', color: 'cobalt', skinId: 'classic', isBot: true },
      { id: 'at_3', name: 'Lục', color: 'emerald', skinId: 'classic', isBot: true },
    ],
    99
  );
}

export default function App() {
  const [screen, setScreen] = useState<ScreenMode>('TITLE_MENU');
  const [soloTargetScore, setSoloTargetScore] = useState(5);
  const [showSoloBotModal, setShowSoloBotModal] = useState(false);
  const [showAIProfileModal, setShowAIProfileModal] = useState(false);
  const [activeProfile, setActiveProfile] = useState<AIProfile | null>(null);
  const [activeTrainMode, setActiveTrainMode] = useState<TrainMode>('combat');
  const [lastMatchConfig, setLastMatchConfig] = useState<BotMatchConfig | null>(null);
  const [matchBrains, setMatchBrains] = useState<Record<string, NeuralNet | null>>({});
  const [matchEvil, setMatchEvil] = useState<Record<string, boolean>>({});
  const [matchHasHuman, setMatchHasHuman] = useState(true);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(() => soundFx.isMuted());
  const [touchMode, setTouchMode] = useState(true);
  const [showScoreHud, setShowScoreHud] = useState(false);
  const [hudWorld, setHudWorld] = useState<GameWorldState | null>(null);
  const { isFullscreen, isSupported: fullscreenSupported, toggleFullscreen } = useFullscreenState();

  const worldRef = useRef<GameWorldState | null>(null);
  if (!worldRef.current) worldRef.current = attractWorld();
  const keyRef = useRef<ClientInputState>({ ...EMPTY_INPUT });
  const touchRef = useRef<ClientInputState>({ ...EMPTY_INPUT });
  const inputRef = useRef<ClientInputState>({ ...EMPTY_INPUT });

  useEffect(() => installBrainConsole(), []);

  const syncInput = useCallback(() => {
    const k = keyRef.current;
    const t = touchRef.current;
    inputRef.current = {
      up: k.up || t.up,
      down: k.down || t.down,
      left: k.left || t.left,
      right: k.right || t.right,
      fire: k.fire || t.fire,
      joyX: t.joyX ?? 0,
      joyY: t.joyY ?? 0,
    };
  }, []);

  const handleTouchInputChange = useCallback(
    (next: ClientInputState) => {
      touchRef.current = next;
      syncInput();
    },
    [syncInput]
  );

  const startBotMatch = useCallback(
    (cfg: BotMatchConfig) => {
      const profiles = loadProfiles();
      const brainMap: Record<string, NeuralNet | null> = {};
      const evilMap: Record<string, boolean> = {};
      const usedColors = new Set<string>();
      const seeds: Parameters<typeof createWorld>[0] = [];

      if (cfg.includeHuman) {
        usedColors.add('crimson');
        seeds.push({ id: 'p1', name: 'Bạn', color: 'crimson', skinId: 'classic', isBot: false });
      }

      cfg.slots.forEach((slot, i) => {
        const tankId = `bot_${i + 1}`;
        const profile = profiles.find((p) => p.id === slot.profileId);
        let color = profile?.color ?? slot.color;
        if (usedColors.has(color)) {
          color = TANK_COLOR_ORDER.find((c) => !usedColors.has(c)) ?? TANK_COLOR_ORDER[i % TANK_COLOR_ORDER.length];
        }
        usedColors.add(color);

        const rawBrain =
          slot.personality === 'caution'
            ? (profile?.traitChampions?.caution ?? profile?.brain)
            : slot.personality === 'aggression'
              ? (profile?.traitChampions?.aggression ?? profile?.brain)
              : profile?.brain;

        let net: NeuralNet | null = null;
        if (rawBrain) {
          try {
            net = NeuralNet.fromJSON(rawBrain);
          } catch {
            net = null;
          }
        }
        brainMap[tankId] = net;
        evilMap[tankId] = Boolean(slot.evilMode);
        seeds.push({
          id: tankId,
          name: profile ? profile.name : `Bot ${i + 1}`,
          color,
          skinId: 'classic',
          isBot: true,
        });
      });

      const world = createWorld(seeds, cfg.targetScore);
      worldRef.current = world;
      setLastMatchConfig(cfg);
      setMatchBrains(brainMap);
      setMatchEvil(evilMap);
      setMatchHasHuman(cfg.includeHuman);
      keyRef.current = { ...EMPTY_INPUT };
      touchRef.current = { ...EMPTY_INPUT };
      syncInput();
      setHudWorld(world);
      setShowSoloBotModal(false);
      setPaused(false);
      setScreen('PLAYING');
    },
    [syncInput]
  );

  const rematch = useCallback(() => {
    if (lastMatchConfig) {
      startBotMatch(lastMatchConfig);
    }
  }, [lastMatchConfig, startBotMatch]);

  const handleSelectProfile = useCallback((profile: AIProfile, mode: TrainMode) => {
    setActiveProfile(profile);
    setActiveTrainMode(mode);
    setShowAIProfileModal(false);
    setScreen('TRAINING');
  }, []);

  const returnToTitle = useCallback(() => {
    setPaused(false);
    setHudWorld(null);
    worldRef.current = attractWorld();
    setScreen('TITLE_MENU');
  }, []);

  useEffect(() => {
    const handleKey = (down: boolean) => (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (down && !e.repeat) {
        if (e.code === 'KeyM') {
          setMuted(soundFx.toggleMute());
          return;
        }
        if (e.code === 'Escape' && screen === 'PLAYING') {
          if (worldRef.current?.phase !== 'MATCH_END') setPaused((p) => !p);
          return;
        }
      }
      const key = KEYS[e.code];
      if (!key || screen !== 'PLAYING' || paused || !matchHasHuman) return;
      e.preventDefault();
      keyRef.current[key] = down;
      syncInput();
    };
    const onKeyDown = handleKey(true);
    const onKeyUp = handleKey(false);
    const onBlur = () => {
      keyRef.current = { ...EMPTY_INPUT };
      touchRef.current = { ...EMPTY_INPUT };
      syncInput();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [screen, paused, matchHasHuman, syncInput]);

  const [viewportSize, setViewportSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const update = () => setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  useEffect(() => {
    const orientation = (window.screen as Screen & {
      orientation?: ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };
    })?.orientation;

    document.documentElement.classList.toggle('in-match-active', screen === 'PLAYING');

    if (screen === 'PLAYING') {
      const isCoarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 900;
      if (isCoarse) void enterGameFullscreen();
      if (orientation?.lock) void orientation.lock('landscape').catch(() => {});
    } else {
      if (orientation?.unlock) {
        try {
          orientation.unlock();
        } catch {
          // Ignore unsupported unlock
        }
      }
      void exitGameFullscreen();
    }

    return () => {
      document.documentElement.classList.remove('in-match-active');
    };
  }, [screen]);

  const isAutoRotatedLandscape =
    screen === 'PLAYING' && viewportSize.h > viewportSize.w && viewportSize.w < 900;

  const scoreSig = hudWorld ? `${hudWorld.roundNumber}|${hudWorld.tanks.map((t) => t.score).join(',')}` : '';
  useEffect(() => {
    if (!scoreSig) {
      setShowScoreHud(false);
      return;
    }
    setShowScoreHud(true);
    const timer = window.setTimeout(() => setShowScoreHud(false), 3000);
    return () => window.clearTimeout(timer);
  }, [scoreSig]);

  const scoreboardVisible = showScoreHud || hudWorld?.phase === 'ROUND_END' || !matchHasHuman;

  return (
    <div className="relative h-[100dvh] w-[100dvw] overflow-hidden bg-[#EAE5DA] text-[#1C2026]">
      {screen === 'TITLE_MENU' && (
        <div className="relative h-full w-full">
          <div className="absolute inset-0">
            <GameCanvas mode="attract" worldRef={worldRef} inputRef={inputRef} />
          </div>

          <div className="pointer-events-none relative z-10 flex h-full w-full items-center overflow-y-auto bg-gradient-to-r from-[#F4F1EA]/95 via-[#F4F1EA]/88 to-transparent p-4 sm:p-10 lg:p-16">
            <div className="pointer-events-auto my-auto flex w-full max-w-md flex-col">
              <div className="pt-8 sm:pt-12">
                <h1 className="font-display select-none text-[38px] font-bold leading-none tracking-[0.05em] text-[#1C2026] sm:text-[54px]">
                  <span className="relative inline-block">
                    <span className="absolute -top-[0.62em] -left-[0.16em] z-10 origin-bottom -rotate-[20deg] select-none">
                      <MrThankLogo className="h-[0.96em] w-auto max-w-none drop-shadow-[0_4px_3px_rgba(28,32,38,0.28)]" />
                    </span>
                    M
                  </span>
                  R THANK
                </h1>
              </div>

              <div className="mt-7 flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => setShowSoloBotModal(true)}
                  className="flex h-14 items-center justify-between gap-3 rounded-xl bg-[#FAF8F4] px-5 text-left text-[#1C2026] shadow-sm transition-colors hover:bg-white"
                >
                  <span className="flex items-center gap-3 whitespace-nowrap">
                    <Bot className="h-5 w-5 shrink-0 text-[#2563EB]" />
                    <span className="font-display text-base font-bold">Chơi với Bot</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAIProfileModal(true)}
                  className="flex h-14 items-center justify-between gap-3 rounded-xl bg-[#1C2026] px-5 text-left text-white shadow-sm transition-colors hover:bg-[#353941]"
                >
                  <span className="flex items-center gap-3 whitespace-nowrap">
                    <Brain className="h-5 w-5 shrink-0" />
                    <span className="font-display text-base font-bold">Train AI</span>
                  </span>
                </button>
              </div>
            </div>
          </div>

          <div className="absolute right-3 top-3 z-20 flex items-center gap-2 sm:right-5 sm:top-5">
            <button
              type="button"
              onClick={() => setMuted(soundFx.toggleMute())}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1C2026]/15 bg-[#FAF8F4] text-[#1C2026] transition-colors hover:bg-white sm:h-10 sm:w-10"
              aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
        </div>
      )}

      {screen === 'TRAINING' && activeProfile && (
        <TrainScreen
          key={activeProfile.id}
          profile={activeProfile}
          initialMode={activeTrainMode}
          onExit={returnToTitle}
        />
      )}

      {screen === 'PLAYING' && (
        <div
          className={
            isAutoRotatedLandscape
              ? 'fixed top-0 left-0 h-[100dvw] w-[100dvh] origin-top-left translate-x-[100dvw] rotate-90 overflow-hidden bg-[#EAE5DA]'
              : 'relative h-full w-full'
          }
        >
          <div className="absolute inset-0">
            <GameCanvas
              mode="local"
              worldRef={worldRef}
              inputRef={inputRef}
              brainsByTankId={matchBrains}
              evilByTankId={matchEvil}
              paused={paused}
              focusTankId={matchHasHuman ? 'p1' : null}
              onWorldSync={setHudWorld}
            />
          </div>

          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 px-2.5 pt-1.5 sm:gap-4 sm:px-6 sm:pt-3">
            <div
              className={`flex flex-wrap items-center gap-1.5 transition-all duration-300 sm:gap-2 ${
                scoreboardVisible ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0'
              }`}
            >
              {hudWorld?.tanks.map((tank) => (
                <div
                  key={tank.id}
                  className={`flex items-center gap-1.5 rounded-xl border px-2 py-1 shadow-md backdrop-blur-[2px] transition-opacity ${
                    tank.alive
                      ? 'border-[#1C2026]/15 bg-[#FAF8F4]/95'
                      : 'border-[#1C2026]/10 bg-[#FAF8F4]/75 opacity-60'
                  }`}
                >
                  <TankSkinBadge skinId="classic" color={tank.color} size={28} />
                  <span className="max-w-[78px] truncate text-xs font-bold text-[#1C2026]">
                    {tank.name}
                  </span>
                  <span className="font-mono-tabular pr-0.5 text-sm font-bold text-[#1C2026]">
                    {tank.score}
                  </span>
                </div>
              ))}
            </div>

            <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              {fullscreenSupported && (
                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1C2026]/15 bg-[#FAF8F4]/95 text-[#1C2026] shadow-sm hover:bg-white"
                  aria-label="Toàn màn hình"
                >
                  {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1C2026]/15 bg-[#FAF8F4]/95 text-[#1C2026] shadow-sm hover:bg-white"
                aria-label="Tạm dừng"
              >
                <Pause className="h-4 w-4" />
              </button>
            </div>
          </div>

          {matchHasHuman && touchMode && !paused && hudWorld?.phase !== 'MATCH_END' && (
            <TouchControls
              onInputChange={handleTouchInputChange}
              playerCount={1}
              rotatedLandscape={isAutoRotatedLandscape}
            />
          )}

          {hudWorld?.phase === 'ROUND_END' && (
            <div className="pointer-events-none absolute inset-x-0 top-20 z-20 flex justify-center px-4">
              <div className="rounded-2xl bg-[#FAF8F4]/95 px-6 py-2.5 shadow-lg backdrop-blur-xs">
                <p className="font-display text-base font-bold text-[#1C2026]">
                  {hudWorld.roundWinnerName
                    ? `${hudWorld.roundWinnerName} thắng hiệp ${hudWorld.roundNumber}!`
                    : `Hiệp ${hudWorld.roundNumber} hòa!`}
                </p>
              </div>
            </div>
          )}

          {paused && hudWorld?.phase !== 'MATCH_END' && (
            <div
              className="absolute inset-0 z-40 flex items-center justify-center bg-[#1C2026]/55 p-4 backdrop-blur-[2px]"
              onClick={() => setPaused(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-2xl bg-[#FAF8F4] p-6 shadow-2xl"
              >
                <h2 className="font-display text-2xl font-bold text-[#1C2026]">Tạm dừng</h2>

                <div className="mt-5 flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaused(false)}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#D93829] text-sm font-bold text-white hover:bg-[#B91C1C]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Tiếp tục</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMuted(soundFx.toggleMute())}
                      className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-bold ${
                        !muted ? 'bg-white text-[#1C2026] shadow-sm' : 'bg-[#F0ECE2] text-[#6B7280]'
                      }`}
                    >
                      {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                      <span>{muted ? 'Âm tắt' : 'Âm bật'}</span>
                    </button>
                    {matchHasHuman && (
                      <button
                        type="button"
                        onClick={() => setTouchMode((t) => !t)}
                        className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-bold ${
                          touchMode ? 'bg-white text-[#1C2026] shadow-sm' : 'bg-[#F0ECE2] text-[#6B7280]'
                        }`}
                      >
                        <Gamepad2 className="h-4 w-4" />
                        <span>{touchMode ? 'Cảm ứng bật' : 'Cảm ứng tắt'}</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={rematch}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-[#1C2026] shadow-sm hover:bg-[#F3EFE6]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Chơi lại</span>
                  </button>

                  <button
                    type="button"
                    onClick={returnToTitle}
                    className="h-11 w-full rounded-xl text-sm font-semibold text-[#6B7280] hover:bg-[#EAE5DA] hover:text-[#1C2026]"
                  >
                    Về menu chính
                  </button>
                </div>
              </div>
            </div>
          )}

          {hudWorld?.phase === 'MATCH_END' && (
            <VictoryTributeModal
              world={hudWorld}
              isLocalMulti={false}
              localTankId={matchHasHuman ? 'p1' : null}
              showTouchControls={false}
              canRematch
              rematchLabel="Chơi Lại"
              backLabel="Về Menu"
              onRematch={rematch}
              onBack={returnToTitle}
            />
          )}
        </div>
      )}

      {showSoloBotModal && (
        <SoloBotModal
          targetScore={soloTargetScore}
          onTargetScoreChange={setSoloTargetScore}
          onStart={startBotMatch}
          onClose={() => setShowSoloBotModal(false)}
        />
      )}

      {showAIProfileModal && (
        <AIProfileModal
          onSelectProfile={handleSelectProfile}
          onClose={() => setShowAIProfileModal(false)}
        />
      )}

      {screen !== 'PLAYING' && <OfflineIndicator />}
      <FpsCounter />
    </div>
  );
}

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { ClientInputState, GameWorldState, TankState } from '../shared/gameTypes.ts';
import { computeBotInput } from '../shared/tankEngine.ts';
import { DT, IDLE, controlFromInput, updateWorld, type Control } from '../game/engine.ts';
import { beginArena, drawBullet, drawTank, resizeCanvas } from '../game/render.ts';
import { createPilot, type NeuralNet } from '../ai/brain.js';
import { soundFx } from '../utils/soundFx.ts';

interface GameCanvasProps {
  mode: 'attract' | 'local';
  worldRef: MutableRefObject<GameWorldState | null>;
  inputRef: MutableRefObject<ClientInputState>;
  /** Bộ não chung dự phòng khi không truyền brainsByTankId. */
  brain?: NeuralNet | null;
  /** Map tankId -> NeuralNet riêng biệt cho từng hồ sơ AI trong trận đấu. */
  brainsByTankId?: Record<string, NeuralNet | null>;
  /** Map tankId -> bật tăng phản xạ/bắn nhanh (chế độ Đầu lâu lúc chơi). */
  evilByTankId?: Record<string, boolean>;
  paused?: boolean;
  focusTankId?: string | null;
  onWorldSync?: (world: GameWorldState) => void;
}

export function GameCanvas(props: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let signature = '';
    const pilots = new Map<string, { brain: NeuralNet; evil: boolean; fn: ReturnType<typeof createPilot> }>();

    const getControl = (tank: TankState): Control => {
      const { inputRef, brain, brainsByTankId, evilByTankId } = propsRef.current;
      const world = propsRef.current.worldRef.current!;
      if (!tank.isBot) return controlFromInput(tank, inputRef.current);
      const tankBrain = brainsByTankId && tank.id in brainsByTankId ? brainsByTankId[tank.id] : brain;
      if (tankBrain) {
        const evil = Boolean(evilByTankId?.[tank.id]);
        let cached = pilots.get(tank.id);
        if (!cached || cached.brain !== tankBrain || cached.evil !== evil) {
          cached = { brain: tankBrain, evil, fn: createPilot(tankBrain, { evilMode: evil }) };
          pilots.set(tank.id, cached);
        }
        return cached.fn(world.maze, tank, world.tanks, world.bullets);
      }
      return tank.alive ? controlFromInput(tank, computeBotInput(world, tank)) : IDLE;
    };

    const update = (world: GameWorldState) => {
      const events = updateWorld(world, getControl, DT);
      if (propsRef.current.mode === 'local' && events.length) soundFx.triggerEvents(events);
    };

    const draw = (world: GameWorldState, now: number) => {
      const { mode, focusTankId } = propsRef.current;
      resizeCanvas(canvas);
      const compact = canvas.clientWidth < 720 || canvas.clientHeight < 460;
      const side = compact ? 8 : 20;
      beginArena(ctx, world.maze, {
        top: mode === 'attract' ? 16 : compact ? 42 : 60,
        side,
        bottom: side,
        shiftX: mode === 'attract' ? 0.12 : 0,
      });
      const time = now * 0.001;
      for (const b of world.bullets) drawBullet(ctx, b, world.tanks.find((t) => t.id === b.ownerId), time);
      for (const t of world.tanks) {
        if (t.alive) drawTank(ctx, t, time, { self: t.id === focusTankId, label: mode !== 'attract' });
      }
      ctx.restore();
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      acc = Math.min(acc + (now - last) / 1000, DT * 4);
      last = now;
      const { mode, paused, worldRef, onWorldSync } = propsRef.current;
      const world = worldRef.current;
      if (!world) return;

      while (!paused && acc >= DT) {
        acc -= DT;
        update(world);
        if (mode === 'attract' && world.phase === 'MATCH_END') world.phase = 'PLAYING';
      }
      if (paused) acc = 0;

      if (onWorldSync) {
        const next = `${world.phase}|${world.roundNumber}|${world.roundWinnerName}|${world.tanks
          .map((t) => `${t.score}${t.alive ? 1 : 0}`)
          .join(',')}`;
        if (next !== signature) {
          signature = next;
          onWorldSync({ ...world, tanks: world.tanks.map((t) => ({ ...t })) });
        }
      }

      draw(world, now);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      soundFx.stopEngine();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="block h-full w-full touch-none select-none"
      aria-label="Sân đấu xe tăng Mr Thank"
    />
  );
}

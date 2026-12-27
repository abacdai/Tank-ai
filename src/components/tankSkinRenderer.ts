import type { BulletState, PowerUpType, TankPalette, TankSkinId } from '../shared/gameTypes.ts';
import { TANK_PALETTES } from '../shared/gameTypes.ts';
import { drawThemedSkinBarrel } from './skinBarrelRenderer.ts';

export type ParticleShape = 'circle' | 'rect' | 'ring' | 'star' | 'snow' | 'bolt';

export interface SkinTrailConfig {
  floorMark: 'none' | 'tank' | 'tire' | 'snow' | 'electric' | 'web' | 'rainbow';
  floorColor: string;
  emitWhileIdle: boolean;
  interval: number;
  particleShape: ParticleShape;
  colors: string[];
  size: number;
  life: number;
  speed: number;
}

export interface SkinKillConfig {
  colors: string[];
  ringColor: string;
  shape: ParticleShape;
  debrisColor: string;
  count: number;
  speed: number;
  label?: string;
}

const DEFAULT_TRAIL: SkinTrailConfig = {
  floorMark: 'tank',
  floorColor: 'rgba(28, 32, 38, 0.14)',
  emitWhileIdle: false,
  interval: 0.14,
  particleShape: 'circle',
  colors: ['#6B7280'],
  size: 2,
  life: 0.25,
  speed: 12,
};

const DEFAULT_KILL: SkinKillConfig = {
  colors: ['#D93829', '#F59E0B'],
  ringColor: '#1C2026',
  shape: 'circle',
  debrisColor: '#242830',
  count: 8,
  speed: 80,
};

export function getSkinTrailConfig(_skinId: TankSkinId): SkinTrailConfig {
  return DEFAULT_TRAIL;
}

export function getSkinKillConfig(_skinId: TankSkinId): SkinKillConfig {
  return DEFAULT_KILL;
}

/** Basic geometric tank hull + treads + turret + barrel (zero decorative paths). */
export function drawTankVehicle(
  ctx: CanvasRenderingContext2D,
  skinId: TankSkinId,
  pal: TankPalette,
  recoil: number,
  activePowerUp: PowerUpType | null,
  timeSec = 0
): void {
  // Treads
  ctx.fillStyle = '#1C2026';
  ctx.fillRect(-15, -14, 30, 6);
  ctx.fillRect(-15, 8, 30, 6);

  // Body
  ctx.fillStyle = pal.body;
  ctx.fillRect(-13, -10, 26, 20);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(-13, -10, 26, 20);

  // Front direction notch
  ctx.fillStyle = pal.light;
  ctx.fillRect(8, -5, 3, 10);

  // Turret & barrel
  drawThemedSkinBarrel(ctx, skinId, pal, recoil, activePowerUp, timeSec, true);
}

/** Basic crisp round bullet with dark outline for visibility. */
export function drawThemedBullet(
  ctx: CanvasRenderingContext2D,
  b: BulletState,
  _ownerSkin: TankSkinId,
  _timeSec: number
): void {
  const pal = TANK_PALETTES[b.color];
  ctx.save();
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
  ctx.fillStyle = pal?.dark ?? '#1C2026';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#FAF8F4';
  ctx.stroke();
  ctx.restore();
}

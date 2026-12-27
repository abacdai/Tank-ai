import type { BulletState, PowerUpType, TankPalette, TankSkinId } from '../shared/gameTypes.ts';
import type { SkinKillConfig, SkinTrailConfig } from './tankSkinRenderer.ts';

export function getExtraSkinTrailConfig(_skinId: TankSkinId): SkinTrailConfig | null {
  return null;
}

export function getExtraSkinKillConfig(_skinId: TankSkinId): SkinKillConfig | null {
  return null;
}

export function drawExtraSkinVehicle(
  _ctx: CanvasRenderingContext2D,
  _skinId: TankSkinId,
  _palette: TankPalette,
  _recoil: number,
  _activePowerUp: PowerUpType | null,
  _timeSec: number
): boolean {
  return false;
}

export function drawExtraThemedBullet(
  _ctx: CanvasRenderingContext2D,
  _b: BulletState,
  _ownerSkin: TankSkinId,
  _timeSec: number
): boolean {
  return false;
}

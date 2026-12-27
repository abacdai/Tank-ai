import type { PowerUpType, TankPalette, TankSkinId } from '../shared/gameTypes.ts';

export type CustomBarrelStyle = 'classic';

export function drawThemedSkinBarrel(
  ctx: CanvasRenderingContext2D,
  _skinId: TankSkinId,
  pal: TankPalette,
  recoil: number,
  _activePowerUp: PowerUpType | null,
  _timeSec = 0,
  drawMount = true
): void {
  const rx = -recoil * 3.8;
  ctx.fillStyle = pal.dark;
  ctx.fillRect(rx, -3.5, 22, 7);
  ctx.fillStyle = '#1C2026';
  ctx.fillRect(rx + 18, -4.5, 5, 9);
  if (drawMount) {
    ctx.beginPath();
    ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = pal.body;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = pal.dark;
    ctx.stroke();
  }
}

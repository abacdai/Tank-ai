/**
 * draw(): chỉ đọc trạng thái, không thay đổi logic. Chỉ vẽ tường, xe + nòng, đạn.
 * Hỗ trợ vẽ toàn màn hình hoặc vẽ trong 1 khung (dùng cho chế độ train 3 khung song song).
 */
import type { BulletState, MazeData, TankState } from '../shared/gameTypes.ts';
import { TANK_PALETTES } from '../shared/gameTypes.ts';
import { drawTankVehicle, drawThemedBullet } from '../components/tankSkinRenderer.ts';
import { TANK_RADIUS } from './engine.ts';

const COLORS = { backdrop: '#EAE5DA', floor: '#F7F4ED', grid: '#E8E3D7', wall: '#242830' };

const arenaCache = new WeakMap<MazeData, HTMLCanvasElement>();

function arenaLayer(maze: MazeData): HTMLCanvasElement {
  let layer = arenaCache.get(maze);
  if (layer) return layer;
  layer = document.createElement('canvas');
  const k = 2;
  const pad = 4;
  layer.width = (maze.width + pad * 2) * k;
  layer.height = (maze.height + pad * 2) * k;
  const ctx = layer.getContext('2d')!;
  ctx.scale(k, k);
  ctx.translate(pad, pad);
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(0, 0, maze.width, maze.height);
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = maze.cellSize / 2;
  for (let x = step; x < maze.width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, maze.height);
  }
  for (let y = step; y < maze.height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(maze.width, y);
  }
  ctx.stroke();
  ctx.fillStyle = COLORS.wall;
  for (const w of maze.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
  arenaCache.set(maze, layer);
  return layer;
}

export function resizeCanvas(canvas: HTMLCanvasElement): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

export function clearCanvas(ctx: CanvasRenderingContext2D): void {
  const canvas = ctx.canvas;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const viewW = canvas.width / dpr;
  const viewH = canvas.height / dpr;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLORS.backdrop;
  ctx.fillRect(0, 0, viewW, viewH);
  ctx.restore();
}

/** Xoá màn hình, đặt camera vừa khít mê cung và vẽ sân. Gọi ctx.restore() sau khi vẽ xong. */
export function beginArena(
  ctx: CanvasRenderingContext2D,
  maze: MazeData,
  pad: { top: number; side: number; bottom: number; shiftX?: number }
): void {
  const canvas = ctx.canvas;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const viewW = canvas.width / dpr;
  const viewH = canvas.height / dpr;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = COLORS.backdrop;
  ctx.fillRect(0, 0, viewW, viewH);
  const availW = Math.max(120, viewW - pad.side * 2);
  const availH = Math.max(100, viewH - pad.top - pad.bottom);
  const scale = Math.min(availW / maze.width, availH / maze.height);
  ctx.translate(
    pad.side + (availW - maze.width * scale) / 2 + viewW * (pad.shiftX ?? 0),
    pad.top + (availH - maze.height * scale) / 2
  );
  ctx.scale(scale, scale);
  const layer = arenaLayer(maze);
  ctx.drawImage(layer, -4, -4, maze.width + 8, maze.height + 8);
}

/** Vẽ 1 sân đấu gọn trong hình chữ nhật (rect tính theo CSS pixel). Gọi ctx.restore() sau khi xong. */
export function beginArenaInRect(
  ctx: CanvasRenderingContext2D,
  maze: MazeData,
  rect: { x: number; y: number; w: number; h: number },
  title?: string
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  ctx.save();
  ctx.scale(dpr, dpr);

  // Panel card background
  ctx.fillStyle = '#F4F1EA';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = 'rgba(28, 32, 38, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);

  const headerH = title ? 24 : 6;
  if (title) {
    ctx.fillStyle = '#1C2026';
    ctx.font = '700 12px "Chakra Petch", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(title, rect.x + 10, rect.y + headerH / 2 + 1);
  }

  const pad = 8;
  const availW = Math.max(80, rect.w - pad * 2);
  const availH = Math.max(80, rect.h - headerH - pad);
  const scale = Math.min(availW / maze.width, availH / maze.height);

  ctx.beginPath();
  ctx.rect(rect.x + 2, rect.y + headerH, rect.w - 4, rect.h - headerH - 2);
  ctx.clip();

  ctx.translate(
    rect.x + pad + (availW - maze.width * scale) / 2,
    rect.y + headerH + (availH - maze.height * scale) / 2
  );
  ctx.scale(scale, scale);
  const layer = arenaLayer(maze);
  ctx.drawImage(layer, -4, -4, maze.width + 8, maze.height + 8);
}

export function drawGoalMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  timeSec: number,
  alpha = 1
): void {
  const pulse = 1 + Math.sin(timeSec * 5) * 0.14;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 18 * pulse, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(5, 150, 105, 0.2)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#059669';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#01f601';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#065F46';
  ctx.stroke();
  ctx.restore();
}

export function drawTank(
  ctx: CanvasRenderingContext2D,
  tank: TankState,
  timeSec: number,
  options: { self?: boolean; label?: boolean } = {}
): void {
  const pal = TANK_PALETTES[tank.color];
  ctx.save();
  ctx.translate(tank.x, tank.y);
  if (options.self) {
    const alpha = ctx.globalAlpha;
    ctx.strokeStyle = pal.body;
    ctx.globalAlpha = alpha * 0.28;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, TANK_RADIUS + 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = alpha;
  }
  ctx.rotate(tank.angle);
  drawTankVehicle(ctx, tank.skinId ?? 'classic', pal, tank.recoil, null, timeSec);
  ctx.restore();

  if (options.label) {
    ctx.save();
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    const y = tank.y - 21;
    const w = ctx.measureText(tank.name).width;
    ctx.fillStyle = 'rgba(247, 244, 237, 0.85)';
    ctx.fillRect(tank.x - w / 2 - 5, y - 10, w + 10, 14);
    ctx.fillStyle = '#1C2026';
    ctx.fillText(tank.name, tank.x, y);
    ctx.restore();
  }
}

export function drawBullet(
  ctx: CanvasRenderingContext2D,
  bullet: BulletState,
  owner: TankState | undefined,
  timeSec: number
): void {
  drawThemedBullet(ctx, bullet, owner?.skinId ?? 'classic', timeSec);
}

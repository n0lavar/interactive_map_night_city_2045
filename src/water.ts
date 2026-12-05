import { cellSize, rows } from '../data/water-mask.json';

export function isWater([x, y]: number[]) {
  const boundaries = rows[Math.floor(y / cellSize)];
  if (!boundaries) return false;
  const column = Math.floor(x / cellSize);
  let low = 0;
  let high = boundaries.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (boundaries[middle] <= column) low = middle + 1;
    else high = middle;
  }
  return low % 2 === 1;
}

export function hasLandAccess(from: number[], to: number[]) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (cellSize / 2)));
  for (let i = 0; i <= steps; i++) {
    if (isWater([from[0] + dx * i / steps, from[1] + dy * i / steps])) return false;
  }
  return true;
}

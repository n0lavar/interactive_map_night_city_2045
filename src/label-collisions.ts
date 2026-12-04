export type Bounds = { left: number; top: number; right: number; bottom: number };

export type LabelFootprint = {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  cos: number;
  sin: number;
  bounds: Bounds;
};

export function overlaps(a: Bounds, b: Bounds) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function rotatedLabel(x: number, y: number, halfWidth: number, halfHeight: number, angle: number): LabelFootprint {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const extentX = halfWidth * Math.abs(cos) + halfHeight * Math.abs(sin);
  const extentY = halfWidth * Math.abs(sin) + halfHeight * Math.abs(cos);
  return {
    x, y, halfWidth, halfHeight, cos, sin,
    bounds: { left: x - extentX, top: y - extentY, right: x + extentX, bottom: y + extentY },
  };
}

function overlapsOnAxes(a: LabelFootprint, b: LabelFootprint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const parallel = Math.abs(a.cos * b.cos + a.sin * b.sin);
  const perpendicular = Math.abs(a.cos * b.sin - a.sin * b.cos);
  return Math.abs(dx * a.cos + dy * a.sin) < a.halfWidth + b.halfWidth * parallel + b.halfHeight * perpendicular &&
    Math.abs(-dx * a.sin + dy * a.cos) < a.halfHeight + b.halfWidth * perpendicular + b.halfHeight * parallel;
}

export function labelsOverlap(a: LabelFootprint, b: LabelFootprint) {
  return overlaps(a.bounds, b.bounds) && overlapsOnAxes(a, b) && overlapsOnAxes(b, a);
}

export function labelOverlapsBounds(label: LabelFootprint, bounds: Bounds) {
  if (!overlaps(label.bounds, bounds)) return false;

  const halfWidth = (bounds.right - bounds.left) / 2;
  const halfHeight = (bounds.bottom - bounds.top) / 2;
  return overlapsOnAxes(label, {
    x: bounds.left + halfWidth, y: bounds.top + halfHeight, halfWidth, halfHeight, cos: 1, sin: 0, bounds,
  });
}

import type { Drawing, Node, Point } from "./drawing.js";

export const gapRadius = 14;

export function wireGaps(d: Drawing, names: Readonly<Record<string, string>>, line: readonly Point[], id: string) {
  const net = names[id];
  return d.junctions.filter(j => {
    if (names[j.id] === net) return false;
    const { x, y } = j.at;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!;
      if (x < Math.min(a.x, b.x) - 12 || x > Math.max(a.x, b.x) + 12 ||
          y < Math.min(a.y, b.y) - 12 || y > Math.max(a.y, b.y) + 12) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) < 12) return true;
    }
    return false;
  });
}

export function hidden(holes: readonly Node[], p: Point) {
  return holes.some(({ at }) => Math.hypot(p.x - at.x, p.y - at.y) < gapRadius);
}

// Masks hide SVG paint but leave its pointer targets live. Cut the transparent
// hit lines at the same circles, keeping the original segment index.
export function hits(line: readonly Point[], holes: readonly Node[] = []) {
  const pieces: { a: Point; b: Point; index: number }[] = [];
  for (let index = 0; index < line.length - 1; index++) {
    const a = line[index]!, b = line[index + 1]!;
    if (!holes.length) { pieces.push({ a, b, index }); continue; }
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const along = (t: number) => ({ x: a.x + t * dx / length, y: a.y + t * dy / length });
    const gaps: [number, number][] = [];
    for (const { at } of holes) {
      const x = at.x - a.x, y = at.y - a.y;
      const center = (x * dx + y * dy) / length;
      const distance = (x * dy - y * dx) / length;
      if (Math.abs(distance) >= gapRadius) continue;
      const half = Math.sqrt(gapRadius ** 2 - distance ** 2);
      if (center + half > 0 && center - half < length) gaps.push([center - half, center + half]);
    }
    let start = 0;
    for (const [lo, hi] of gaps.sort(([a], [b]) => a - b)) {
      if (lo > start) pieces.push({ a: along(start), b: along(lo), index });
      start = Math.max(start, hi);
    }
    if (start < length) pieces.push({ a: along(start), b, index });
  }
  return pieces;
}

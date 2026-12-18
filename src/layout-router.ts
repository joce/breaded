import { sides } from "./circuit.js";
import { blank, nextDrawingId, terminal, type Drawing, type Node, type Point, type SymbolPart, type Wire } from "./drawing.js";
import { symbolExtent } from "./packages.js";

type Bounds = { left: number; top: number; right: number; bottom: number };
const pitch = 20;
// Bound the quadratic pin ordering, search buffers and total search work
// independently. Exhausting any budget lets the caller try another layout.
export const MAX_LAYOUT_PINS = 1024, MAX_LAYOUT_PARTS = 512;
const maxCells = 300_000, maxVisits = 3_000_000;

/** Inclusive grid bounds covering symbolGlyph, its labels and all terminal targets. */
export function layoutBounds({ part, at: { x, y }, turn }: SymbolPart): Bounds {
  if (part.kind === "ic") {
    const half = symbolExtent(part);
    // The title rotates with the package.
    if (turn % 2) return {
      left: x - half - (turn === 3 ? 40 : 0), right: x + half + (turn === 1 ? 40 : 0),
      top: y - 100, bottom: y + 100,
    };
    return {
      left: x - 100, right: x + 100,
      top: y - half - (turn === 0 ? 40 : 0), bottom: y + half + (turn === 2 ? 40 : 0),
    };
  }
  const compact = part.kind === "resistor" && turn % 2 === 0 && part.id.length + String(part.ohms).length <= 9;
  return { left: x - 60, right: x + 60, top: y - (compact ? 40 : 60), bottom: y + (compact ? 20 : 60) };
}

// A cell occupied by one straight wire can still be crossed on the other axis.
// Both bits are set for symbols, pins, bends, junctions and completed crossings.
const horizontal = 1, vertical = 2, blocked = horizontal | vertical, tree = 4;
type Grid = {
  cells: Uint8Array;
  width: number;
  index: (p: Point) => number;
  point: (cell: number) => Point;
};

function routingGrid(symbols: readonly SymbolPart[]): Grid | undefined {
  const boxes = symbols.map(layoutBounds);
  const onGrid = (n: number) => Number.isSafeInteger(n) && n % pitch === 0;
  for (const [i, a] of boxes.entries()) {
    if (!Object.values(a).every(onGrid)) return;
    for (let j = 0; j < i; j++) {
      const b = boxes[j]!;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) return;
    }
  }
  // Leave channels around the perimeter and a solid border to stop each search.
  const margin = 24;
  const left = Math.min(...boxes.map(b => b.left)) / pitch - margin;
  const top = Math.min(...boxes.map(b => b.top)) / pitch - margin;
  const width = Math.max(...boxes.map(b => b.right)) / pitch + margin + 1 - left;
  const height = Math.max(...boxes.map(b => b.bottom)) / pitch + margin + 1 - top;
  if (width * height > maxCells) return;
  const cells = new Uint8Array(width * height);
  const index = ({ x, y }: Point) => x / pitch - left + (y / pitch - top) * width;
  const point = (cell: number) => ({ x: (cell % width + left) * pitch, y: (Math.floor(cell / width) + top) * pitch });
  cells.fill(blocked, 0, width);
  cells.fill(blocked, cells.length - width);
  for (let row = 0; row < cells.length; row += width) cells[row] = cells[row + width - 1] = blocked;
  for (const b of boxes) {
    for (let y = b.top; y <= b.bottom; y += pitch) {
      cells.fill(blocked, index({ x: b.left, y }), index({ x: b.right, y }) + 1);
    }
  }
  return { cells, width, index, point };
}

type Port = { id: string; pin: number; start: number };

// Grow from the closest pair, adding each remaining pin nearest to the tree.
// Short local nets get first choice of channels before long buses are routed.
function orderNet(ports: Port[], width: number) {
  const distance = (a: number, b: number) =>
    Math.abs(a % width - b % width) + Math.abs(Math.floor(a / width) - Math.floor(b / width));
  let first = ports[0]!, shortest = Infinity;
  for (let i = 0; i < ports.length; i++) {
    for (let j = i + 1; j < ports.length; j++) {
      const gap = distance(ports[i]!.pin, ports[j]!.pin);
      if (gap < shortest) { first = ports[i]!; shortest = gap; }
    }
  }
  const remaining = new Map(ports.map(p => [p, Infinity]));
  remaining.delete(first);
  const ordered = [first];
  let length = 0;
  while (remaining.size) {
    let best = Infinity, next = first;
    const last = ordered.at(-1)!;
    for (const [port, nearest] of remaining) {
      const gap = Math.min(nearest, distance(last.pin, port.pin));
      remaining.set(port, gap);
      if (gap < best) { best = gap; next = port; }
    }
    ordered.push(next);
    remaining.delete(next);
    length += best;
  }
  return { ordered, rank: length / Math.max(1, ports.length - 1) };
}

/** A* with separate costs for arriving horizontally and vertically at a cell.
 * Reuse the search buffers across pins and bound total work for the whole layout. */
function pathFinder({ cells, width }: Grid) {
  // The first half of each buffer holds horizontal arrivals, the second vertical.
  const size = cells.length;
  const cost = new Int32Array(2 * size), previous = new Int32Array(2 * size), seen = new Int32Array(2 * size);
  const moves = [-1, 1, -width, width];
  let search = 0, budget = maxVisits;
  return ({ pin, start }: Port, { left, right, top, bottom }: Bounds) => {
    search++;
    // Distance to the tree's bounding box is consistent: one step reduces it
    // by at most one. Integer priority buckets can thus be visited in order.
    const estimate = (cell: number) => {
      const x = cell % width, y = Math.floor(cell / width);
      return Math.max(0, left - x, x - right) + Math.max(0, top - y, y - bottom);
    };
    const queue: number[][] = [];
    function visit(state: number, price: number, parent: number) {
      if (seen[state] === search && cost[state]! <= price) return;
      seen[state] = search;
      previous[state] = parent;
      cost[state] = price;
      (queue[price + estimate(state % size)] ??= []).push(state);
    }
    visit(start + (Math.abs(pin - start) === 1 ? 0 : size), 0, -1);
    for (let priority = estimate(start); priority < queue.length; priority++) {
      const bucket = queue[priority];
      while (bucket?.length) {
        if (--budget < 0) return;
        const state = bucket.pop()!, cell = state % size;
        if (cost[state]! + estimate(cell) !== priority) continue;
        if (cells[cell] === tree) {
          const path: number[] = [];
          for (let s = state; s !== -1; s = previous[s]!) path.push(s % size);
          return path;
        }
        for (const step of moves) {
          const next = cell + step;
          const isHorizontal = Math.abs(step) === 1;
          if (cells[next]! & (isHorizontal ? horizontal : vertical)) continue;
          const bend = (state < size) !== isHorizontal;
          if (bend && cell !== start && cells[cell]) continue; // Cross straight through.
          const crossing = cells[next] === horizontal || cells[next] === vertical;
          const price = cost[state]! + 1 + (bend ? 6 : 0) + (crossing ? 4 : 0);
          visit(next + (isHorizontal ? 0 : size), price, state);
        }
      }
    }
    return undefined;
  };
}

function growTree({ cells, width }: Grid, ports: Port[], findPath: ReturnType<typeof pathFinder>) {
  const graph = new Map<number, number[]>();
  const bounds = { left: width, right: 0, top: cells.length, bottom: 0 };
  function link(a: number, b: number) {
    if (!graph.has(a)) graph.set(a, []);
    if (!graph.has(b)) graph.set(b, []);
    graph.get(a)!.push(b);
    graph.get(b)!.push(a);
  }
  function extend(cell: number) {
    const x = cell % width, y = Math.floor(cell / width);
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
    cells[cell] = tree;
  }
  for (const [i, port] of ports.entries()) {
    link(port.pin, port.start);
    if (i > 0) {
      const path = findPath(port, bounds);
      if (!path) return;
      // Walk back from the tree to the new pin's reserved outward step.
      for (let j = 1; j < path.length; j++) {
        const cell = path[j]!;
        link(path[j - 1]!, cell);
        if (cell === port.start) break;
        if (cells[cell] === 0) extend(cell);
        else cells[cell] = blocked; // A crossing cannot become a branch.
      }
    }
    extend(port.start);
  }
  return graph;
}

/** Route a placement as one tree per physical net, or decline the entire placement. */
export function routeLayout(symbols: readonly SymbolPart[], pins: Readonly<Record<string, string>>): Drawing | undefined {
  const pinCount = Object.keys(pins).length;
  if (!symbols.length) return pinCount ? undefined : blank();
  if (pinCount > MAX_LAYOUT_PINS || symbols.length > MAX_LAYOUT_PARTS) return;
  if (new Set(symbols.map(s => s.part.id)).size !== symbols.length) return;
  const grid = routingGrid(symbols);
  if (!grid) return;
  const { cells, width, index, point } = grid;
  const nets = new Map<string, Port[]>();
  let count = 0;
  for (const symbol of symbols) {
    const { part, at, turn } = symbol;
    for (const side of sides(part)) {
      const id = part.id + "." + side, strip = pins[id];
      if (!strip) return;
      count++;
      const tip = terminal(symbol, side), pin = index(tip);
      const isHorizontal = part.kind === "ic" ? turn % 2 === 0 : tip.x !== at.x;
      const start = pin + (isHorizontal ? Math.sign(tip.x - at.x) : width * Math.sign(tip.y - at.y));
      if (cells[start]) return;
      cells[start] = blocked; // Reserve the first outward step for this pin.
      if (!nets.has(strip)) nets.set(strip, []);
      nets.get(strip)!.push({ id, pin, start });
    }
  }
  if (count !== pinCount) return;

  const nextId = nextDrawingId(symbols);
  const junctions: Node[] = [], wires: Wire[] = [];
  function junction(cell: number, strip?: string) {
    const id = nextId("J");
    junctions.push({ id, at: point(cell), ...(strip ? { strip } : {}) });
    return id;
  }
  const findPath = pathFinder(grid);
  const order = Array.from(nets, ([strip, ports]) => ({ strip, ...orderNet(ports, width) }));
  for (const { strip, ordered } of order.sort((a, b) => a.rank - b.rank)) {
    const graph = growTree(grid, ordered, findPath);
    if (!graph) return;
    const labels = new Map(ordered.map(p => [p.pin, p.id]));
    if (ordered.length === 1) {
      const start = ordered[0]!.start;
      labels.set(start, junction(start, strip));
    }

    // Only pins, stubs and branch points need IDs. Collapse runs between
    // them to editable wires, emitting each undirected edge once.
    for (const [cell, neighbors] of graph) {
      if (neighbors.length > 2) labels.set(cell, junction(cell));
      if (cells[cell] === tree && neighbors.length === 2 && neighbors[0]! + neighbors[1]! === 2 * cell) {
        cells[cell] = Math.abs(neighbors[0]! - cell) === 1 ? horizontal : vertical;
      } else cells[cell] = blocked;
    }
    for (const [origin, from] of labels) {
      for (const first of graph.get(origin)!) {
        const bends: Point[] = [];
        let last = origin, cell = first;
        while (!labels.has(cell)) {
          const neighbors = graph.get(cell)!;
          const next = neighbors[0] === last ? neighbors[1]! : neighbors[0]!;
          if (last + next !== 2 * cell) bends.push(point(cell));
          last = cell;
          cell = next;
        }
        const to = labels.get(cell)!;
        if (from < to) wires.push({ id: nextId("W"), from, to, bends });
      }
    }
  }
  return { symbols, junctions, wires };
}

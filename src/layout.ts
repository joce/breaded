import { Effect } from "effect";
import ELK from "elkjs/lib/elk.bundled.js";
import type { Bench } from "./bench.js";
import { prepareConversion, preservesConnections } from "./convert.js";
import { checkDrawing, nets, path, type Drawing } from "./drawing.js";
import { placementGraph } from "./layout-graph.js";
import { layoutBounds, MAX_LAYOUT_PARTS, MAX_LAYOUT_PINS, routeLayout } from "./layout-router.js";
import { draftText, drawingFile } from "./portable.js";

// Measure runs on the 20-unit grid. Give signal crossings more weight than
// supply crossings. Penalize a large span because Fit would shrink the labels.
function score(drawing: Drawing, pins: Readonly<Record<string, string>>, rails: Set<string>) {
  const traced = nets(drawing);
  const boxes = drawing.symbols.map(layoutBounds);
  let left = Math.min(...boxes.map(b => b.left)), top = Math.min(...boxes.map(b => b.top));
  let right = Math.max(...boxes.map(b => b.right)), bottom = Math.max(...boxes.map(b => b.bottom));
  const tracks = new Map<string, boolean>();
  let total = 0;
  for (const wire of drawing.wires) {
    const supply = rails.has(pins[traced[wire.id]!]!);
    const points = path(drawing, wire);
    total += 6 * wire.bends.length;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = Math.sign(b.x - a.x) * 20, dy = Math.sign(b.y - a.y) * 20;
      const length = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 20;
      total += length;
      left = Math.min(left, b.x);
      right = Math.max(right, b.x);
      top = Math.min(top, b.y);
      bottom = Math.max(bottom, b.y);
      // The router keeps terminals, bends and junctions off all other runs.
      for (let n = 1; n < length; n++) {
        const key = (a.x + n * dx) + "," + (a.y + n * dy);
        if (tracks.has(key)) total += supply || tracks.get(key) ? 6 : 14;
        tracks.set(key, supply);
      }
    }
  }
  return total + Math.max(right - left, 1.6 * (bottom - top));
}

function choose(input: ReturnType<typeof prepareConversion>) {
  return Effect.gen(function* () {
    const { drawing, displays, pins } = input;
    const plan = placementGraph(drawing.symbols, pins, displays);
    const elk = new ELK.default({ algorithms: ["layered"] });
    let best = drawing, lowest = Infinity;
    // Compare signal flow with and without the pull of shared supplies.
    // A vertical alternative can place drivers above a wide display row.
    const candidates = [
      { direction: "RIGHT", bundle: false, includeRails: true },
      { direction: "RIGHT", bundle: true, includeRails: false },
      { direction: "DOWN", bundle: true, includeRails: true },
    ];
    for (const { direction, bundle, includeRails } of candidates) {
      const result = yield* Effect.tryPromise(() => elk.layout(plan.graph(bundle, includeRails), { layoutOptions: {
        "elk.algorithm": "layered", "elk.randomSeed": "1",
        "elk.direction": direction,
        "elk.edgeRouting": "ORTHOGONAL", "elk.layered.mergeEdges": "true",
        "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
        "elk.layered.spacing.nodeNodeBetweenLayers": "140",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "20",
        "elk.layered.spacing.edgeNodeBetweenLayers": "40",
        "elk.spacing.nodeNode": "100", "elk.spacing.edgeNode": "40", "elk.spacing.edgeEdge": "20",
      } })).pipe(Effect.orElseSucceed(() => undefined));
      if (!result) continue;
      for (const spacing of [1, 1.3, 1.65]) {
        const routed = yield* Effect.try(() => {
          const candidate = routeLayout(plan.unpack(result, spacing), pins);
          if (!candidate || !preservesConnections(candidate, pins) || !draftText(drawingFile(candidate))) return;
          return checkDrawing(candidate);
        }).pipe(Effect.orElseSucceed(() => undefined));
        if (!routed) continue;
        const cost = score(routed, pins, plan.rails);
        if (cost < lowest) { best = routed; lowest = cost; }
        // Small boards can afford to compare wider gaps too. On large
        // boards only expand a placement when the tighter route failed.
        if (drawing.symbols.length > 16) break;
      }
    }
    return best;
  });
}

/** The browser worker and CLI use this same deterministic, offline conversion. */
export function autoPlace(bench: Bench): Effect.Effect<Drawing, Error> {
  return Effect.gen(function* () {
    const input = yield* Effect.try({
      try: () => prepareConversion(bench),
      catch: cause => cause instanceof Error ? cause : new Error(String(cause)),
    });
    const { drawing, series, pins } = input;
    if (!preservesConnections(drawing, pins)) return yield* Effect.fail(new Error("Could not preserve board connections."));
    // Avoid sending unbounded graphs to the layout engine. The separate-track
    // converter is also the fallback if every candidate fails to route safely.
    if (series || drawing.symbols.length < 2 || drawing.symbols.length > MAX_LAYOUT_PARTS
      || Object.keys(pins).length > MAX_LAYOUT_PINS) return drawing;
    return yield* choose(input);
  });
}

# Tracing a breadboard

The holes in `B1.a7` through `B1.e7` share a metal strip. A probe in any
one of them reads the same voltage. The strip ends at the center gap.
`B1.f7` belongs to a separate strip that extends through `B1.j7`.
The next column has its own two strips.

Each board has 30 columns and four power rails named `top+`, `top-`,
`bottom+` and `bottom-`. Each rail has 25 contacts at columns 1–5, 7–11,
13–17, 19–23 and 25–29. A gap in this pattern leaves the metal underneath
intact. On a board with `split: true`, each rail has an electrical break
between columns 15 and 16. The signs label the rails. Applying a voltage
requires connecting a source.

## Try a continuity check

After `npm run build`, run the following in a Node.js ES module at the
repository root.

```js
import { traceBoard } from "./dist/board.js";

const layout = {
  boards: [{ id: "B1", split: true }, { id: "B2", split: false }],
  jumpers: [{ from: "B1.top+25", to: "B2.a7" }],
  packages: [{ id: "R1", kind: "leads", holes: ["B2.c7", "B2.c12"], pitch: 5 }],
};

function connected() {
  const { holes, pins } = traceBoard(layout);
  return holes["B1.top+1"] === pins["R1.a"];
}
console.log(connected()); // false
layout.jumpers.push({ from: "B1.top+15", to: "B1.top+16" });
console.log(connected()); // true
```

The new wire bridges the break. Starting at the first rail contact, the
path now goes through the bridge and the wire to board B2. There the strip
connects `a7` to the resistor lead in `c7`.

## Layout rules

- Board and package IDs must be unique and at most 64 characters. Start with an ASCII letter and
  continue with letters, digits, underscores or hyphens. Use the board ID
  and a dot before each hole name. IDs and rows are case-sensitive.
- Each hole accepts one pin or jumper end. To connect two leads, use
  different holes on the same strip. Only jumpers connect separate boards
  directly.
- A `leads` package lists two holes in pin order (`.a`, `.b`). An optional
  `pitch` fixes their straight-line distance on one board's terminal strips
  in grid units. Consecutive rows are one unit apart except e and f, which
  are three units apart. Omit pitch for flexible leads such as supply wires.
- An `npn` package has three consecutive leads at pitch 1. List the
  collector, base and emitter holes in that order. In **Wire board**,
  place the collector and emitter two columns apart. Breaded reserves
  the middle hole for the base. All three legs on one metal strip would
  short the pins together. See the [transistor exercises](semiconductors.md).
- A `dip` package has an even number of pins, at least four. List holes
  in pin order (`.1`, `.2`, …) around the gap. With the notch on the left,
  pins start on row e, advance one column at a time, then return on row f.
  A four-pin example uses `B1.e7`, `B1.e8`, `B1.f8`, `B1.f7`. Rotated 180°,
  it uses `B1.f8`, `B1.f7`, `B1.e7`, `B1.e8`. Pin pitch is always one.

[`traceBoard`](../src/board.ts) checks the complete layout before returning
two maps, one for all holes and one for package pins. Equal values mean a
conductive path through strips, rails and jumpers alone. Each net takes the
lexicographically smallest connected hole ID as its name. That name can
change when wiring changes, so store references to pins or holes for later
probing. The trace checks pin placement and occupancy only. It omits body
clearance, contact resistance and the internal behavior of components.

## Working with an editable board

After building, pipe the workbench JSON into `node dist/cli.js --bench -`.
The output includes the circuit, the simulator report and a map of every
hole and pin to its net. The [editor tests](../test/bench.test.js) include
a complete LED example. This format adds part settings and physical
positions to the connectivity-only input used by `--trace`.

Each board has an ID, a center point, a clockwise quarter-turn count and
a flag for split rails. Row j is at the top in the starting orientation,
as in First light. Resistors and supply leads are flexible. An LED or
switch spans two terminal-strip pitches. All components use one board.
Jumpers may cross between boards. Automatic routes use an empty bend list.
Manual bends are points on the workbench. A single occupied contact still
belongs to its strip even when the simulator finds no path back to power.

## Schematic copies

The converter groups component pins by their electrical connections,
including jumpers between boards. It keeps component IDs, values, polarity
and each pin's original hole. A simple loop starts at the positive supply
pin and follows the circuit around a rectangle. For larger networks,
Breaded uses [ELK.js](https://github.com/kieler/elkjs) to arrange the
components. Displays stay in board reading order. A decoder with seven
individual segment resistors sits beside its display. Dots mark explicit
junctions. Unmarked crossings stay electrically separate. Dense circuits
can still need manual rearrangement.

**Schematic copy** and `--convert` use the same placement code offline.
The browser runs it in a worker. **Cancel** leaves the previous copy
intact. If the worker is unavailable or takes over 30 seconds, Breaded
uses a row of components with one track per shared net. This simpler
layout also handles boards over 512 parts or 1,024 pins and cases where
the router cannot find a valid drawing within its search limits.

A lead alone on a strip gets a short wire to a junction with a strip
reference. The solver can then distinguish a floating connection from a
missing wire. Strip and hole annotations describe the source at the time
of conversion. They never connect otherwise separate wires. Unused strips,
empty boards and jumper-only networks have no component pins to convert.
Board positions, jumper colors and bend coordinates are omitted. Reverse
placement from schematic to board is outside scope.

Replay a saved workbench without a browser using PowerShell.

```powershell
Get-Content -Raw .\bench.json | node dist/cli.js --convert - | node dist/cli.js --schematic -
```

Compare the result with `node dist/cli.js --bench -` using the same input.
Net names can differ. Compare which pins share each net, the voltage at
each pin and the signed current through each component.

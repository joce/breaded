import { Effect } from "effect";
import { traceBoard, type BoardLayout } from "./board.js";
import { edit, emptyCircuit, type Edit } from "./circuit.js";
import type { Experiment, Project } from "./lesson.js";

export function layout(reversed: boolean): BoardLayout {
  return {
    boards: [{ id: "B1", split: false }],
    packages: [
      { id: "V1", kind: "leads", holes: ["B1.top+5", "B1.top-2"] },
      { id: "S1", kind: "leads", holes: ["B1.g7", "B1.g9"], pitch: 2 },
      { id: "R1", kind: "leads", holes: ["B1.c9", "B1.c17"], pitch: 8 },
      { id: "D1", kind: "leads", holes: reversed ? ["B1.g25", "B1.g23"] : ["B1.g23", "B1.g25"], pitch: 2 },
    ],
    jumpers: [
      { from: "B1.top+7", to: "B1.i7" },
      { from: "B1.f9", to: "B1.d9" },
      { from: "B1.e17", to: "B1.h17" },
      { from: "B1.i17", to: "B1.i23" },
      { from: "B1.j25", to: "B1.top-25" },
    ],
  };
}

// Retain First light's public net names while deriving every connection from the board.
function wiring(reversed: boolean) {
  const { holes, pins } = traceBoard(layout(reversed));
  const names = new Map([
    [pins["V1.a"]!, "p"], [pins["V1.b"]!, "0"], [pins["S1.b"]!, "s"], [pins["R1.b"]!, "a"],
  ]);
  const name = (net: string) => names.get(net) ?? net;
  const commands: Edit[] = Object.entries(pins).map(([pin, net]) => ({ _tag: "Wire", pin, net: name(net) }));
  return { commands, holes: Object.fromEntries(Object.entries(holes).map(([id, net]) => [id, name(net)])) };
}

const forward = wiring(false);
const backward = wiring(true);

export function holeNets(reversed: boolean): Readonly<Record<string, string>> {
  return (reversed ? backward : forward).holes;
}

/** A probe has infinite impedance and reads relative to the negative supply. */
export function probe(reading: Experiment, hole: string) {
  const holes = holeNets(reading.project.reversed);
  if (!Object.hasOwn(holes, hole)) throw new Error("Unknown contact " + hole);
  const net = holes[hole]!;
  const contacts = Object.keys(holes).filter(id => holes[id] === net);
  const pins = reading.parts.flatMap(part =>
    (["a", "b"] as const).filter(pin => part[pin] === net).map(pin => part.id + "." + pin));
  return { hole, net, contacts, pins, volts: reading.volts[net] ?? null };
}

export const forwardDrop = 2;

export function buildLesson({ volts, closed, ohms, reversed }: Project) {
  const commands: Edit[] = [
    { _tag: "Place", part: { id: "V1", kind: "source", volts } },
    { _tag: "Place", part: { id: "S1", kind: "switch", closed } },
    { _tag: "Place", part: { id: "R1", kind: "resistor", ohms } },
    { _tag: "Place", part: { id: "D1", kind: "led", drop: forwardDrop } },
    ...(reversed ? backward : forward).commands,
  ];
  return Effect.runSync(edit(emptyCircuit(), commands));
}

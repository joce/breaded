import * as Schema from "effect/Schema";
import type { Circuit, Device } from "./circuit.js";
import { Id } from "./identity.js";
import type { Pin } from "./library.js";

const terminals = { id: Id, a: Id, b: Id };
const Branch = Schema.Union([
  Schema.Struct({ ...terminals, kind: Schema.Literal("resistor"), ohms: Schema.Finite }),
  Schema.Struct({ ...terminals, kind: Schema.Literal("capacitor"), farads: Schema.Finite, initial: Schema.Finite }),
  Schema.Struct({ ...terminals, kind: Schema.Literal("inductor"), henries: Schema.Finite }),
]);
export const Network = Schema.Struct({
  kind: Schema.Literal("network"), version: Schema.Literal(1),
  nodes: Schema.Array(Id), branches: Schema.Array(Branch),
});

export function checkNetwork(id: string, pins: readonly (typeof Pin.Type)[], model: typeof Network.Type): void {
  const { nodes, branches } = model;
  if (!branches.length || branches.length > 32) throw new Error(`${id} needs 1 to 32 passive branches.`);
  if (pins.some(p => p.number > 60)) throw new Error(`${id} needs package pin numbers from 1 to 60.`);
  if (pins.some(p => p.role === "power") || pins.filter(p => p.role === "ground").length > 1) {
    throw new Error(`${id} is passive. Use input and output pins and at most one ground pin.`);
  }
  const neighbors = new Map<string, string[]>();
  for (const name of [...pins.map(p => p.name), ...nodes]) {
    if (neighbors.has(name)) throw new Error(`${id} has duplicate pin or node name ${name}.`);
    neighbors.set(name, []);
  }
  const seen = new Set<string>();
  for (const branch of branches) {
    const { id: name, a, b } = branch;
    if (seen.has(name)) throw new Error(`${id} has duplicate branch ID ${name}.`);
    seen.add(name);
    const label = `${id} branch ${name}`;
    for (const end of [a, b]) {
      if (!neighbors.has(end)) throw new Error(`${label} refers to unknown pin or node ${end}.`);
    }
    if (a === b) throw new Error(`${label} connects both ends to ${a}. Choose two different nodes.`);
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
    if (branch.kind === "resistor" && !(branch.ohms >= 1 && branch.ohms <= 1e9)) {
      throw new Error(`${label} needs a resistance from 1 Ω to 1 GΩ.`);
    }
    if (branch.kind === "capacitor") {
      if (!(branch.farads >= 1e-12 && branch.farads <= 1)) {
        throw new Error(`${label} needs a capacitance from 1 pF to 1 F.`);
      }
      if (!(Math.abs(branch.initial) <= 1000)) throw new Error(`${label} needs an initial voltage within ±1000 V.`);
    }
    if (branch.kind === "inductor" && !(branch.henries >= 1e-9 && branch.henries <= 100)) {
      throw new Error(`${label} needs an inductance from 1 nH to 100 H.`);
    }
  }

  // A passive loop is valid. Every pin and private node must be in the same component.
  const connected = new Set([pins[0]!.name]);
  for (const node of connected) {
    for (const other of neighbors.get(node)!) connected.add(other);
  }
  for (const [name, links] of neighbors) {
    if (!links.length) throw new Error(`${id} has unused pin or node ${name}.`);
    if (!connected.has(name)) throw new Error(`${id} has a disconnected network at ${name}.`);
  }
}

/** Compile a solver-only copy. ":" and "@" are reserved outside saved IDs and nets. */
export function expandNetworks(circuit: Circuit): Circuit {
  const parts: Device[] = [];
  let connections: Record<string, string> | undefined;
  for (const part of circuit.parts) {
    if (part.kind !== "ic" || typeof part.chip === "string" || part.chip.model.kind !== "network") {
      parts.push(part);
      continue;
    }
    connections ??= { ...circuit.connections };
    const nets = new Map<string, string>();
    for (const { number, name } of part.chip.pins) {
      const pin = part.id + "." + number;
      connections[pin] ??= "@" + pin;
      nets.set(name, connections[pin]);
    }
    const prefix = part.id + ":";
    for (const node of part.chip.model.nodes) nets.set(node, "@" + prefix + node);
    for (const { id, a, b, ...device } of part.chip.model.branches) {
      const key = prefix + id;
      parts.push({ id: key, ...device });
      connections[key + ".a"] = nets.get(a)!;
      connections[key + ".b"] = nets.get(b)!;
    }
  }
  return connections ? { ...circuit, parts, connections } : circuit;
}

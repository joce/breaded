import type { Circuit } from "./circuit.js";
import { wiring } from "./digital.js";
import { advancePair } from "./pair.js";
import { isMemory } from "./memory.js";
import { expandNetworks } from "./network.js";
import { packagePins, type IC } from "./packages.js";

export const invalidClockTime = "Set a 24-hour time in HH:MM:SS format, from 00:00:00 through 23:59:59.";

// Keep the controls available while the learner repairs a wire.
export function isClock({ parts }: Circuit): boolean {
  let sixties = 0, hours = 0;
  for (const part of parts) if (part.kind === "ic") {
    if (part.chip === "COUNT60") sixties++;
    if (part.chip === "COUNT24") hours++;
  }
  return sixties === 2 && hours === 1;
}

function clockChain(circuit: Circuit) {
  if (!isClock(circuit)) throw new Error("Use two COUNT60 counters and one COUNT24 for the clock.");
  const { net } = wiring(circuit);
  const sources = circuit.parts.filter(p => p.kind === "source");
  const supply = sources.find(p => !p.pulse && !p.generator), pulse = sources.find(p => p.pulse);
  if (sources.length !== 2 || !supply || supply.volts < 4.75 || supply.volts > 5.25) {
    throw new Error("Use one steady 5 V supply and one 1 Hz pulse source for the clock.");
  }
  if (!pulse?.pulse || pulse.pulse.period !== 1 || pulse.pulse.low !== 0 || pulse.volts !== 5 ||
      Math.round(pulse.pulse.duty * 1e9) < 1 || Math.round(pulse.pulse.duty * 1e9) >= 1e9) {
    throw new Error("Use a 1 Hz pulse from 0 to 5 V with at least 1 ns in each phase.");
  }
  const ground = net(supply.id + ".b"), power = net(supply.id + ".a");
  if (net(pulse.id + ".b") !== ground) {
    throw new Error(`Connect ${pulse.id}.b and ${supply.id}.b to the same ground.`);
  }

  // Count edges in bulk only on directly driven nets with no second driver.
  const drivers = new Map<string, string>();
  function drive(pin: string) {
    const node = net(pin), other = drivers.get(node);
    if (other) throw new Error(`Separate ${other} and ${pin}. Both drive the same net.`);
    drivers.set(node, pin);
  }
  const base = pulse.id + ".a";
  drive(base);
  drive(supply.id + ".a");
  drive(supply.id + ".b");
  const chips = circuit.parts.filter(p => p.kind === "ic");
  for (const chip of chips) for (const pin of packagePins(chip)) {
    const terminal = (n: number) => net(chip.id + "." + n);
    if (chip.chip === "74LS173A" && (terminal(1) === power || terminal(2) === power)) continue;
    if (chip.chip === "74LS245" && (terminal(19) === power || terminal(1) === (pin.number < 10 ? power : ground))) continue;
    if (isMemory(chip.chip) && (terminal(9) === power || terminal(10) === power || terminal(11) === ground)) continue;
    if (pin.role === "output" || pin.role === "io") drive(chip.id + "." + pin.number);
  }

  // A missing time-base jumper can still leave a unique carry chain.
  // Never guess the order from IDs, array positions or the current time.
  const hours = chips.find(p => p.chip === "COUNT24")!;
  const sixties = chips.filter(p => p.chip === "COUNT60");
  const clock = (p: IC) => net(p.id + ".1");
  const carry = (p: IC) => net(p.id + ".4");
  const driven = sixties.filter(p => clock(p) === net(base));
  const candidates = driven.length ? driven : sixties.filter((s, i) => {
    const m = sixties[1 - i]!;
    return clock(m) === carry(s) || clock(hours) === carry(m);
  });
  if (candidates.length !== 1) {
    throw new Error(`Connect ${base} to CLK (pin 1) of just the seconds COUNT60 to identify the stages.`);
  }
  const seconds = candidates[0]!, minutes = sixties.find(p => p !== seconds)!;
  return { net, power, ground, drivers, base, stages: [seconds, minutes, hours] };
}

/** Whole-second snapshots of the wired 24-hour clock. The absolute set
 * loads the registers first. Use logicTrace for propagation within a tick. */
export function advanceClock(circuit: Circuit, ticks: number, set?: string) {
  if (!Number.isInteger(ticks) || ticks < 0 || ticks > 1e9) {
    throw new Error("Choose a whole number of ticks from 0 through 1,000,000,000.");
  }
  if (set !== undefined && (typeof set !== "string" || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(set))) {
    throw new Error(invalidClockTime);
  }
  const values = set?.split(":").reverse().map(Number);
  circuit = expandNetworks(circuit);
  const { net, power, ground, drivers, base, stages } = clockChain(circuit);
  const warnings: string[] = [];
  const counts: Record<string, number> = {};
  const carries: Record<string, boolean> = {};
  let edges = ticks, driver = base;
  for (const [i, { id, chip, preset, carry }] of stages.entries()) {
    const pin = (n: number) => net(id + "." + n);
    if (pin(14) !== power || pin(7) !== ground) {
      throw new Error(`Connect ${id}.14 (VCC) to the steady 5 V supply and ${id}.7 (GND) to ground.`);
    }
    const rail = (name: string) => name === power || name === ground;
    if (!rail(pin(2)) || !rail(pin(3))) {
      throw new Error(`Wire ${id}.2 (RESET) and ${id}.3 (EN) directly to 5 V or ground.`);
    }
    if (pin(1) !== net(driver)) {
      const from = driver === base ? "1 Hz" : "CARRY";
      const message = `Connect ${driver} (${from}) to ${id}.1 (CLK).`;
      const other = drivers.get(pin(1));
      if (other && !rail(pin(1))) throw new Error(`Disconnect ${other} from ${id}.1. ${message}`);
      const load = circuit.parts.find(p => p.kind !== "ic" && p.kind !== "switch" &&
        (net(p.id + ".a") === pin(1) || net(p.id + ".b") === pin(1)));
      if (!rail(pin(1)) && load) throw new Error(`Disconnect ${load.id} from ${id}.1. ${message}`);
      warnings.push(`${id} receives no clock edges. ${message}`);
      edges = 0;
    }
    const reset = pin(2) === power, enabled = pin(3) === power;
    if (reset) warnings.push(`${id}.2 (RESET) is high. Ground it to release the counter from zero.`);
    else if (!enabled) warnings.push(`${id}.3 (EN) is low. Connect it to 5 V to resume counting.`);
    const initial = reset ? 0 : values?.[i] ?? preset ?? 0;
    const next = advancePair(chip === "COUNT24" ? 24 : 60, initial, enabled && !reset ? edges : 0);
    counts[id] = next.count;
    // The pulse lasts one input cycle. An hour carry can stay high for
    // 3,600 seconds, including across a pause, export or schematic copy.
    carries[id] = !reset && (edges ? enabled && next.count === 0 : !values && !!carry);
    edges = next.carries;
    driver = id + ".4";
  }
  const time = stages.toReversed().map(p => String(counts[p.id]).padStart(2, "0")).join(":");
  return { time, counts, carries, warnings };
}

import type { Diagnostic } from "./circuit.js";
import type { Part } from "./dc.js";
import type { Gate, Level } from "./logic.js";
import { commonAnode, displaySize, isDecoder, isDisplay, packagePins, type DisplaySize, type IC } from "./packages.js";

// a is the top bar. Continue clockwise through f, then g in the middle.
const patterns = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
const hexPatterns = [...patterns, "abcefg", "cdefg", "adef", "bcdeg", "adefg", "aefg"];
export function hexDigit(lit: string) {
  const n = hexPatterns.indexOf(lit.replace("p", ""));
  return n < 0 ? "?" : n.toString(16).toUpperCase();
}
export function decoderGates(id: string, net: (pin: string) => string, anode: boolean, hex = false): Gate[] {
  const digits = hex ? hexPatterns : patterns;
  const inputs = [1, 2, 3, 4].map(number => net(id + "." + number));
  return [..."abcdefg"].map((letter, index) => {
    const pin = id + "." + (15 - index);
    return {
      pin, net: net(pin), inputs, rise: 10, fall: 10,
      evaluate: bits => {
        if (bits.some(b => b !== "0" && b !== "1")) return "X";
        const value = bits.reduce((total, bit, n) => total + (Number(bit) << n), 0);
        return (digits[value]?.includes(letter) ?? false) !== anode ? "1" : "0";
      },
    };
  });
}

type Contact = { pin: string; letter: string; drive?: string; on?: (level: Level, time: number) => boolean };
export type Screen = {
  size: DisplaySize;
  id: string; anode: boolean; common: string; enabled: boolean; contacts: Contact[]; hex: boolean;
};
export const segmentDrop = 2;
export const decoderLimit = 0.010;

// Each segment has its own series resistor. Follow its far terminal to a
// driver. This keeps the physical wiring authoritative even if the learner
// swaps two wires, disconnects a segment or uses individual logic inputs.
export function connectDisplays(
  chips: readonly IC[], net: (pin: string) => string, components: readonly Part[],
  ground: string | undefined, diagnostics: Diagnostic[],
): Screen[] {
  const displays = chips.flatMap(p => isDisplay(p.chip) ? [{ ...p, size: displaySize(p.chip) }] : []);
  if (!displays.length) return [];
  const drivers = new Map<string, IC | Extract<Part, { kind: "source" }> | "ground">();
  if (ground) drivers.set(ground, "ground");
  const power = new Map<string, number>();
  const conflicting = new Set<string>();
  for (const p of components) {
    if (p.kind !== "source") continue;
    if (drivers.has(p.a)) conflicting.add(p.a);
    drivers.set(p.a, p);
    if (!p.pulse && p.volts >= 4.75 && p.volts <= 5.25) power.set(p.a, p.volts);
  }
  const connected = new Map<string, number>();
  for (const part of chips) for (const pin of packagePins(part)) {
    const name = net(part.id + "." + pin.number);
    if ((pin.role === "io" || pin.role === "output") && !drivers.has(name)) drivers.set(name, part);
    if (pin.role === "segment") connected.set(name, (connected.get(name) ?? 0) + 1);
  }
  return displays.map(part => {
    const { id } = part;
    const anode = commonAnode(part.chip);
    const common = net(id + ".3");
    const enabled = !conflicting.has(common) && (anode ? power.has(common) : common === ground);
    if (!enabled) diagnostics.push({ code: "MissingPower", part: id, pin: id + ".3",
      message: `Connect ${id} common pin 3 or 8 to ${anode ? "5 V (common anode)" : "ground (common cathode)"}.` });
    const contacts: Contact[] = [];
    let hex = false;
    for (const { name, number, role } of packagePins(part)) {
      if (role !== "segment") continue;
      const pin = id + "." + number;
      const node = net(pin);
      const contact: Contact = { pin, letter: name === "DP" ? "p" : name };
      contacts.push(contact);
      const links = components.filter(p => p.a === node || p.b === node);
      const r = links[0];
      if (!links.length && !drivers.has(node)) continue; // An unused LED stays dark.
      if (drivers.has(node) || connected.get(node) !== 1 || links.length !== 1 || !r || r.kind !== "resistor") {
        diagnostics.push({ code: "Unsupported", part: id, pin, net: node,
          message: `Give ${pin} (${name}) its own series resistor. Try 330 Ω between the driver and this pin.` });
        continue;
      }
      const drive = r.a === node ? r.b : r.a;
      const driver = drivers.get(drive);
      if (!driver) {
        if (components.some(p => p !== r && (p.a === drive || p.b === drive))) {
          diagnostics.push({ code: "Unsupported", part: id, pin, net: drive,
            message: `Connect ${r.id} directly to a driver or supply. ${pin} supports a single series resistor.` });
        }
        continue;
      }
      contact.drive = drive;
      // The meter has already rejected parallel supplies. Choosing the
      // voltage of the last one here would make light depend on file order.
      if (conflicting.has(drive)) continue;
      const decoder = driver !== "ground" && driver.kind === "ic" && isDecoder(driver.chip) ? driver : undefined;
      if (decoder?.chip === "HEX-CC") hex = true;
      if (decoder && (decoder.chip === "BCD-CA") !== anode) {
        diagnostics.push({ code: "Unsupported", part: id, pin, net: drive,
          message: `${decoder.id} has the opposite polarity for ${pin}. Use a ${anode ? "BCD-CA" : "BCD-CC"} decoder.` });
      }
      const difference = (v: number) => anode ? (power.get(common) ?? 0) - v : v;
      // LED conduction depends on forward voltage. A TTL bit alone
      // cannot distinguish two sources on the same side of a threshold.
      let volts: number;
      if (driver === "ground") {
        volts = difference(0);
        contact.on = bit => bit === "0" && volts > segmentDrop;
      } else if (driver.kind === "source") {
        const { pulse } = driver;
        const period = pulse ? Math.round(pulse.period * 1e9) : 0;
        const high = pulse ? Math.round(pulse.period * pulse.duty * 1e9) : 0;
        contact.on = (_, time) => difference(pulse && time % period >= high ? pulse.low : driver.volts) > segmentDrop;
        volts = Math.max(difference(driver.volts), difference(pulse?.low ?? driver.volts));
      } else {
        const high = decoder ? power.get(net(decoder.id + ".16")) ?? 0 : 3.4;
        const low = decoder ? 0 : 0.35;
        contact.on = bit => bit === "1" ? difference(high) > segmentDrop : bit === "0" && difference(low) > segmentDrop;
        volts = Math.max(difference(high), difference(low));
      }
      if (enabled && (volts - segmentDrop) / r.ohms > decoderLimit + 1e-12) {
        diagnostics.push({ code: "Overcurrent", part: r.id, pin, net: node,
          message: `${r.id} could let ${pin} exceed 10 mA. Increase its resistance to at least ${Math.ceil((volts - segmentDrop) / decoderLimit)} Ω.` });
      }
    }
    contacts.sort((a, b) => a.letter.localeCompare(b.letter));
    return { id, anode, enabled, common, contacts, hex, size: part.size };
  });
}

export function illuminated(screen: Screen, levels: Record<string, Level>, pins: Record<string, Level>, time = 0) {
  let lit = "";
  const read = (name: string) => Object.hasOwn(levels, name) ? levels[name]! : "Z";
  const common = read(screen.common);
  pins[screen.id + ".3"] = pins[screen.id + ".8"] = common;
  for (const { drive, pin, letter, on } of screen.contacts) {
    const signal = drive ? read(drive) : "Z";
    pins[pin] = signal;
    if (screen.enabled && common === (screen.anode ? "1" : "0") && on?.(signal, time)) {
      lit += letter;
    }
  }
  // A digit needs both halves of every split bar. Never infer a full
  // stroke from a single powered half or discard a lit diagonal.
  let bars = lit.replace("p", "");
  const halves = screen.size === 16 ? ["gj", "ao", "dq"] : screen.size === 14 ? ["gj"] : [];
  for (const pair of halves) {
    if (bars.includes(pair[0]!) !== bars.includes(pair[1]!)) bars = "";
    bars = bars.replace(pair[1]!, "");
  }
  const index = patterns.indexOf(bars);
  const letter = screen.hex ? hexDigit(bars) : "?";
  return { lit, digit: index < 0 ? null : index, ...(letter !== "?" && { hex: letter }),
    ...(screen.size !== 7 && { size: screen.size }) };
}

import type { Cell, Gate, Level } from "./logic.js";

export type MemoryKind = "RAM16" | "EEPROM256";
export const isMemory = (chip: unknown): chip is MemoryKind => chip === "RAM16" || chip === "EEPROM256";

export function capacity(kind: MemoryKind): number {
  if (!isMemory(kind)) throw new Error("Choose RAM16 or EEPROM256.");
  return kind === "RAM16" ? 16 : 256;
}

const hexByte = (byte: number) => byte.toString(16).toUpperCase().padStart(2, "0");

/** Saved images are dense hex strings, lowest address first. */
export function memoryImage(kind: MemoryKind, image?: string): string {
  const size = capacity(kind);
  if (image === undefined) return (kind === "RAM16" ? "00" : "FF").repeat(size);
  if (typeof image !== "string" || image.length !== 2 * size || !/^[0-9a-f]+$/i.test(image)) {
    throw new Error(kind + " needs exactly " + size + " bytes (" + 2 * size + " hex digits).");
  }
  return image.toUpperCase();
}

export function parseHex(kind: MemoryKind, text: string): string {
  if (typeof text !== "string" || !/^(?:[0-9a-f]{2}\s*)+$/i.test(text.trim())) {
    throw new Error("Use pairs of hex digits. Spaces and line breaks can separate bytes.");
  }
  return memoryImage(kind, text.replace(/\s+/g, ""));
}

export function fromBinary(kind: MemoryKind, data: Uint8Array): string {
  const size = capacity(kind);
  if (!(data instanceof Uint8Array) || data.length !== size) {
    throw new Error(kind + " needs exactly " + size + " bytes.");
  }
  return Array.from(data, hexByte).join("");
}

export function toBinary(kind: MemoryKind, image?: string): Uint8Array {
  const hex = memoryImage(kind, image);
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));
}

export function setByte(kind: MemoryKind, image: string | undefined, address: number, byte: number): string {
  const size = capacity(kind);
  if (!Number.isInteger(address) || address < 0 || address >= size) {
    throw new Error("Choose an address from 0 to " + (size - 1) + ".");
  }
  if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new Error("Use a byte from 00 through FF.");
  const hex = memoryImage(kind, image);
  return hex.slice(0, 2 * address) + hexByte(byte) + hex.slice(2 * address + 2);
}

const dataPins = [20, 19, 18, 17, 16, 15, 14, 13]; // D0 first
const output = 2;
const storage = output + dataPins.length;
const released: Level[] = dataPins.map(() => "Z");
const unknown: Level[] = dataPins.map(() => "X");

function value(bits: readonly Level[]) {
  if (bits.some(b => b !== "0" && b !== "1")) return undefined;
  return bits.reduce((word, bit, i) => word | (Number(bit) << i), 0);
}

/** Teaching DIP. State holds /WE, a rejected-write flag, eight requested
 * output levels, then every stored byte LSB first. Only the simulator
 * owns the sampled state. Reusing the gates restarts from the same image. */
export function memoryGates(id: string, kind: MemoryKind, net: (pin: string) => string, image?: string): Gate[] {
  const pin = (n: number) => id + "." + n;
  const start = toBinary(kind, image);
  const initial: Level[] = ["X", "0", ...released];
  for (const byte of start) for (let i = 0; i < 8; i++) initial.push(byte & (1 << i) ? "1" : "0");
  const addressPins = kind === "RAM16" ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7, 8];
  const inputs = [9, 10, 11, 21, ...dataPins, ...addressPins].map(n => net(pin(n)));
  const cell: Cell = {
    sample(previous, levels) {
      const state = previous ?? initial;
      const cs = levels[0]!, oe = levels[1]!, we = levels[2]!, wp = levels[3]!;
      const address = value(levels.slice(4 + dataPins.length));
      const write = state[0] === "0" && we === "1" && cs === "0" && oe === "1" && wp === "0";
      let drive = unknown;
      if (cs === "1" || oe === "1" || we === "0") drive = released;
      else if (cs === "0" && oe === "0" && we === "1" && address !== undefined) {
        const offset = storage + address * 8;
        drive = state.slice(offset, offset + 8);
      }
      // Unrelated bus events need no copy of the whole memory.
      if (!write && state[0] === we && drive.every((bit, i) => bit === state[output + i])) return state;
      const next = state.slice();
      next[0] = we;
      next.splice(output, 8, ...drive);
      if (write) {
        const data = levels.slice(4, 4 + dataPins.length);
        if (address === undefined || value(data) === undefined) next[1] = "1";
        else next.splice(storage + address * 8, 8, ...data);
      }
      return next;
    },
    snapshot(state) {
      let image = "";
      for (let i = storage; i < state.length; i += 8) image += hexByte(value(state.slice(i, i + 8))!);
      return { id, image, invalid: state[1] === "1" };
    },
  };
  return dataPins.map((n, i) => ({
    pin: pin(n), net: net(pin(n)), inputs, cell, triState: true, rise: 20, fall: 20,
    evaluate: state => state[output + i]!,
  }));
}

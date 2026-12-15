import type { Cell, Gate, Level } from "./logic.js";

type Chip = "74LS173A" | "74LS245" | "74LS283";
const bit = (v: Level): Level => v === "Z" ? "X" : v;
const enabled = (a: Level, b: Level): Level =>
  a === "1" || b === "1" ? "0" : a === "0" && b === "0" ? "1" : "X";

// CLK, clock established, output enable, then the four stored bits.
// Output control never changes the stored word, even during a load.
const sampleRegister: Cell["sample"] = (previous, inputs) => {
  const clock = bit(inputs[0]!), clear = inputs[1]!;
  const load = enabled(inputs[2]!, inputs[3]!);
  const output = enabled(inputs[4]!, inputs[5]!);
  const started = previous?.[1] === "1" || clock !== "X";
  const next = (word: readonly Level[]): Level[] => [clock, started ? "1" : "0", output, ...word];
  if (clear === "1") return next(["0", "0", "0", "0"]);
  if (clear !== "0") return next(["X", "X", "X", "X"]);
  if (!previous) return next(["0", "0", "0", "0"]);
  const last = previous[0];
  // A delayed initial clock sets the baseline. A later unknown clock
  // can conceal an edge, including when load becomes active mid-gap.
  if (load !== "0" && previous[1] === "1" && (clock === "X" || (last === "X" && clock === "1"))) {
    return next(["X", "X", "X", "X"]);
  }
  if (load === "0" || last !== "0" || clock !== "1") return next(previous.slice(3));
  return next(load === "1" ? inputs.slice(6).map(bit) : ["X", "X", "X", "X"]);
};

// Inputs are C0 and successive pairs A1, B1, A2, B2, ... in increasing
// significance. Two known matching bits determine the next carry even
// when the third bit is unknown.
function add(values: readonly Level[], output: number): Level {
  let carry = bit(values[0]!);
  for (let i = 0; i < 4; i++) {
    const a = bit(values[1 + 2 * i]!), b = bit(values[2 + 2 * i]!);
    if (i === output) {
      if (a === "X" || b === "X" || carry === "X") return "X";
      return a === b ? carry : carry === "1" ? "0" : "1";
    }
    carry = a === b ? a : a === carry || b === carry ? carry : "X";
  }
  return carry;
}

/** DIP pin numbers. Delays are fixed teaching approximations in ns. */
export function dataGates(id: string, chip: Chip, net: (pin: string) => string): Gate[] {
  const pin = (n: number) => id + "." + n;
  const wire = (n: number) => net(pin(n));
  if (chip === "74LS173A") {
    const inputs = [7, 15, 9, 10, 1, 2, 14, 13, 12, 11].map(wire);
    // Each package needs its own identity in the simulator's cell map.
    const cell = { sample: sampleRegister };
    return [3, 4, 5, 6].map(n => ({
      pin: pin(n), net: wire(n), inputs, cell, triState: true, rise: 18, fall: 18,
      evaluate: state => state[2] === "0" ? "Z" : state[2] === "1" ? state[n]! : "X",
    }));
  }
  if (chip === "74LS245") {
    // Only one side may drive at a time. The listening side releases its
    // own driver so a different device can supply the resolved input bit.
    function port(n: number, source: number, direction: "0" | "1"): Gate {
      return {
        pin: pin(n), net: wire(n), inputs: [19, 1, source].map(wire), triState: true, rise: 8, fall: 8,
        evaluate(values) {
          const oe = values[0]!, dir = bit(values[1]!);
          if (oe === "1" || (dir !== "X" && dir !== direction)) return "Z";
          return oe === "0" && dir === direction ? bit(values[2]!) : "X";
        },
      };
    }
    return Array.from({ length: 8 }, (_, i) =>
      [port(2 + i, 18 - i, "0"), port(18 - i, 2 + i, "1")]).flat();
  }
  const inputs = [7, 5, 6, 3, 2, 14, 15, 12, 11].map(wire);
  return [4, 1, 13, 10, 9].map((n, i) => ({
    pin: pin(n), net: wire(n), inputs: inputs.slice(0, 3 + i * 2), rise: 16, fall: 16,
    evaluate: values => add(values, i),
  }));
}

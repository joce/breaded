// Logical connections for the editable computer project. Each name is a
// real net, including clocks, control lines and the two sides of a buffer.
const high = "VCC", low = "GND";
const zeros = n => Array(n).fill(low);
const bits = (name, width = 8, start = 0) => Array.from({ length: width }, (_, i) => name + (i + start));
const dip = (id, chip, pins, image) => ({
  part: { id, kind: "ic", chip, ...(image && { image }) },
  pins: Object.fromEntries(pins.flatMap((net, i) => net ? [[i + 1, net]] : [])),
});
const source = (id, a, pulse) => ({
  part: { id, kind: "source", volts: 5, ...(pulse && { pulse }) }, pins: { a, b: low },
});
const register = (id, data, q, load, clock = "CLK") =>
  dip(id, "74LS173A", [low, low, ...q, clock, low, load, low, ...data.toReversed(), low, high]);
const pair = (id, source, load, clock) => [0, 4].map(start =>
  register(id + (start ? "H" : "L"), bits(source, 4, start), bits(id, 4, start), load, clock));
const add = (id, a, b, s, cin, cout) =>
  dip(id, "74LS283", [s[1], b[1], a[1], s[0], a[0], b[0], cin, low,
    cout, s[3], b[3], a[3], s[2], a[2], b[2], high]);
const buffer = (id, input, output, enable) =>
  dip(id, "74LS245", [high, ...bits(input), low, ...bits(output).reverse(), enable, high]);
const rom = (id, addr, data, image) =>
  dip(id, "EEPROM256", [...addr, ...zeros(4), low, low, high, low, ...data.toReversed(), high, null, null, high], image);
const module = (name, ...parts) => ({ name, parts });
const digits = (name, offset) => {
  const lines = [..."abcdefg"].map(letter => name + letter);
  const [a, b, c, d, e, f, g] = lines;
  const led = net => net + "Led";
  return module(name,
    dip(name + "Decode", "HEX-CC", [...bits("Out", 4, offset), null, null, null, low, ...lines.toReversed(), high]),
    dip(name + "Digit", "SEG7-CC", [led(e), led(d), low, led(c), null, led(b), led(a), null, led(f), led(g)]),
    ...lines.map(net => ({ part: { id: name[0] + net.at(-1), kind: "resistor", ohms: 330 }, pins: { a: net, b: led(net) } })),
  );
};

// D0 stops the PC. D1–D3 load A, B, Out when low. D4–D5 enable
// the operand and sum drivers when low. D6 requests a memory write.
// The unused D7 is left open. Every other opcode acts as NOP.
const controls = ["Stop", "LoadA", "LoadB", "LoadOut", "PassB", "PassSum", "Store", null];
const microcode = Array.from({ length: 256 }, (_, op) => {
  const control = [op === 15, op !== 1 && op !== 2, op !== 1 && op !== 2, op !== 4, op === 2, op !== 2, op === 3];
  const byte = control.reduce((n, flag, bit) => n + (Number(flag) << bit), 0);
  return byte.toString(16).padStart(2, "0").toUpperCase();
}).join("");

export const modules = [
  module("Timing", source("V1", high), source("Clock", "CLK", { low: 0, duty: 0.5, period: 1e-6 }),
    dip("TimingGates", "74LS00", ["CLK", "CLK", "Inv", "Inv", "Store", "WE", low,
      null, low, low, null, low, low, high])),
  module("Fetch", register("PC", bits("Next", 4), bits("PC", 4), "Stop"),
    add("Inc", bits("PC", 4), zeros(4), bits("Next", 4), high, null)),
  module("Code", rom("Program", bits("PC", 4), bits("IR"), "10213240122340F0" + "FF".repeat(248))),
  module("Decode", rom("Control", bits("IR", 4, 4), controls, microcode)),
  module("Storage",
    dip("RAM", "RAM16", [...bits("IR", 4), null, null, null, null, low, "Store", "WE", low,
      ...bits("Data").reverse(), low, null, null, high], "0E0E000E" + "00".repeat(12)),
    buffer("Write", "A", "Data", "WE")),
  module("Operand", ...pair("B", "Data", "LoadB", "Inv")),
  module("Arithmetic",
    add("AddL", bits("A", 4), bits("B", 4), bits("Sum", 4), low, "Carry"),
    add("AddH", bits("A", 4, 4), bits("B", 4, 4), bits("Sum", 4, 4), "Carry", null)),
  module("DataBus", buffer("Pass", "B", "Bus", "PassB"), buffer("Sum", "Sum", "Bus", "PassSum")),
  module("Accumulator", ...pair("A", "Bus", "LoadA")),
  module("Output", ...pair("Out", "A", "LoadOut")),
  digits("Upper", 4),
  digits("Lower", 0),
];

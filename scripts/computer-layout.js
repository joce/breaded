// Build after TypeScript compilation with node scripts/computer-layout.js --write.
// --check compares the fixture to the design, including every unconnected pin.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Effect } from "effect";
import { checkBench, compileBench, holePosition, mountDip, occupiedHoles } from "../dist/bench.js";
import { boardFile, readBoard } from "../dist/portable.js";
import { modules } from "./computer-design.js";

// Related ports face each other. A reversed DIP has pin 1 on row f.
const floor = [
  ["Upper", "Lower", "Code", "Fetch"],
  ["Output", "Accumulator", "Storage", "Decode"],
  ["DataBus", "Arithmetic", "Operand", "Timing"],
];
const dx = 940, dy = 760;
const reversed = new Set(["Output", "Accumulator", "Storage", "Code", "Decode"]);
const range = n => Array.from({ length: n }, (_, i) => i);
const point = (x, y) => ({ x, y });

function layout() {
  const boards = floor.flatMap((names, row) => names.map((id, col) =>
    ({ id, at: point(col * dx, row * dy), turn: 0, split: false })));
  const bench = { boards, parts: [], jumpers: [] };
  const position = hole => holePosition(bench, hole);
  const contacts = new Map();
  const used = new Set();

  function mount(item, pins) {
    bench.parts.push(item);
    for (const [index, hole] of occupiedHoles(item).entries()) {
      const key = item.part.kind === "ic" ? index + 1 : index ? "b" : "a";
      used.add(hole);
      const net = pins[key];
      if (!net || /[+-]/.test(hole)) continue;
      const [id, contact] = hole.split(".");
      const board = boards.find(b => b.id === id);
      const { x, y } = position(hole);
      const sign = y < board.at.y ? -1 : 1;
      const slot = board.at.y / dy + (sign === 1 ? 1 : 0);
      if (!contacts.has(net)) contacts.set(net, []);
      contacts.get(net).push({ id, x, sign, slot, column: Number(contact.slice(1)) });
    }
  }

  for (const { name, parts } of modules) {
    const prefix = name + ".";
    const chips = parts.filter(p => p.part.kind === "ic");
    // Put high nibbles on the left and shorten the operand bus to Pass.
    if (["Output", "Accumulator", "Arithmetic", "DataBus", "Operand"].includes(name)) chips.reverse();
    const widths = chips.map(({ part }) => occupiedHoles(mountDip(part, prefix + "e1")).length / 2);
    const gap = 2;
    let col = Math.floor((30 - widths.reduce((a, b) => a + b) - gap * (chips.length - 1)) / 2) + 1;
    for (const [i, { part, pins }] of chips.entries()) {
      if (part.chip === "HEX-CC") col = name === "Upper" ? 4 : 21;
      if (part.chip === "SEG7-CC") col = name === "Upper" ? 23 : 5;
      const reverse = reversed.has(name) || part.id === "PC";
      const anchor = reverse ? "f" + (col + widths[i] - 1) : "e" + col;
      mount(mountDip(part, prefix + anchor), pins);
      col += widths[i] + gap;
    }
    for (const [i, { part, pins }] of parts.filter(p => p.part.kind === "resistor").entries()) {
      const x = i + 13;
      mount({ part, a: prefix + "f" + x, b: prefix + "e" + x }, pins);
    }
    for (const { part, pins } of parts.filter(p => p.part.kind === "source")) {
      const [a, b] = part.pulse ? ["c5", "c7"] : ["bottom+22", "bottom-25"];
      mount({ part, a: prefix + a, b: prefix + b }, pins);
    }
  }

  function wire(net, from, to, bends = []) {
    const color = net === "VCC" ? "red" : net === "GND" ? "blue" :
      /^(Bus|IR|Data)/.test(net) ? "violet" : /^(B\d|PC|Out|Sum)/.test(net) ? "green" :
      /^(CLK|Inv|Stop|Store|WE|Load|Pass|Carry)/.test(net) ? "yellow" : "black";
    const id = net === "Carry" ? net : "W" + (bench.jumpers.length + 1) + "_" + net;
    const turns = bends.filter((p, i) => !i || p.x !== bends[i - 1].x || p.y !== bends[i - 1].y);
    bench.jumpers.push({ id, from, to, color, bends: turns });
    used.add(from);
    used.add(to);
  }

  // Reserve the ends of each rail for board-to-board links before tapping
  // power at the nearest free rail hole. Every sixth rail position is blank.
  for (const { id, at } of boards) {
    const r = at.y / dy, c = at.x / dx;
    for (const [net, polarity, side] of [["VCC", "+", 0], ["GND", "-", 1]]) {
      const rail = (id, which, n) => id + "." + which + polarity + n;
      const x = at.x - 348 + side * 10;
      const top = rail(id, "top", 1), bottom = rail(id, "bottom", 1);
      wire(net, top, bottom, [point(x, position(top).y), point(x, position(bottom).y)]);
      if (c) wire(net, rail(floor[r][c - 1], "top", 29), rail(id, "top", 2),
        [point(at.x - 358, position(top).y), point(at.x - 358, at.y - 204 + side * 60),
          point(at.x - 270, at.y - 204 + side * 60)]);
      if (r && !c) {
        const column = 28 - side;
        wire(net, rail(floor[r - 1][c], "bottom", column), rail(id, "top", column));
      }
    }
  }
  function tap(port, local = false) {
    const rows = port.sign === -1 ? (local ? "ghij" : "jihg") : (local ? "dcba" : "abcd");
    const hole = [...rows].map(row => port.id + "." + row + port.column).find(h => !used.has(h));
    assert.ok(hole, "No remaining contact at " + port.id + " column " + port.column);
    return hole;
  }
  for (const net of ["VCC", "GND"]) {
    for (const p of contacts.get(net)) {
      const prefix = p.id + "." + (p.sign === -1 ? "top" : "bottom") + (net === "VCC" ? "+" : "-");
      const nearest = range(30).map(i => i + 1).filter(n => n % 6 && !used.has(prefix + n))
        .sort((a, b) => Math.abs(a - p.column) - Math.abs(b - p.column))[0];
      const hole = tap(p), rail = prefix + nearest;
      const y = (position(hole).y + position(rail).y) / 2;
      wire(net, hole, rail, nearest === p.column ? [] : [point((p.x + position(rail).x) / 2, y)]);
    }
    contacts.delete(net);
  }

  // Route on horizontal tracks in the gaps between boards. Vertical tracks
  // in the side gaps carry signals around packages to the opposite row.
  const vertical = new Map(), horizontal = new Map();
  function track(pool, choices, a, b) {
    const left = Math.min(a, b), right = Math.max(a, b);
    for (const v of choices) {
      const spans = pool.get(v) ?? [];
      if (spans.some(([lo, hi]) => left <= hi + 8 && right >= lo - 8)) continue;
      pool.set(v, [...spans, [left, right]]);
      return v;
    }
    throw new Error("No available track from " + a + " to " + b);
  }
  function yTrack(port, targetX, local) {
    const origin = (port.slot - (port.sign === 1 ? 1 : 0)) * dy;
    const choices = range(33).map(i => origin + port.sign * (220 + i * 10));
    if (local) choices.unshift(...range(7).map(i => origin + port.sign * (60 + i * 10)));
    return track(horizontal, choices, port.x, targetX);
  }
  const gaps = range(floor[0].length + 1).flatMap(i =>
    range(21).map(j => i * dx - 570 + j * 10));
  function connect(net, a, b) {
    const local = a.id === b.id;
    const from = tap(a, local), to = tap(b, local);
    // Opposing strips may share a column, so offset their vertical runs by
    // half a track each. A short diagonal still lands on the correct hole.
    const lead = (port, hole, y) => [
      point(port.x + port.sign * 5, position(hole).y + port.sign * 10),
      point(port.x + port.sign * 5, y),
    ];
    if (a.slot === b.slot) {
      if (a.x === b.x || (Math.abs(a.x - b.x) <= 40 && position(from).y === position(to).y)) {
        wire(net, from, to);
      } else {
        const y = yTrack(a, b.x, local);
        wire(net, from, to, [...lead(a, from, y), ...lead(b, to, y).reverse()]);
      }
    } else {
      const cost = x => Math.abs(a.x - x) + Math.abs(b.x - x);
      const choices = gaps.toSorted((x, y) => cost(x) - cost(y));
      // Local feedback and carry jumpers fit between these pairs of ICs.
      if (local && ["Fetch", "Arithmetic", "Storage"].includes(a.id)) {
        const center = boards.find(p => p.id === a.id).at.x + (a.id === "Storage" ? 20 : 0);
        choices.unshift(center - 15, center - 5, center + 5, center + 15);
      }
      const x = track(vertical, choices, a.slot * dy, b.slot * dy);
      const y = yTrack(a, x, local), z = yTrack(b, x, local);
      wire(net, from, to, [...lead(a, from, y), point(x, y), point(x, z), ...lead(b, to, z).reverse()]);
    }
  }
  // Join the closest untouched strip to the existing tree. Each connection
  // is an editable jumper with a signal name visible in the inspector.
  for (const [net, ports] of contacts) {
    const tree = [ports[0]];
    while (tree.length < ports.length) {
      const pairs = tree.flatMap(a => ports.filter(b => !tree.includes(b)).map(b => ({
        a, b, length: Math.abs(a.x - b.x) + Math.abs(a.slot - b.slot) * dy,
      })));
      const { a, b } = pairs.sort((a, b) => a.length - b.length)[0];
      connect(net, a, b);
      tree.push(b);
    }
  }
  return checkBench(bench);
}

// Prove connectivity in both directions. Every logical net must correspond
// to one physical strip group, and distinct nets must remain separate.
function verify(bench) {
  const { pins } = compileBench(bench);
  const byPin = new Map(modules.flatMap(m => m.parts.flatMap(({ part, pins }) =>
    Object.entries(pins).map(([pin, net]) => [part.id + "." + pin, net]))));
  const nets = new Map(), tracks = new Map();
  for (const [pin, strip] of Object.entries(pins)) {
    const net = byPin.get(pin) ?? pin;
    if (nets.has(net)) assert.equal(nets.get(net), strip, "Disconnected " + pin + " on " + net);
    if (tracks.has(strip)) assert.equal(tracks.get(strip), net, "Short at " + pin + " on " + strip);
    nets.set(net, strip);
    tracks.set(strip, net);
  }
  for (const pin of byPin.keys()) assert.ok(Object.hasOwn(pins, pin), "Missing " + pin);
}

const compact = item => JSON.stringify(item).replaceAll('":', '": ').replaceAll(',"', ', "');
const path = new URL("../examples/computer-board.breaded.json", import.meta.url);
Effect.runSync(Effect.try(() => {
  const project = boardFile(layout());
  verify(project.data);
  if (process.argv[2] === "--write") {
    const lists = Object.entries(project.data).map(([name, items]) =>
      '    "' + name + '": [\n      ' + items.map(compact).join(",\n      ") + "\n    ]");
    writeFileSync(path, '{\n  "kind": "board",\n  "version": 1,\n  "requires": [],\n  "data": {\n' +
      lists.join(",\n") + "\n  }\n}\n");
  } else assert.equal(process.argv[2], "--check", "Use --check or --write.");
  assert.deepEqual(readBoard(JSON.parse(readFileSync(path, "utf8"))), project);
}));

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const defaults = {
  version: 1,
  volts: 5,
  ohms: 330,
  closed: true,
  reversed: false,
  view: "breadboard",
};

function run(args, input) {
  const result = spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8", input, timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function simulate(project, stdin = false) {
  const json = JSON.stringify(project);
  const result = stdin ? run(["-"], json) : run(project ? [json] : []);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("the CLI reports the default circuit and its DC readings in SI units", () => {
  const result = simulate();
  assert.deepEqual(result.project, defaults);
  assert.deepEqual(result.parts.map((part) => part.id).sort(), ["D1", "R1", "S1", "V1"]);
  assert.ok(Math.abs(result.amps.D1 - (5 - 2) / 330) < 1e-9);
  assert.ok(Math.abs(result.volts.a - 2) < 1e-9);
  assert.equal(result.lit, true);
  assert.deepEqual(result.warnings, []);
});

test("an exported project can be replayed on stdin in either view", () => {
  const project = { ...defaults, volts: 6.5, ohms: 180, view: "schematic" };
  const result = simulate(project);
  assert.deepEqual(result.project, project);
  assert.ok(Math.abs(result.amps.D1 - 0.025) < 1e-9);
  assert.ok(result.warnings.length > 0);
  assert.deepEqual(simulate(result.project, true), result);
  const other = { ...result.project, view: "breadboard" };
  assert.deepEqual(simulate(other, true), { ...result, project: other });
});

test("opening the switch, reversing the LED or dropping below 2 V turns it off", () => {
  for (const change of [{ closed: false }, { reversed: true }, { volts: 1.5 }]) {
    const result = simulate({ ...defaults, ...change });
    assert.equal(result.lit, false);
    assert.equal(result.amps.D1, 0);
  }
});

test("malformed or invalid projects fail without producing a simulation result", () => {
  const invalid = [
    { version: 2 }, { volts: 12.5 }, { volts: 4.25 }, { ohms: 0 },
    { ohms: 335 }, { closed: "false" }, { reversed: null }, { view: "other" },
  ];
  const inputs = invalid.map((change) => JSON.stringify({ ...defaults, ...change }));
  for (const input of ["{", "{}", ...inputs]) {
    const result = run([input]);
    assert.notEqual(result.status, 0, input);
    assert.equal(result.stdout, "", input);
  }
});

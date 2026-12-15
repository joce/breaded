# Clock a chip you can change

In **Wire board**, load **Clock a custom counter** from **Example boards**.
Select U2. Its output at pin 4 reads 2.5 V while the input is high.
Two equal resistors inside the package halve the 5 V clock. That still
counts as high at U1. What happens if the lower resistor is smaller?

Open the **logic analyzer**, select **U1.State** and press **Next edge**.
The two outputs read 00 at 10 ns, 01 at 110 ns, 10 at 210 ns and 11 at
310 ns. The second supply raises RESET at 350 ns. Even without another
clock edge, U1 returns to 00 at 360 ns. The meter holds pulse sources at
their first voltage. Use the analyzer to see changes over time.

In **Draw circuit**, try **Packaged RC filter**. Open **Frequency response**
and measure U1:C1. At 1 kHz you should see a gain of 0.84673 and a phase
of −32.14°, just like the [discrete RC circuit](ac.md). Use **Open
oscilloscope** to see the voltage inside the package over time.

## Save a definition offline

1. Open **Files → IC library → Create chip**. Choose **Counter**,
   **Divider** or **RC filter**. Each template is ready to save.
2. Edit the JSON and check the pinout and model preview. For example,
   change the counter's next state after 10 from 11 to 00. Use a new
   chip ID such as `Count3`. Press **Save chip**.
3. Reopen the library and choose **Place**. In the board example,
   remove U1 and place your new counter at **B1.e18**. Reopen the
   analyzer. Which state disappeared?
4. To try a lower divider output, change R2 in **Divider** to 330 Ω and
   place it in U2's position at **B1.e7**. Predict the input using
   5 × 330 / (1000 + 330). At about 1.24 V the model cannot decide
   between high and low. Check the diagnostic on the receiving clock.

Library chips and placed chips are independent snapshots. The examples
include the full definitions and work without a library import. Download
the library under **Files** for a backup. Each simulation starts at the
declared initial state. Reopening the project preserves the wiring, model
and stimuli. Replaying those inputs reconstructs the state at any time.

## Check a saved file with an agent

Run `npm run build` once. The [library](../examples/models.breaded.json),
[board](../examples/clock-divider-board.breaded.json) and
[schematic](../examples/packaged-filter.breaded.json) use the same models.

```powershell
Get-Content -Raw examples/models.breaded.json | node dist/cli.js --models -
Get-Content -Raw examples/clock-divider-board.breaded.json | node dist/cli.js --capture 520 U1.1 rising -
Get-Content -Raw examples/clock-divider-board.breaded.json | node dist/cli.js --measure U2.4 U2.2 U2:R1 -
Get-Content -Raw examples/packaged-filter.breaded.json | node dist/cli.js --ac U1:C1 10 100000 161 -
```

`--models` validates that every definition can be placed and lists model
versions and pin numbers. The capture contains `U1.State` in binary and
hexadecimal. Measurements use physical pin numbers for leads and
`instance:branch` for internal parts. The divider reads 2.5 V, 2.5 mA
and 6.25 mW across R1.

## Model formats

Use the [library format](library.md) with version 1. Each model below
also has its own `version` of 1. Undefined versions and unknown fields
are rejected when importing a file.

**State machine** (`machine`). Each row names a state by its output
`bits`, in ascending physical output pin order. The separate `clock`
and `reset` fields name input pins. The first clock level establishes a
baseline. Subsequent rising edges select one entry from `next`. Other
inputs in ascending pin order form a binary index with the first input
most significant. With no extra inputs, use one entry. With enable as
the only extra input, `{"bits":"01","next":["01","10"]}` holds when
enable is low and advances when high. High reset selects `initial`
asynchronously. An uncertain transition can leave the state unknown
until reset. Outputs have a 10 ns delay. Allow up to 256 states, eight
extra inputs and 4096 transitions. The analyzer groups states of at
most eight bits into one word. Larger packages expose individual pins.

**Passive circuit** (`network`). Each branch connects two named pins
or explicitly listed private `nodes`. Input and output describe intended
use. Both can conduct in either direction. An optional ground pin must
be wired to the return. Each instance has its own internal nets. Use
1–32 connected resistors, capacitors or ideal inductors with the
[AC component ranges](ac.md). Branches count individually toward the
solver limits. Resistor networks can bias logic inputs. Mixing reactive
networks with digital chips follows the existing [logic model](logic.md),
which limits capacitors to supported timer wiring and excludes coils.
There is no general analog feedback solver for digital outputs.

## Deliberately installing a local TypeScript model

A standard build has an empty [registry](../src/installed.ts). An import
can refer to an installed key and exact revision, with matching pin names,
roles and numbers. Files cannot provide code, module paths or URLs. Import
validation only checks the reference. The simulation can call a matching
implementation, so install only code you trust with full application access.

For a private build, add a reviewed module under `src/`. For example,
save this as `src/my-buffer.ts`.

```ts
import type { LocalModel } from "./trusted.js";

export const buffer: LocalModel = {
  key: "LabBuffer", revision: 1,
  pins: [
    { number: 1, name: "A", role: "input" },
    { number: 4, name: "Y", role: "output" },
  ],
  sample: (_, [a]) => [a === "0" || a === "1" ? a : "X"],
};
```

Import `buffer` from `"./my-buffer.js"` in `src/installed.ts`, add it to
the exported array and run `npm test` to rebuild and test. Use the same
pins in a library chip with this model.

```json
{ "kind": "local", "version": 1, "key": "LabBuffer", "revision": 1 }
```

The pure, synchronous `sample(previous, inputs)` runs once at startup
and once per resolved input change. `previous` starts undefined. Return
one 0, 1 or X string per output followed by optional private state, up to
256 entries in total. Private state may also hold Z. Both inputs and
outputs are ordered by physical pin number. Each instance retains its
own returned array and drives outputs after 10 ns. Avoid clocks, random
numbers, I/O and mutable external state. Increment the revision when
behavior changes. To uninstall, remove the import and registry entry and
rebuild. Keep old revisions installed while saved circuits depend on them.

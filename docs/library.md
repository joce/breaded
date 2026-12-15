# Offline IC libraries

See [custom models](models.md) for state machines, packaged passive
circuits and opt-in TypeScript implementations.

## Make the same chip two ways

An XOR output is high when its inputs differ. In either editor, open
**Files → IC library**. The builder starts with a working XOR you can
change. Saving a new chip adds it to your library on this device.

1. Choose **Create chip**. Keep the **Truth table** model and save
   `XOR_Table`. Try clicking an output cell twice to see how to edit it.
2. Choose **Create chip** again and switch to **Gates**. Follow the signal
   names from A and B through the three gates. Save `XOR_Gates`.
3. Under **Compare two chips**, choose these two IDs and press **Compare**.
   Expect four matches. The two outputs agree on 00, 01, 10 and 11.
   Create another chip with a new ID and change the output for 11 to 1.
   Compare it to XOR. Which function did you make?
4. Return to the library after a reload. Choose **Place** next to a chip.
   In a schematic, click the grid. On a breadboard, add a board first
   and click row e or f at pin 1. All eight positions are reserved,
   including the three unused pins marked NC.

The two examples use 5 V on pin 8, ground on pin 4, inputs on 1 and 2
and output on 3. In **Draw circuit**, load **Compare two XOR chips**
from **Example circuits**. Open the logic analyzer and step through
both chips. V2 and V3 present 11, 10, 01 and 00 in successive 50 ns
intervals. At 10, 60, 110 and 160 ns, each chip should read 0, 1, 1 and 0.
The [schematic](../examples/xor-comparison.breaded.json) embeds both
definitions. It leaves your library untouched.

To transfer a library, use **Download**. Back up any existing definitions
before replacing them with **Import…**. Select the [powered XOR pair](../examples/xor-pair.breaded.json)
or paste its JSON and choose **Import IC library**. The smaller
[XOR file](../examples/xor.breaded.json) uses ideal power and three
signal pins. It occupies a four-pin package.

After `npm run build`, compare all binary combinations or replay the
timed circuit without a browser.

```powershell
Get-Content -Raw examples/xor-pair.breaded.json | node dist/cli.js --compare XOR_Table XOR_Gates -
Get-Content -Raw examples/xor-comparison.breaded.json | node dist/cli.js --logic 200 -
```

## Pins and truth tables

A library is a JSON object with `"kind": "library"`, `"version": 1` and a
`chips` array. Each chip has a unique `id`, a nonblank display `name`,
its `pins` and one behavior `model`. Chip IDs, pin names and signal names
are case-sensitive. Start with an ASCII letter and use up to 64 characters
in total, including letters, digits, hyphens and underscores.

Within a chip, give each pin a unique name and a unique positive integer
package number. Include at least one `input` and one `output`. Optional
`power` and `ground` pins are excluded from the truth table. To simulate
a digital chip, supply one of each or omit both for an ideally powered device.
Pin positions range from 1 to 60. The package rounds up to the next even
size, with a minimum of four pins. Empty positions are NC. They occupy
physical holes and do not affect the function.

For a `table` model, read `inputs` from left to right in **ascending input
pin number**. Read `outputs` the same way using just the output pins.
The order of entries in `pins` makes no difference. In the example,
`{"inputs": "01", "outputs": "1"}` means A (pin 1) is low, B (pin 2) is
high and Y (pin 3) is high. Use one binary digit per pin and exactly one
row per input combination. Keep the quotes to preserve leading zeros.

## The same XOR with gates

Replace only the example's `model` value with this object. The output is
high when at least one input is high and they are not both high.

```json
{
  "kind": "gates",
  "gates": [
    { "op": "or",   "inputs": ["A", "B"], "output": "either" },
    { "op": "nand", "inputs": ["A", "B"], "output": "notBoth" },
    { "op": "and",  "inputs": ["either", "notBoth"], "output": "Y" }
  ]
}
```

`not` takes one input. `and`, `or`, `xor`, `nand`, `nor` and `xnor` take
two. A gate reads input pins or signals produced by other gates in any
order. Each gate drives one output pin or internal signal. Every output
pin needs exactly one driver. Feedback loops, unknown inputs and multiple
drivers are errors. Files contain data only. Extra fields are rejected.

## Simulation assumptions

The package and the behavior have separate representations. The simulator
orders signals by physical pin number, evaluates either model as one
combinational function and applies a 10 ns delay to each output. The
number of internal gates does not affect timing. An X or Z input leaves
both binary values possible. Outputs that agree across all possibilities
are known. Other outputs read X. Repeated references to one input signal
share its value. Two distinct unknown input pins vary independently.
The comparison checks binary behavior in pin order. It ignores power,
labels, timing and differences in the physical package.

The [logic model](logic.md) covers supply thresholds, output loads and
feedback. Complex loops involving several unknown inputs can remain X.
The builder supports up to eight inputs and 2,048 output cells in the
table editor. The simulator supports ten inputs, 256 gates and 60 package
positions. Stored definitions outside these limits can still be exported.

## Moving a project

Each placement keeps an independent snapshot in `part.chip`. Replacing a
library leaves existing parts, schematic copies and recordings unchanged.
To update a placement, remove it and place the new definition. To inspect
the version in use, select the part and expand **Placed definition**.
These snapshots count toward the 2 MiB project limit.

A project with `"requires": ["XOR"]` needs a library containing the chip ID
`XOR`. Transfer the library with the project and import the library first.
IDs alone determine whether a dependency is present, so keep the correct
definitions with your backups.

If Breaded reports missing chips when replacing a library, include the
listed chips in the new file so existing projects can still load.
A failed import leaves the saved library unchanged.

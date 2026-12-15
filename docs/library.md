# Offline IC libraries

Start with [xor.breaded.json](../examples/xor.breaded.json). It defines one
chip whose output is high only when its two inputs differ. Breaded can
validate, store and exchange these definitions. Placing and simulating
chips are future work.

In either editor, open **Files** and choose **IC library**. Use **Download**
to back up your current library before replacing it. Choose **Import…**,
select the example file or paste its JSON, then choose **Import IC library**.

## Pins and truth tables

A library is a JSON object with `"kind": "library"`, `"version": 1` and a
`chips` array. Each chip has a unique `id`, a nonblank display `name`,
its `pins` and one behavior `model`. Chip IDs, pin names and signal names
are case-sensitive. Start with an ASCII letter and use up to 64 characters
in total, including letters, digits, hyphens and underscores.

Within a chip, give each pin a unique name and a unique positive integer
package number. Include at least one `input` and one `output`. Optional
`power` and `ground` pins are excluded from the logic.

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
drivers are errors. Version 1 describes binary logic without memory,
voltage levels or timing. Files contain data only. Extra fields are rejected.

## Moving a project

A project with `"requires": ["XOR"]` needs a library containing the chip ID
`XOR`. Transfer the library with the project and import the library first.
IDs alone determine whether a dependency is present, so keep the correct
definitions with your backups.

If Breaded reports missing chips when replacing a library, include the
listed chips in the new file so existing projects can still load.
A failed import leaves the saved library unchanged.

# Copy one byte into RAM

In **Wire board**, open **Example boards** and choose **Copy a byte into RAM**.
The [project](../examples/memory-board.breaded.json) connects two chips with
eight wires. The EEPROM on the left supplies a byte. RAM on the right
listens. Predict what happens when the switch marked **Protect** closes.

1. Inspect **ROM**. Enter `A5` in **Address**. The byte stored there is
   `5A` (decimal 90). Each pair of hex digits describes eight bits.
2. Open the logic analyzer. Select **RAM.Data** and trigger on a rising
   edge at **RAM.11**. The ROM drives `01011010` after 20 ns. RAM sees
   the same number while its own drive reads `ZZZZZZZZ`. Z means it has
   released the wire so the other chip can use it.
3. Inspect **RAM** at address `0F`. **Keep writes** through 99 ns leaves
   it at `00`. Through 100 ns the first rising write edge copies `5A`.
   The address is different because the chips have separate address wires.
4. Undo the write, close **Protect** and repeat. RAM still reads the bus,
   but the switch now holds its write protection pin high. Open the switch,
   change the byte at ROM address `A5` and repeat to transfer your own value.

## Two teaching packages

These are Breaded teaching models with a common 24-pin layout. Use this
pinout in the simulator only. Connect pin 24 to 5 V and pin 12 to ground.

| Pins | Signal | Function |
| --- | --- | --- |
| 1–4 | A0–A3 | Choose one of 16 bytes. A0 has weight 1. |
| 5–8 | A4–A7 | EEPROM256 only, for addresses up to FF. Leave open on RAM16. |
| 9 | /CS | Low selects the chip. High releases the bus and inhibits writes. |
| 10 | /OE | Low enables output when reading. Hold high for writes. |
| 11 | /WE | Hold high to read. A low-to-high edge writes when enabled. |
| 13–20 | D7–D0 | Bidirectional byte. Pin 20 has weight 1. |
| 21 | WP | High prevents writes from the circuit. Low permits them. |
| 22–23 | NC | No connection. |

A selected chip reads when /OE is low and /WE high. Output changes,
including release, take 20 ns. A read with an unknown address produces X.
Write with /CS low, /OE high and WP low at the rising edge of /WE. Wait
for the previous driver to release the bus before driving data. The edge
samples all inputs together. An unknown or floating address or data bit
rejects the byte, raises a diagnostic and prevents keeping that run.
An initial high /WE produces no write. Both idealized chips write instantly.
The model omits setup, hold, wear and EEPROM programming time.

A new RAM16 starts with 16 zero bytes. A new EEPROM256 starts with 256
erased bytes (`FF`). **Set byte** and file imports act as an external
programmer and can edit the initial image even when WP is high. A trace
always starts from that image. **Keep writes** runs from time zero to the
chosen time in ns and makes that chip's final bytes its new initial image.
Edits support Undo. Both initial images travel with the local draft,
project export and schematic copy. Replacing the chip restores its default.
This lets a saved experiment start with known RAM contents.

## Files and headless use

Supply exactly 16 or 256 bytes, lowest address first. A `.bin` is raw bytes.
A `.hex` is plain hex pairs with optional whitespace between bytes. Intel
HEX records are unsupported. Imports are limited to 8 KiB.

After `npm run build`, use a shell that preserves binary redirection, such
as PowerShell 7.4+ or bash. Use a different output file to keep your input.

```sh
node dist/cli.js --memory ROM show - < examples/memory-board.breaded.json
node dist/cli.js --memory ROM set A5=E3 - < examples/memory-board.breaded.json > changed.json
node dist/cli.js --capture 200 RAM.11 rising - < changed.json
node dist/cli.js --memory RAM commit 100 - < changed.json > saved.json
node dist/cli.js --memory RAM export-bin - < saved.json > ram.bin
node dist/cli.js --memory RAM export-hex - < saved.json > ram.hex
node dist/cli.js --memory RAM load-bin ram.bin - < changed.json > restored.json
node dist/cli.js --memory RAM load-hex ram.hex - < changed.json > restored-hex.json
```

The commands above use bash stdin redirection. In PowerShell, pipe
`Get-Content -Raw changed.json` into the command ending in `-` instead.
Use `--logic` or `--capture` to inspect final `memories` without saving.
Programming commands return a complete board or schematic file.

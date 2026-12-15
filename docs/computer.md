# Follow a byte through a computer

Open **Wire board → Example boards → 8-bit computer** or import the
[editable project](../examples/computer-board.breaded.json).
The two glowing digits show a byte in hexadecimal. Try **Step instruction**
four times. Why does the display wait to change even though A changes twice?

The output has its own pair of registers. It keeps its previous value
until an OUT instruction copies A. The panel reads the actual segments.
With all the wires in place, the first OUT shows 1C (28 decimal).
**Run to halt** should give 2A (42 decimal).

| Step | Next instruction | A | B | RAM[2] | OUT |
| ---: | --- | --- | --- | --- | --- |
| 0 | 10 load RAM[0] | 00 | 00 | 00 | 00 |
| 1 | 21 add RAM[1] | 0E | 0E | 00 | 00 |
| 2 | 32 store into RAM[2] | 1C | 0E | 00 | 00 |
| 3 | 40 output A | 1C | 0E | 1C | 00 |
| 4 | 12 load RAM[2] | 1C | 0E | 1C | 1C |
| 5 | 23 add RAM[3] | 1C | 1C | 1C | 1C |
| 6 | 40 output A | 2A | 0E | 1C | 1C |
| 7 | F0 halt | 2A | 0E | 1C | 2A |

## Change the result

1. Select **RAM** under **Inspect item**. Edit address 03 to 01 and
   press **Set byte**. Predict the new final output. Run it to check for 1D.
2. Undo the edit. Find **Carry** in the same menu and delete that jumper.
   Step through the first addition. The lower four bits reach the adder,
   but the upper adder has no carry input. Watch the unknown bits prevent
   a RAM write. Undo to reconnect the two halves.
3. Edit **Program** to run your own sequence. Each byte's high hex digit
   selects the operation. The low digit selects a RAM address. Use 1 for
   load, 2 for add, 3 for store, 4 for output and F for halt. Other codes
   act as no-ops with the original control image. An overflowing sum wraps
   after FF. Try `10 20 40 F0` to double RAM[0].

The cursor replays up to 16 instructions from the saved images. Editing or
reopening the project restarts it. **Step back** leaves your saved bytes
intact. To keep a simulated write as a new starting value, select RAM and
use **Keep writes** with the step time in ns. The DC meter always measures
startup. Digital pins and the displays follow the cursor.

## Board map

This design uses the module breakdown of [Ben Eater’s computer](https://eater.net/8bit)
and its [parts list](https://eater.net/8bit/parts) as a starting point.
Breaded uses separate program and data memories, a four-bit program
counter (PC), an add-only arithmetic unit and two hexadecimal digits.
It has no branch or subtract instruction. Every jumper is editable.

| Row | Left | Center left | Center right | Right |
| --- | --- | --- | --- | --- |
| Top | Upper hex digit | Lower hex digit | Code ROM | Fetch and increment PC |
| Middle | Output registers | Accumulator A | RAM and write driver | Control ROM |
| Bottom | Data bus drivers | Two adders | Operand B | Clock and NAND gates |

The rising clock edge advances PC through an adder and a four-bit
register. The low four PC bits address **Program**. The program byte's
upper four bits address **Control**, a second EEPROM that turns an
operation into actual voltages. Its low four bits select a RAM location.
The upper address pins of both EEPROMs are grounded.

The 1 MHz clock starts high. A NAND inverter turns the falling edge into
the rising edge for B. On a load or add, B captures the selected RAM byte.
The two bus drivers connect either B or A+B to A's input. On the next
rising edge A or OUT can capture a new byte. For a store, the NAND gates
pulse /WE low and enable the write driver. /WE rises before the next
program byte appears. Two HEX-CC decoders turn OUT into seven-segment
patterns, each with a 330 Ω resistor per bar. The letters B and D appear
as lowercase b and d on a seven-segment display.

| Control bit | When high | When low |
| --- | --- | --- |
| D0 | Hold PC | Advance PC |
| D1, D2, D3 | Hold A, B, OUT respectively | Load that register |
| D4, D5 | Disconnect B or sum | Drive the bus from B or sum |
| D6 | Store A during the write phase | Read RAM |
| D7 | Unused | Unused |

For an experiment with microcode, copy the **Control** byte at address
01 into address 02. The program still contains an ADD instruction.
Watch what the altered control signals actually do. Undo restores ADD.
For pin timing, open the analyzer, set a 10,000 ns window and trigger on
**PC.7** rising or **RAM.11** rising. The first store completes at 3019 ns.

## Headless checks

After `npm run build`, run this in PowerShell.

```powershell
Get-Content -Raw examples/computer-board.breaded.json | node dist/cli.js --computer 16 -
node scripts/computer-layout.js --check
```

The CLI accepts the board or its schematic copy. Each row samples actual
pins 200 ns after a clock edge, including the initial state at 200 ns.
Unknown register values use −1. Unrecognized segment patterns use `?`.
The run stops on the hold signals or at the requested step limit.
The panel probes the named registers, memories and displays. If a
probe goes missing, undo the removal. Replacing a chip immediately at
the same pin 1 retains its name and starts with a fresh image.

The [design](../scripts/computer-design.js) lists the nets by module.
The [layout tool](../scripts/computer-layout.js) verifies all 390 pins,
including unused contacts and isolation between distinct signals.
Use `--write` to regenerate the example after changing the design.
Linux CI blocks application network requests, opens the cached editor
and measures loading, stepping and running to halt with all 12 boards
visible at 1440 × 960. Timings include two animation frames after each
update and vary with the runner.

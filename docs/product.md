# Learning electronics with Breaded

Breaded is a browser workbench for people who may already understand Boolean
logic and have never wired an LED. A learner should be able to predict an
outcome, change one thing, measure the result and understand the difference.

The first experiment uses a fixed loop. Close the switch, then increase the
resistance. Why does the current fall even though the supply voltage stays the
same? Open the switch. Which readings are zero and which are undefined?
The [model notes](architecture.md) explain how to check the answers.

## Two ways to see a circuit

The first experiment has two views of the same loop. The editors below are
the target for freeform work.

| Term | Meaning in Breaded |
| --- | --- |
| Workbench | The space for a circuit, its boards and measuring instruments. |
| Circuit | Components and their electrical connections. |
| Net | All the terminals connected together by ideal conductors. |
| Schematic | A drawing of electrical symbols and their connections. |
| Breadboard | A top-down 2D board with holes, connected strips and power rails. |
| Component | A part in the circuit, such as a resistor, switch or LED. |
| IC | An integrated circuit with named pins and specified behavior. |
| Package | A part's physical shape, dimensions and pin positions. |
| Subcircuit | A reusable circuit with terminals exposed to a parent circuit. |
| Instrument | A tool for applying or measuring signals. |
| Simulation engine | The code that calculates electrical behavior from a circuit. |

**Schematic.** Use [Falstad](https://www.falstad.com/circuit/) as a feature
reference for live edits, animated current, voltage colors, adjustable time
and scope traces. Track file import and export separately. Matching a feature
doesn't imply that Breaded can read or reproduce a Falstad file.

**Breadboard.** Use detailed vector parts, realistic lead spacing, one lead
per hole and ICs that fit across the center gap. Make hidden connections
visible on demand. Support multiple boards, different rail splits and wire
colors, with automatic initial routes and manually adjustable bends.

**Conversion.** Generate an independent, editable schematic from a wired board.
Keep the board intact. A later linked view could highlight a pin and its net
in both drawings. Automatic placement and wiring from schematic to breadboard
is out of scope.

## Learning milestones

These are goals. [GitHub milestones](https://github.com/joce/breaded/milestones)
and [issues](https://github.com/joce/breaded/issues) track delivery.

| Stage | What the learner should be able to do |
| --- | --- |
| M0 · Foundations | Run the project and inspect its assumptions. |
| M1 · First light | Explore the LED loop, then build it in either editor and measure voltage and current. |
| M2 · Analog fundamentals | Watch a capacitor charge on a scope and investigate diodes and transistors. |
| M3 · Digital fundamentals | Wire logic ICs, experiment with flip-flops and make chips from truth tables or gates. |
| M4 · Counting | Drive a counter, decoder and seven-segment display with a 555 timer. |
| M5 · Clock | Build and verify a [standalone digital clock](https://eater.net/clock). |
| M6 · Advanced digital | Inspect buses, registers and arithmetic. Load and inspect RAM and EEPROM. |
| M7 · Computer | Wire and run a program on a [Ben Eater-style 8-bit computer](https://eater.net/8bit). |
| M8 · Expansion | Explore AC, filters, amplifiers and frequency sweeps. Drive 9-, 14- and 16-segment displays. |

Use interactive examples before guided exercises. Grow the instrument set
to include a multimeter, oscilloscope, function generator, adjustable supply,
logic probe, logic analyzer and frequency counter. Explain failures in terms
of the actual parts and measurements, with a way to investigate or reset.
LCDs, processor emulation and microcontrollers are longer-term possibilities.

## Delivery

Design for a polished desktop browser experience from the first lesson.
Tablets use the same site. Native applications and dedicated tablet controls
are out of scope. Aim for fully offline use, including project and IC library
storage, undo and redo, and portable files. Keep future sharing by URL or
optional sync possible without requiring an account to experiment locally.

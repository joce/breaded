# Checking the semiconductor examples

Use the [exercises](semiconductors.md) to try the circuits. These checks
use the original resistor values and undamaged parts. For DC, the pulse
source stays high. On the scope, compare the first half of the cycle
(0 to 5 ms) with the second half (5 to 10 ms).

## What to measure

Use `V1.b` as the black probe. The rectifier output is the voltage at
`D1.b` across R1. For either transistor circuit use `Q1.a` for the collector
and `Q1.base` for the base. The emitter `Q1.b` is grounded. On the scope,
select **R1** for the rectifier or **Q1** for either transistor.

| Example | Input high → low | Expected output at 2.5 ms | Expected output at 7.5 ms |
| --- | --- | ---: | ---: |
| [Rectifier](../examples/rectifier.breaded.json) | V1, +5 → −5 V | 4.14–4.15 V | within 1 mV of 0 V |
| [Switch](../examples/switch.breaded.json) | V2, 5 → 0 V | 0.070–0.071 V | 4.99–5.00 V |
| [Amplifier](../examples/amplifier.breaded.json) | V2, 2.7 → 2.5 V | 0.94–0.95 V | 1.34–1.35 V |

The switch pulls the collector close to ground. The amplifier's collector
stays above the base voltage at both levels. Its output rises by about 0.395 V
when V2 falls by 0.2 V, a voltage gain of about −1.97 from V2. These
ranges describe nominal simulator readings. Real devices vary.

## Independent numerical reference

The [rectifier](../test/reference/rectifier.cir),
[switch](../test/reference/switch.cir) and
[amplifier](../test/reference/amplifier.cir) are hand-written ngspice
netlists, independent of Breaded's drawing compiler and solver.
The table gives rounded results from **ngspice 42** at 27 °C. The DC
operating point uses the high input level. The currents are positive into
the diode anode or transistor collector and base.

| Example | Output at high input (V) | Output at low input (V) | DC diode or collector current (mA) | DC base (V) | DC base current (µA) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rectifier | 4.140864307 | −0.000000006 | 4.140864 | — | — |
| Switch | 0.070399194 | 4.999999990 | 4.929601 | 0.700026 | 429.997 |
| Amplifier | 0.946776033 | 1.341476083 | 2.026612 | 0.673388 | 20.266 |

The [ngspice manual](https://ngspice.sourceforge.io/docs/ngspice-45-manual.pdf)
describes the D and NPN parameters in §§7.2–7.3 and the `linearize` and
`wrdata` commands in §13.5. With no extra charge-storage or Early-effect
parameters, these circuits test static junction behavior under a changing
drive. They cannot establish switching delay or bandwidth.

## Deriving the operating points

The [tests](../test/semiconductor.test.js) also solve the current balance
directly by bisection. They use volts, amperes and ohms, with thermal
voltage `VT = 0.0258649 V` at 27 °C.

- **Diode.** For saturation current `IS = 10⁻¹² A` and ideality factor
  `N = 1.5`, find the output voltage that makes
  `Vout / 1000 = IS × (exp((Vin − Vout) / (N × VT)) − 1)`.
  This equates the load current to the junction current. See
  [MIT 6.012 Lab 1, Appendix A](https://ocw.mit.edu/courses/6-012-microelectronic-devices-and-circuits-spring-2009/b922db8dfc2be1c57dfe7b870b2c00a8_MIT6_012S09_lab01.pdf#page=5)
  for the ideal equation and the ngspice manual §7.2 for `N`.
- **Transistor.** Use the [Ebers–Moll equations from MIT 6.012, Lecture 18](https://ocw.mit.edu/courses/6-012-microelectronic-devices-and-circuits-spring-2009/2d386b56f03787b1658e6b131ca650bc_MIT6_012S09_lec18.pdf#page=10).
  Let `J(v) = 10⁻¹⁴ × (exp(v / VT) − 1)` A. With forward gain 100 and
  reverse gain 1, the collector current is `J(VB) − 2 × J(VB − VC)`
  and the base current is `J(VB) / 100 + J(VB − VC)`. For each trial
  base voltage VB, find the collector voltage VC at which collector
  current equals `(5 − VC) / R1`. Adjust VB until base current equals
  `(Vin − VB) / R2`. R1 and R2 are 1 kΩ and 10 kΩ for the switch,
  2 kΩ and 100 kΩ for the amplifier.

## Reproduce the checks

Run `npm test` to check both input levels and all 1,001 samples per
example over 10 ms. The step is 10 µs. The analytical checks allow
absolute errors of 0.1 µV and 0.1 nA. A separate diode sweep tightens
the current limit to 0.01 pA at −2 V to check the sign of the 1 pA
reverse leakage.

With `ngspice` on the executable search path, run
`BREADED_NGSPICE=1 npm test` on Linux, as in CI. The extra tests invoke
`ngspice -n -b` in a fresh temporary directory per circuit. They read
`dc.dat` for the operating point and negate source currents to compare
with the device currents. They read `trace.dat` for time in seconds and
input and output in volts, resampled onto the same grid.

Both clocks must agree within 1 ps. The reference pulse takes 1 µs to
change level. Breaded changes instantly, so the ngspice comparison omits
voltage checks at exactly 5 and 10 ms. It checks the other 999 samples
per circuit and the DC readings within 10 µV and 10 nA. This allows for
thermal voltage rounding and ngspice's small numerical conductance across
junctions. The tests compare the unrounded values.

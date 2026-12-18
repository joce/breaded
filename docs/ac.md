# Which frequencies get through?

Load **RC low-pass filter** from **Example circuits** in **Draw circuit**.
The supply swings from −1 V to +1 V a thousand times per second. Its
average is zero, so expect a quiet DC meter. Open **Frequency response**.
The green curve shows how much of the input reaches the output. The
orange curve shows how far the output leads or lags the input.

## Two experiments

1. Keep C1 as the output and move the frequency cursor to the right.
   A capacitor has less opposition to a rapidly changing signal, so a
   smaller share of the voltage falls across it. Near 1.59 kHz the output
   peak is about 0.707 V and the phase is −45°. That lag is one eighth
   of a cycle. Switch the probe to R1 and predict what will happen.
2. Load **RLC resonance** in either editor. An inductor stores energy
   in a magnetic field and opposes a change in current. Here its effect
   cancels the capacitor's at one frequency. Read across R1 near 1.59 kHz.
   The output now peaks at 1 V. Select L1 or C1. Each can see close to
   5 V because their voltage swings point in opposite directions.

The sweep uses **161 logarithmically spaced frequencies**. Enter a tighter
range such as 1500 to 1700 Hz and press **Sweep** to explore the peak.
The cursor snaps to a computed sample. Zero output has undefined phase
and appears as −∞ dB. The plot breaks at phase wraps.

## Time and frequency

Select a supply and choose **Use function generator**. Set the sine,
triangle or square waveform, frequency, peak amplitude and DC offset.
**Apply signal** changes the circuit. Open the oscilloscope and press
**Run**. Sine and triangle start at the offset moving upward. Square
starts high with a 50% duty cycle. The meter uses the offset and treats
an ideal coil as a wire at steady DC. The scope starts coils at zero
current and capacitors at their specified initial voltage.

The frequency sweep applies a sine at each frequency, using the chosen
peak amplitude (1 V for pulse or DC). It ignores startup, offset, waveform
shape and generator frequency. For square or triangle waves use the scope
to see the combined effect of their harmonics.

## Reproduce the measurements

After `npm run build`, pass a saved board or schematic on standard input.
The arguments after `--ac` are output component ID, start Hz, stop Hz and
point count. Voltage polarity is terminal a minus b. Peak volts equal
linear gain times peak input. The JSON fields `db` and `phase` are null
at zero gain.

```powershell
Get-Content -Raw examples/ac-rc.breaded.json | node dist/cli.js --ac C1 10 100000 161 -
Get-Content -Raw examples/ac-rlc-board.breaded.json | node dist/cli.js --ac R1 1591.54943 1591.54943 1 -
Get-Content -Raw examples/ac-rlc.breaded.json | node dist/cli.js --scope 0.00001 1000 -
```

The scope returns samples in seconds and volts with coil currents in
amperes. Use 2–401 points for a sweep or equal endpoints and one point
for an exact frequency. A narrow peak can fall between samples.

## Reference checks and limits

For angular frequency ω = 2πf, both example transfers have the form
1 / (1 + jx). Gain is 1 / √(1 + x²), phase is −atan(x) in radians,
and decibels are 20 log₁₀(gain).

| Output | Components | x | Prediction at 1591.54943 Hz |
| --- | --- | --- | --- |
| RC across C1 | 1 kΩ, 100 nF | ωRC | −3.0103 dB, −45° |
| Series RLC across R1 | 20 Ω, 10 mH, 1 µF | (ωL − 1/(ωC))/R | 0 dB, 0° |

[The AC tests](../test/ac.test.js) compare 81 points from 10 Hz to
100 kHz at 2 V peak and 0.75 V offset. Absolute tolerances for gain,
peak volts and dB are 10⁻⁸ against the formulas and 10⁻⁶ against
[ngspice RC](../test/reference/ac-rc.cir) and
[ngspice RLC](../test/reference/ac-rlc.cir). Phase tolerances are
10⁻⁷° and 10⁻⁵° respectively. With ngspice on PATH, set
`BREADED_NGSPICE=1` and run `npm test` to include the simulator checks.
These checks cover the reference circuits. Extreme ratios, near-zero
signals or very sharp resonances can lose precision.

- AC supports one supply and up to 32 total parts, including switches,
  1 Ω–1 GΩ effective resistors, 1 pF–1 F capacitors and 1 nH–100 H
  ideal inductors. There is no magnetic coupling, winding resistance or
  core saturation. Add a real series resistor to damp a lossless loop.
- Generators and sweeps support 0.1 Hz–1 MHz. Generator peaks must stay
  within ±1000 V. Logic inputs take DC or pulse trains. A scope trace
  with inductors cannot also contain LEDs, junction diodes or transistors.
- The scope samples 100 times per generator cycle by default and requires
  at least 20. A fast LC circuit can start at a finer scale to capture
  ringing between generator cycles. Smooth drives with coils use trapezoidal
  integration with up to 256 internal steps per displayed interval. The
  scope warns when the plotted points could hide the ringing. If the
  calculation would exceed that limit, choose a shorter time per division.
  Other traces use backward
  Euler, which damps oscillations. The RLC check at resonance expects the
  tenth cycle's amplitude within 0.5% of 1 V at the default step.
  Discontinuous changes are sampled on the time grid. A switch cannot
  interrupt stored coil current without a return path.

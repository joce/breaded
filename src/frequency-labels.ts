/** Use the fewest extra digits that distinguish every cursor position.
 * Nine significant digits keep the five narrow-sweep ticks legible. */
export function frequencyLabels(samples: readonly number[]): string[] | undefined {
  for (let digits = 5; digits <= 9; digits++) {
    // Compare in Hz so labels like 1000 Hz and 1 kHz also count as duplicates.
    const rounded = samples.map(hz => Number(hz.toPrecision(digits)));
    if (rounded.some((hz, i) => !Number.isFinite(hz) || hz <= (rounded[i - 1] ?? 0))) continue;
    return rounded.map(hz => {
      // Keep a single unit when zoomed in across a metric boundary.
      const scale = digits > 5 ? rounded[0]! : hz;
      if (scale >= 1e6) return Number((hz / 1e6).toPrecision(digits)) + " MHz";
      if (scale >= 1000) return Number((hz / 1000).toPrecision(digits)) + " kHz";
      return hz + " Hz";
    });
  }
  return undefined;
}

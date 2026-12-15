import type { Html } from "effect/ui/html";
import type { IC } from "./packages.js";

const chips = [
  ["74LS173A", "4-bit register"], ["74LS245", "8-bit bus transceiver"], ["74LS283", "4-bit adder"],
  ["RAM16", "16-byte RAM"], ["EEPROM256", "256-byte EEPROM"],
  ["BCD10", "Decade counter"],
  ["COUNT60", "Seconds or minutes"], ["COUNT24", "Hours"],
  ["BCD-CC", "Decoder · common cathode"], ["BCD-CA", "Decoder · common anode"],
  ["HEX-CC", "Hex decoder · common cathode"],
  ["SEG7-CC", "7-segment · common cathode"], ["SEG7-CA", "7-segment · common anode"],
  ["SEG9-CC", "9-segment · common cathode"], ["SEG9-CA", "9-segment · common anode"],
  ["SEG14-CC", "14-segment · common cathode"], ["SEG14-CA", "14-segment · common anode"],
  ["SEG16-CC", "16-segment · common cathode"], ["SEG16-CA", "16-segment · common anode"],
] as const;

export function chipTools<M>(h: Html.H<M>, chosen: IC["chip"] | null, place: (chip: IC["chip"]) => M, enabled = true) {
  const active = chips.find(([chip]) => chosen === chip);
  const select = h.select.attr("aria-label", "More chips").class("more-chips" + (active ? " placing" : ""))
    .value(active?.[0] ?? "").on("input", ({ value }) => {
      const entry = chips.find(([chip]) => value === chip);
      if (entry) return place(entry[0]);
    });
  return (enabled ? select : select.attr("disabled", "")).children(
    h.option.attrs({ value: "", disabled: "" }).children("More ICs"),
    ...chips.map(([chip, name]) => h.option.attr("value", chip).children(chip + " · " + name)),
  );
}

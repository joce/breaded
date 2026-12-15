import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Project } from "./lesson.js";

export const Message = UiSchema.TaggedEnum({
  SetVoltage: { value: Project.fields.volts },
  SetResistance: { value: Project.fields.ohms },
  ToggleSwitch: {},
  FlipLED: {},
  ChangeView: { view: Project.fields.view },
  Reset: {},
  ToggleGuide: {},
  ToggleProbe: {},
  Probe: { hole: Schema.String },
  SaveResult: { saved: Schema.Boolean, stored: Schema.NullOr(Schema.String) },
  Imported: { project: Project, stored: Schema.String },
  ImportBlocked: {},
  ShowImport: {},
  ShowExport: {},
  Download: {},
  Copy: {},
  ClipboardResult: { copied: Schema.Boolean },
  ChoseFile: { file: Schema.instanceOf(File) },
  FileFailed: {},
  EditImport: { text: Schema.String },
  Load: {},
  Cancel: {},
});
export type Message = typeof Message.Type;

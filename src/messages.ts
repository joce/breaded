import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Project } from "./lesson.js";
import { Action } from "./practice.js";

export const Message = UiSchema.TaggedEnum({
  StartPractice: {},
  Practice: { action: Action },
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

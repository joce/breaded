import * as Schema from "effect/Schema";

// Keep board, package and circuit IDs interchangeable, with space for a pin suffix.
export const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/));

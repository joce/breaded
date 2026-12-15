import { readFileSync } from "node:fs";
import { defaults, evaluate, parseProject } from "./lesson.js";

try {
  if (process.argv.length > 3) throw new Error("Expected one JSON argument or - for stdin.");
  const arg = process.argv[2];
  const project = arg === undefined ? defaults : parseProject(arg === "-" ? readFileSync(0, "utf8") : arg);
  console.log(JSON.stringify(evaluate(project), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid project");
  process.exitCode = 1;
}

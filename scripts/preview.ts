import { readFile } from "node:fs/promises";
import { describePlan, parseVillage } from "../src/planner.ts";

const filename = process.argv[2];
if (!filename) {
  console.error("Usage: npm run preview -- path/to/village.json");
  process.exitCode = 1;
} else {
  try {
    console.log(describePlan(parseVillage(await readFile(filename, "utf8"))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not read the village export");
    process.exitCode = 1;
  }
}

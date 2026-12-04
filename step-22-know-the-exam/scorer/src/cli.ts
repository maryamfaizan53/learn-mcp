import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LAST_STEP, parseAnswerFile } from "./answers";
import { parseAnswerKey, type KeyEntry } from "./key";
import { scoreAll } from "./score";
import { renderReport } from "./report";

// Paths are relative to this scorer folder: the repo root is two levels up.
const scorerDir = join(import.meta.dirname, "..");
const repoRoot = join(scorerDir, "..", "..");
const answersPath = join(scorerDir, "..", "work", "practice-answers.md");
const scoresPath = join(scorerDir, "..", "work", "practice-scores.md");

if (!existsSync(answersPath)) {
  console.error(`No answers yet: create ${answersPath} with one line per step, like "05: 1 B, 2 D, 3 A".`);
  process.exit(1);
}

const key: KeyEntry[] = [];
for (let step = 1; step <= LAST_STEP; step++) {
  const prefix = `step-${String(step).padStart(2, "0")}-`;
  const folder = readdirSync(repoRoot).find((name) => name.startsWith(prefix));
  if (!folder) throw new Error(`no folder starting with ${prefix} in ${repoRoot}`);
  key.push(...parseAnswerKey(readFileSync(join(repoRoot, folder, "README.md"), "utf8"), step));
}

const result = scoreAll(key, parseAnswerFile(readFileSync(answersPath, "utf8")));
writeFileSync(scoresPath, renderReport(result));

const answered = result.byStep.reduce((sum, row) => sum + row.answered, 0);
const right = result.byStep.reduce((sum, row) => sum + row.right, 0);
console.log(`Marked ${answered} of ${key.length} questions: ${right} right. Wrote ${scoresPath}`);

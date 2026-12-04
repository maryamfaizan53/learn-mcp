import { z } from "zod";

// One line per step in work/practice-answers.md, for example
// "05: 1 B, 2 D, 3 A". A question left out of the line is unanswered.
// Headings, blank lines and other notes are skipped; anything that looks
// like an answer line but isn't one is an error, never silently ignored,
// because a skipped line would quietly lower a score.

export class AnswerLineError extends Error {}

const Letter = z.enum(["A", "B", "C", "D"], { error: "a letter must be A, B, C or D" });
const QuestionNumber = z.coerce.number().int().min(1, "a question number must be 1 to 10").max(10, "a question number must be 1 to 10");
// Steps 1 to 21 build the server; steps 22 to 24 (exam preparation) have
// practice questions too, and their scores belong in the same file.
export const LAST_STEP = 24;
const StepNumber = z.coerce.number().int().min(1, `a step must be 01 to ${LAST_STEP}`).max(LAST_STEP, `a step must be 01 to ${LAST_STEP}`);

const AnswerLine = z
  .object({
    step: StepNumber,
    answers: z.array(z.object({ number: QuestionNumber, letter: Letter })).min(1, "a line needs at least one answer"),
  })
  .superRefine((line, ctx) => {
    const seen = new Set<number>();
    for (const answer of line.answers) {
      if (seen.has(answer.number)) {
        ctx.addIssue({ code: "custom", message: `question ${answer.number} is answered twice` });
      }
      seen.add(answer.number);
    }
  });

// A line "is an answer line" if it starts with digits and a colon, or
// with digits and a dash or space - the second form is a likely typo,
// so it is reported instead of skipped.
const LOOKS_LIKE_ANSWER_LINE = /^\s*\d{1,2}\s*[:\-]/;

export type StepAnswers = Map<number, Map<number, string>>;

export function parseAnswerFile(text: string): StepAnswers {
  const result: StepAnswers = new Map();
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    if (!LOOKS_LIKE_ANSWER_LINE.test(raw)) return;
    const match = /^\s*(\d{1,2})\s*:\s*(.*)$/.exec(raw);
    if (!match) {
      throw new AnswerLineError(`line ${lineNo}: expected "NN: 1 B, 2 D, ...", got "${raw.trim()}"`);
    }
    const parts = match[2]!.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
    const answers = parts.map((part) => {
      const pair = /^(\S+)\s+(\S+)$/.exec(part);
      return pair ? { number: pair[1], letter: pair[2]!.toUpperCase() } : { number: part, letter: "" };
    });
    const parsed = AnswerLine.safeParse({ step: match[1], answers });
    if (!parsed.success) {
      const message = parsed.error.issues.map((issue) => issue.message).join("; ");
      throw new AnswerLineError(`line ${lineNo}: ${message} ("${raw.trim()}")`);
    }
    if (result.has(parsed.data.step)) {
      throw new AnswerLineError(`line ${lineNo}: step ${String(parsed.data.step).padStart(2, "0")} appears on more than one line`);
    }
    result.set(parsed.data.step, new Map(parsed.data.answers.map((answer) => [answer.number, answer.letter])));
  });
  return result;
}

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAnswerFile, AnswerLineError } from "../src/answers";
import { parseAnswerKey } from "../src/key";
import { scoreAll } from "../src/score";
import { renderReport } from "../src/report";

const fixtureReadme = readFileSync(join(import.meta.dirname, "fixtures", "step-01-README.md"), "utf8");

describe("parseAnswerKey", () => {
  it("reads number, letter, domain, objective and book link for every answer", () => {
    const key = parseAnswerKey(fixtureReadme, 1);
    expect(key).toHaveLength(3);
    expect(key[0]).toEqual({
      step: 1,
      number: 1,
      letter: "B",
      domain: 8,
      objective: "8.1 Tool Design",
      link: "https://example.com/one",
    });
  });

  it("ignores bold text above the Answers heading (the questions themselves)", () => {
    expect(parseAnswerKey(fixtureReadme, 1).every((entry) => entry.link.startsWith("https://"))).toBe(true);
  });
});

describe("parseAnswerFile", () => {
  it("reads one line per step and skips headings and blank lines", () => {
    const answers = parseAnswerFile("# My answers\n\n01: 1 B, 2 D\n");
    expect(answers.get(1)).toEqual(new Map([[1, "B"], [2, "D"]]));
  });

  it("rejects a letter outside A to D, naming the line", () => {
    expect(() => parseAnswerFile("01: 1 B, 2 E")).toThrow(AnswerLineError);
    expect(() => parseAnswerFile("01: 1 B, 2 E")).toThrow(/line 1/);
  });

  it("rejects a question number outside 1 to 10", () => {
    expect(() => parseAnswerFile("01: 11 A")).toThrow(/line 1/);
  });

  it("rejects a malformed line instead of skipping it", () => {
    expect(() => parseAnswerFile("01 - 1 B")).toThrow(/line 1/);
  });

  it("rejects the same question answered twice on one line", () => {
    expect(() => parseAnswerFile("01: 1 B, 1 C")).toThrow(/question 1/);
  });

  it("accepts the exam-preparation steps 22 to 24, and rejects a step after 24", () => {
    expect(parseAnswerFile("24: 1 A").get(24)).toEqual(new Map([[1, "A"]]));
    expect(() => parseAnswerFile("25: 1 A")).toThrow(/01 to 24/);
  });

  it("rejects the same step on two lines", () => {
    expect(() => parseAnswerFile("01: 1 B\n01: 2 C")).toThrow(/line 2/);
  });
});

describe("scoreAll", () => {
  // Fixture: question 1 right (B), question 2 wrong (D, key C), question 3 unanswered.
  const key = parseAnswerKey(fixtureReadme, 1);
  const result = scoreAll(key, parseAnswerFile("01: 1 B, 2 D"));

  it("counts right, wrong and unanswered by step", () => {
    expect(result.byStep).toEqual([{ step: 1, total: 3, answered: 2, right: 1 }]);
  });

  it("counts by domain, and the domain totals add up to the step totals", () => {
    const d8 = result.byDomain.find((row) => row.domain === 8)!;
    const d2 = result.byDomain.find((row) => row.domain === 2)!;
    expect(d8).toMatchObject({ answered: 1, right: 1 });
    expect(d2).toMatchObject({ answered: 1, right: 0 });
    const answered = result.byDomain.reduce((sum, row) => sum + row.answered, 0);
    expect(answered).toBe(result.byStep[0]!.answered);
  });

  it("lists only answered wrong questions as missed, never unanswered ones", () => {
    expect(result.missed).toEqual([
      { step: 1, number: 2, objective: "2.3 Configuration and SDLC Integration", link: "https://example.com/two" },
    ]);
  });

  it("renders a report that never contains question text", () => {
    const report = renderReport(result);
    expect(report).toContain("| 01 | 3 | 2 | 1 |");
    expect(report).toContain("https://example.com/two");
    expect(report).not.toContain("never copy");
  });
});

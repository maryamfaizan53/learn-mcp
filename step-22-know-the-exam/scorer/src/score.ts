import type { StepAnswers } from "./answers";
import type { KeyEntry } from "./key";

export interface Counts { total: number; answered: number; right: number }
export interface StepRow extends Counts { step: number }
export interface DomainRow extends Counts { domain: number }
export interface ObjectiveRow extends Counts { objective: string; domain: number }
export interface Missed { step: number; number: number; objective: string; link: string }
export interface ScoreResult { byStep: StepRow[]; byDomain: DomainRow[]; byObjective: ObjectiveRow[]; missed: Missed[] }

export function scoreAll(key: KeyEntry[], answers: StepAnswers): ScoreResult {
  const steps = new Map<number, StepRow>();
  const domains = new Map<number, DomainRow>();
  const objectives = new Map<string, ObjectiveRow>();
  const missed: Missed[] = [];

  for (const entry of key) {
    const given = answers.get(entry.step)?.get(entry.number);
    const answered = given !== undefined;
    const right = given === entry.letter;

    const step = steps.get(entry.step) ?? { step: entry.step, total: 0, answered: 0, right: 0 };
    const domain = domains.get(entry.domain) ?? { domain: entry.domain, total: 0, answered: 0, right: 0 };
    const objective = objectives.get(entry.objective) ?? { objective: entry.objective, domain: entry.domain, total: 0, answered: 0, right: 0 };
    for (const row of [step, domain, objective]) {
      row.total++;
      if (answered) row.answered++;
      if (right) row.right++;
    }
    steps.set(entry.step, step);
    domains.set(entry.domain, domain);
    objectives.set(entry.objective, objective);

    if (answered && !right) {
      missed.push({ step: entry.step, number: entry.number, objective: entry.objective, link: entry.link });
    }
  }

  return {
    byStep: [...steps.values()].sort((a, b) => a.step - b.step),
    byDomain: [...domains.values()].sort((a, b) => a.domain - b.domain),
    byObjective: [...objectives.values()].sort((a, b) => a.objective.localeCompare(b.objective, undefined, { numeric: true })),
    missed,
  };
}

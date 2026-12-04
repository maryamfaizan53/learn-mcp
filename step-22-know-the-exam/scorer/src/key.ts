// Reads the answer key from a step README's "### Answers" section. Each
// answer looks like:
//   **3. A.** Why. *Domain 8, Tools and MCP (8.2 MCP Servers). Read:* [title](https://...)
// Only the number, letter, domain, objective and book link are kept - the
// explanation and the questions themselves never leave the README.

export interface KeyEntry {
  step: number;
  number: number;
  letter: string;
  domain: number;
  objective: string;
  link: string;
}

export class AnswerKeyError extends Error {}

export function parseAnswerKey(readme: string, step: number): KeyEntry[] {
  const start = readme.indexOf("### Answers");
  if (start === -1) throw new AnswerKeyError(`step ${step}: no "### Answers" section`);
  const section = readme.slice(start);
  const entries: KeyEntry[] = [];
  for (const line of section.split(/\r?\n/)) {
    const answer = /^\*\*(\d+)\. ([A-D])\.\*\*/.exec(line);
    if (!answer) continue;
    const domain = /\*Domain (\d)\b/.exec(line);
    const objective = /\((\d\.\d [^)]+)\)/.exec(line);
    const link = /\]\((https?:\/\/[^)\s]+)\)/.exec(line);
    if (!domain || !objective || !link) {
      throw new AnswerKeyError(`step ${step}, answer ${answer[1]}: missing domain, objective or book link`);
    }
    entries.push({
      step,
      number: Number(answer[1]),
      letter: answer[2]!,
      domain: Number(domain[1]),
      objective: objective[1]!,
      link: link[1]!,
    });
  }
  return entries;
}

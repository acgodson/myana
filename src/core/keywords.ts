// Registry search boxes are keyword matchers, so a full sentence finds nothing.
// Pick the few words that carry the task.
const GENERIC = new Set(('a an and are as at be by can do for from has have i in is it its me my of on or our that the this ' +
  'to we with you your will would should into using use via not no any all find agent agents need want get give return ' +
  'short quick please help some one new make create produce within budget task tool service provider').split(' '));

export function keywords(task: string, max = 4): string[] {
  const seen = new Set<string>();
  for (const w of task.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []) if (!GENERIC.has(w)) seen.add(w);
  return [...seen].sort((a, b) => b.length - a.length).slice(0, max);
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well a result answers what is typed, 0 to hide it. Every word typed must be in its name or in the rest (its
 * project, domain, image); starting a word of the name comes first.
 */
export function rank(typed: string, name: string, rest: string[] = []): number {
  const typedWords = wordsOf(typed);
  const starts = (words: string[]) => typedWords.every((t) => words.some((w) => w.startsWith(t)));
  const all = [name, ...rest].join(" ");
  if (starts(wordsOf(name))) return 1;
  if (starts(wordsOf(all))) return 0.7;
  return typedWords.every((t) => all.toLowerCase().includes(t)) ? 0.4 : 0;
}

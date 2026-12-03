/** Les erreurs du cœur Rust ont la forme « message clair \n--\n détail technique ». */
export function splitError(raw: string): { text: string; details?: string } {
  const [text, ...rest] = raw.split("\n--\n");
  const details = rest.join("\n--\n");
  return details ? { text, details } : { text };
}

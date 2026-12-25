// How a review file is read. The merge gate and the branch scan share these rules.

/** The only names an author can have. Any other spelling is unknown, so nobody can pass their own work under another name. */
const NAMES = ['ATLAS', 'T1', 'T2', 'COS'];

/** `said` leaves out code blocks: a PASS shown as an example is not a PASS. A no is looked for in every line. */
export function readReview(text) {
  let fenced = false; const lines = text.split(/\r?\n/).map(l => l.trim());
  const said = lines.filter(l => { if (/^(?:```|~~~)/.test(l)) { fenced = !fenced; return false; } return !fenced; });
  const authors = lines.filter(l => /^AUTHOR:/i.test(l)).flatMap(l => l.slice(7).split(',')).map(a => a.trim().toUpperCase());
  return { lines, said, authors, known: authors.length > 0 && authors.every(a => NAMES.includes(a)) };
}

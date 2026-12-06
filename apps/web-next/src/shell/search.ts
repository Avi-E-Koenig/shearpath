// A list's search on a phone (#254), as the grid's quick filter searches on a larger screen: a row
// matches when every word of the search is in one of its fields, ignoring case.

/** Whether a row with these fields' texts matches `search`. */
export function matchesSearch(texts: readonly string[], search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const fields = texts.map((text) => text.toLowerCase());
  return words.every((word) => fields.some((field) => field.includes(word)));
}

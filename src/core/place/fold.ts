/**
 * Folding names for search: "São Paulo", "SAO PAULO" and "sao-paulo" all become
 * "sao paulo". The same rules as `fold` in pipeline/src/orrery_pipeline/data/cities.py,
 * which uses them to drop duplicate alternate names.
 */

/** Latin letters that Unicode does not decompose into a base letter and an accent. */
const UNDECOMPOSED: Readonly<Record<string, string>> = {
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
  ħ: 'h',
  ŧ: 't',
};

const UNDECOMPOSED_RE = /[ßøæœłđðþıħŧ]/g;
/** Punctuation searching treats as a space ("Saint-Étienne", "Val-d'Or"). */
const SEPARATOR_RE = /[-‐‑'’`.]/g;
const MARKS_RE = /\p{M}+/gu;
const SPACES_RE = /\s+/g;

export function foldName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(MARKS_RE, '')
    .toLowerCase()
    .replace(UNDECOMPOSED_RE, (c) => UNDECOMPOSED[c] ?? c)
    .replace(SEPARATOR_RE, ' ')
    .replace(SPACES_RE, ' ')
    .trim();
}

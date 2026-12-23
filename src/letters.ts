// Single letters, and the plain ways of writing them. Nothing here needs Node, so it also runs in a browser.

const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
export const letters = (text: string): string[] => Array.from(segmenter.segment(text), (part) => part.segment);

export const dropMarks = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

// Plain spellings that taking off a mark does not give. The usual one stands first.
const spellings: Record<string, string[]> = {
  ł: ['l'], ø: ['o', 'oe'], đ: ['d', 'dj'], ß: ['ss'], þ: ['th'], ð: ['d'], ħ: ['h'], ı: ['i'], æ: ['ae'], œ: ['oe'],
  ä: ['a', 'ae'], ö: ['o', 'oe'], ü: ['u', 'ue'], å: ['a', 'aa'],
};

/** The text in plain letters: marks taken off, and letters that have none spelled out, ł as l and Þ as Th. */
export const transliterate = (text: string): string =>
  dropMarks(text).replace(/[łøđßþðħıæœ]/gi, (c) => {
    const [plain] = spellings[c.toLowerCase()];
    return c === c.toLowerCase() ? plain : plain[0].toUpperCase() + plain.slice(1);
  });

/** Every plain way of writing one letter, in small letters: ü as u or ue. None for a letter such as 王. */
export function plainForms(letter: string): string[] {
  const small = letter.toLowerCase();
  const bare = dropMarks(small);
  const forms = [bare, ...(spellings[small] ?? []), ...(spellings[bare] ?? [])];
  return [...new Set(forms)].filter((form) => /^[a-z0-9]+$/.test(form));
}

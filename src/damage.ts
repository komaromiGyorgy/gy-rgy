// The catalogue of ways software damages text. Nothing here needs Node, so it also runs in a browser.
import { dropMarks, transliterate } from './letters.ts';
import { readLink } from './link.ts';

export interface Damage {
  id: string;
  title: string;
  what: string;
  fix: string;
  /** Every variant of the damage on this text. Empty when it changes nothing. */
  apply(text: string): string[];
  /** Whether it can turn `text` into `seen`, for a damage with more variants than `apply` can list. */
  fits?(text: string, seen: string): boolean;
}

const utf8 = new TextEncoder();
const readUtf8 = new TextDecoder('utf-8');

interface CodePage {
  chars: string[];
  bytes: Map<string, number>;
}

// The encoders are the decoders turned round: ask the decoder what each of the 256 bytes is.
function codePage(label: string): CodePage {
  const all = Uint8Array.from({ length: 256 }, (_, byte) => byte);
  // Node 22.18 reads 0x80 to 0x9F of Windows-1252 as control characters, except when it streams.
  const decoder = new TextDecoder(label);
  const chars = [...decoder.decode(all, { stream: true }) + decoder.decode()];
  return { chars, bytes: new Map(chars.map((char, byte) => [char, byte])) };
}

export const western = codePage('windows-1252');
export const central = codePage('windows-1250');

/** The bytes of the text in a one-byte code page, or null when a letter is not in it. */
export function encode(text: string, page: CodePage): number[] | null {
  const out: number[] = [];
  for (const char of text) {
    const byte = page.bytes.get(char);
    if (byte === undefined) return null;
    out.push(byte);
  }
  return out;
}

const decode = (bytes: number[], page: CodePage): string => bytes.map((byte) => page.chars[byte]).join('');

const hex = (number: number, width = 2): string => number.toString(16).toUpperCase().padStart(width, '0');
const isAscii = (char: string): boolean => char.codePointAt(0)! < 128;
const hasNonAscii = (text: string): boolean => /[^\x00-\x7f]/.test(text);
const known = [isAscii, (c: string) => western.bytes.has(c), (c: string) => central.bytes.has(c)];

const marks: Record<string, string> = {
  '\u0300': 'grave', '\u0301': 'acute', '\u0302': 'circ', '\u0303': 'tilde', '\u0304': 'macr', '\u0306': 'breve',
  '\u0307': 'dot', '\u0308': 'uml', '\u030a': 'ring', '\u030b': 'dblac', '\u030c': 'caron', '\u0327': 'cedil',
  '\u0328': 'ogon',
};
const namedLetters: Record<string, string> = {
  ß: 'szlig', æ: 'aelig', Æ: 'AElig', ø: 'oslash', Ø: 'Oslash', þ: 'thorn', Þ: 'THORN', ð: 'eth', Ð: 'ETH',
  đ: 'dstrok', Đ: 'Dstrok', ł: 'lstrok', Ł: 'Lstrok', ı: 'imath', œ: 'oelig', Œ: 'OElig',
};

// HTML has no name for these, although it has one for the same mark on other letters.
const nameless = new Set('ĔĕģĬĭŎŏ');

const names = new Map<string, string | null>();

/** The HTML name of a letter (ö is "ouml"), or null when it has none that we know. */
export function entityName(char: string): string | null {
  let name = names.get(char);
  if (name === undefined) names.set(char, (name = lookUp(char)));
  return name;
}

function lookUp(char: string): string | null {
  if (namedLetters[char]) return namedLetters[char];
  if (char.codePointAt(0)! > 0x17f || nameless.has(char)) return null;
  const [base, mark, more] = char.normalize('NFD');
  if (more || !mark || !/[a-z]/i.test(base) || !marks[mark]) return null;
  return base + marks[mark];
}

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (text: string, apostrophe: string, other: (char: string) => string): string =>
  text.replace(/[&<>"']|[^\x00-\x7f]/gu, (c) => (c === "'" ? apostrophe : (escapes[c] ?? other(c))));

const jsonCodes = (text: string, pattern: RegExp, upper: boolean): string =>
  text.replace(pattern, (c) => {
    const code = c.charCodeAt(0).toString(16).padStart(4, '0');
    return '\\u' + (upper ? code.toUpperCase() : code);
  });

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

function mailQ(word: string): string {
  return Array.from(utf8.encode(word), (byte) => {
    if (byte === 32) return ' ';
    const char = String.fromCharCode(byte);
    return byte > 32 && byte < 127 && !'=?_'.includes(char) ? char : '=' + hex(byte);
  }).join('').replaceAll(' ', '_');
}

function quotedPrintable(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (byte) =>
    byte >= 32 && byte < 127 && byte !== 61 ? String.fromCharCode(byte) : '=' + hex(byte)).join('');
}

// PDFKit maps a few letters into the WinAnsi code page and writes every other one as its own number.
const winAnsi = new Map(western.chars.slice(0x80, 0xa0).map((c, i) => [c.codePointAt(0)!, 0x80 + i]));

function hexShift(text: string): string[] {
  const codes = Array.from(text, (c) => winAnsi.get(c.codePointAt(0)!) ?? c.codePointAt(0)!);
  if (!codes.some((code) => code > 0xff)) return [];
  // A kerning pair ends a run of hex digits, and a run of odd length is padded with 0.
  // Where the runs end depends on the font, so every place is tried.
  let runs = [''];
  codes.forEach((code, i) => {
    const digits = code.toString(16).padStart(2, '0');
    runs = runs.flatMap((run) => {
      const next = run + digits;
      return next.length % 2 && i < codes.length - 1 ? [next, next + '0'] : [next];
    }).slice(0, 200);
  });
  return runs.flatMap((run) => {
    const even = run.length % 2 ? run + '0' : run;
    const raw = decode(Array.from({ length: even.length / 2 }, (_, i) => parseInt(even.slice(i * 2, i * 2 + 2), 16)), western);
    // What a reader of the page sees: bytes without a letter become a gap.
    const shown = raw.replace(/[\x00-\x20\x7f\x81\x8d\x8f\x90\x9d]+/g, ' ').trim();
    return [raw, shown];
  });
}

function cut(text: string): string[] {
  const chars = Array.from(text);
  const out: string[] = [];
  for (let n = chars.length - 1; n >= 2; n--) {
    const head = chars.slice(0, n).join('');
    out.push(head, head.trimEnd());
    // A cut that counts bytes can land inside the next letter.
    if (utf8.encode(chars[n]).length > 1) out.push(head + '\uFFFD');
  }
  return out;
}

const capital = (word: string): string => {
  const [first = '', ...rest] = word;
  return first.toUpperCase() + rest.join('').toLowerCase();
};

function reorder(text: string): string[] {
  const words = text.split(' ').filter(Boolean);
  return words.slice(1).flatMap((_, i) => {
    const front = words.slice(i + 1).join(' ');
    const back = words.slice(0, i + 1).join(' ');
    return [`${front} ${back}`, `${front}, ${back}`];
  });
}

interface Slug {
  text: string;
  left: 'all' | 'some' | 'none';
}

let slugsOf: { text: string; made: Slug[] } = { text: '', made: [] };

/** The links that code makes of a text: from its letters as they are, without their marks, or written plainly. */
function slugs(text: string): Slug[] {
  if (slugsOf.text === text) return slugsOf.made;
  const made = [text, dropMarks(text), transliterate(text)].flatMap((base): Slug[] => {
    const low = base.toLowerCase();
    const slug = low.replace(/[^a-z0-9]+/g, '-');
    // Only the capitals are gone: that needs no link to explain it.
    if (slug === text.toLowerCase()) return [];
    const left = !/[a-z0-9]/.test(slug) ? 'none' : /(?![\x00-\x7f])[\p{L}\p{N}]/u.test(low) ? 'some' : 'all';
    return [{ text: slug, left }, { text: slug.replace(/^-|-$/g, ''), left }];
  });
  slugsOf = { text, made };
  return made;
}
const slugsWith = (left: Slug['left']) => (text: string) =>
  slugs(text).filter((slug) => slug.left === left).map((slug) => slug.text);

/** Whether a word that looks like a link was made from the name, however that was done, and with which fault. */
const fitsAs = (fault: 'slug' | 'link-letters' | 'mark-left') => (name: string, seen: string): boolean => {
  if (name.length > 200 || seen.length > name.length * 4 + 20) return false;
  if (seen !== seen.toLowerCase() || !/^[\p{L}\p{M}\p{N}]*[-_.][\p{L}\p{M}\p{N}_.-]*$/u.test(seen)) return false;
  const { kept, lost, marks, strange, turned } = readLink(name, seen);
  if (!kept || strange || turned) return false;
  return fault === (lost.length ? 'link-letters' : marks.length ? 'mark-left' : 'slug');
};

// These change nothing in plain ASCII. Saying so at once keeps the search quick.
const asciiSafe = new Set(['utf8-as-1252', 'utf8-as-1250', '1250-as-1252', 'not-utf8', 'question-marks', 'low-byte',
  'hex-shift', 'no-accents', 'letters-dropped', 'link-letters', 'link-empty', 'mark-left', 'mail-word', 'quoted-printable',
  'decomposed', 'cedilla']);

function damage(id: string, title: string, what: string, fix: string, variants: (text: string) => (string | null)[],
  fits?: Damage['fits']): Damage {
  return {
    id, title, what, fix, fits,
    apply: (text) => (asciiSafe.has(id) && !hasNonAscii(text) ? []
      : [...new Set(variants(text))].filter((v): v is string => v !== null && v !== text)),
  };
}

const readAs = (page: CodePage) => (text: string) => [decode([...utf8.encode(text)], page)];

export const damages: Damage[] = [
  damage('utf8-as-1252', 'UTF-8 read as Windows-1252',
    'The bytes were written as UTF-8 and read as Windows-1252, the Western European code page. Look for a database connection, a file import or an HTTP response that does not name its character set.',
    'Say UTF-8 on both sides: the database connection, the file reader and the Content-Type header.',
    readAs(western)),
  damage('utf8-as-1250', 'UTF-8 read as Windows-1250',
    'The bytes were written as UTF-8 and read as Windows-1250, the Windows code page for Hungarian, Polish, Czech and Romanian. A Windows program set to one of those languages can do this with a text file that does not say it is UTF-8.',
    'Say UTF-8 where the text is read. A CSV file meant for Excel should start with a byte order mark.',
    readAs(central)),
  damage('1250-as-1252', 'Central European bytes read as Western ones',
    'The text was stored in the Central European code page, Windows-1250, and read with the Western one. It comes from old exports and databases that do not record which code page they use.',
    'Decode those bytes as Windows-1250 where they come in, and keep everything in UTF-8 after that.',
    (text) => {
      const bytes = encode(text, central);
      return [bytes && decode(bytes, western)];
    }),
  damage('not-utf8', 'One-byte text read as UTF-8',
    'A file or a field holds one byte per letter and the reader expects UTF-8. The byte is not valid UTF-8, so the reader puts \uFFFD in its place.',
    'Write UTF-8, or tell the reader which code page the bytes are really in.',
    (text) => [western, central].map((page) => {
      const bytes = encode(text, page);
      const read = bytes && readUtf8.decode(Uint8Array.from(bytes));
      // Bytes that happen to be good UTF-8 come out right: that is a repair, not damage.
      return read?.includes('\uFFFD') ? read : null;
    })),
  damage('question-marks', 'Letters the target does not have',
    'The text went into a character set without these letters, and ? was written instead. A database column, a connection or an export that is not Unicode does this.',
    'Make the column, the connection and the export Unicode. The letters are gone, so stored names have to be entered again.',
    (text) => known.map((has) => Array.from(text, (c) => (has(c) ? c : '?')).join(''))),
  damage('low-byte', 'Only the low byte was kept',
    "Node does this with the 'latin1' and 'ascii' encodings.",
    'Write UTF-8, and say UTF-8 where the text is read.',
    (text) => {
      const low = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i) & 0xff);
      return [String.fromCharCode(...low), decode(low, western)];
    }),
  damage('hex-shift', 'A letter too big for a built-in PDF font',
    'PDFKit does this with its built-in fonts, Helvetica among them. It writes a letter it does not have as three or four hex digits instead of two, and three digits push what follows out of step.',
    "Give the PDF a font file that has the letter: doc.font('path/to/font.ttf').",
    hexShift),
  damage('no-accents', 'Accents removed',
    'Code removed the marks on purpose, to help search, sorting or an old system, and the result was kept as the name.',
    'Keep the name as it was typed. Remove marks only in a separate copy used for searching.',
    (text) => [dropMarks(text), transliterate(text)]),
  damage('letters-dropped', 'Unknown letters deleted',
    'A filter kept only the letters it knew and threw the rest away. Look for a pattern such as [^a-zA-Z] in an input check.',
    'Do not filter names. If you must, match letters with \\p{L} and \\p{M} and the u flag, and let spaces, hyphens and apostrophes through.',
    (text) => known.map((has) => Array.from(text).filter(has).join(''))),
  damage('slug', 'Turned into a link',
    'The name was made into part of a link: small letters without marks, and a hyphen for everything in between.',
    'Never show a slug as the name. Keep the real name next to the link.',
    slugsWith('all'), fitsAs('slug')),
  damage('link-letters', 'Letters lost in a link',
    'The code that makes the link keeps a to z and throws the rest away. Taking the marks off first saves á and ö, but not ł, ø, đ, ß, þ, ð, æ, œ and ı: those are letters of their own, with no mark to take off.',
    "Write ł as l, ß as ss and þ as th first, then take the marks off with normalize('NFD') and /\\p{M}/gu, and only then replace the rest.",
    slugsWith('some'), fitsAs('link-letters')),
  damage('link-empty', 'Nothing of the name is left in the link',
    'The code that makes the link keeps a to z and throws the rest away. Of a name in another alphabet nothing is left, or only a stand-in such as member. A spelling in Latin letters, such as wang-xiao-ming, is fine, but gy-rgy cannot tell it from a stand-in.',
    'Let the letters of every alphabet through, with \\p{L} and \\p{N} instead of a-z: an address can hold them. Or spell the name in Latin letters first.',
    slugsWith('none')),
  damage('mark-left', 'A mark stayed behind',
    'toLowerCase() turns İ into two characters, an i and a dot above it. Code that never takes marks off, or looks at one character at a time, leaves the dot in. The text looks right and is not equal to the same text without the dot.',
    "Change to lower case first, then take the marks off the whole text: text.toLowerCase().normalize('NFD').replace(/\\p{M}/gu, ''). Show a name as it was typed.",
    (text) => (text.includes('İ') ? [text.toLowerCase()] : []), fitsAs('mark-left')),
  damage('html-entities', 'HTML codes shown as text',
    'The text was escaped for HTML twice, or escaped and then shown somewhere that is not HTML, such as a mail subject, a CSV file or a PDF.',
    'Store the plain name. Escape it once, only while writing HTML.',
    (text) => {
      if (!/[&<>"']|[^\x00-\x7f]/.test(text)) return [];
      const decimal = (c: string) => `&#${c.codePointAt(0)};`;
      const hexCode = (c: string) => `&#x${c.codePointAt(0)!.toString(16)};`;
      const named = (c: string) => (entityName(c) ? `&${entityName(c)};` : decimal(c));
      const apostrophes = text.includes("'") ? ['&#39;', '&#x27;', '&apos;', '&#039;', "'"] : ["'"];
      const others = hasNonAscii(text) ? [(c: string) => c, named, decimal, hexCode] : [(c: string) => c];
      return apostrophes.flatMap((apostrophe) => others.map((other) => escapeHtml(text, apostrophe, other)));
    }),
  damage('url-codes', 'Link codes shown as text',
    'The text was encoded to travel in a link or a form and never decoded.',
    'Decode it once where it arrives. URLSearchParams also turns + into a space; decodeURIComponent does not.',
    (text) => {
      if (/^[\w.~-]*$/.test(text)) return [];
      // A lone half of a surrogate pair cannot be encoded, so it is replaced first.
      const encoded = encodeURIComponent(readUtf8.decode(utf8.encode(text)));
      const strict = encoded.replace(/[!'()*]/g, (c) => '%' + hex(c.charCodeAt(0)));
      const forms = [encoded, strict, encoded.replace(/%[0-9A-F]{2}/g, (code) => code.toLowerCase())];
      return forms.flatMap((form) => [form, form.replaceAll('%20', '+')]);
    }),
  damage('json-escapes', 'JSON codes shown as text',
    'Many JSON writers put letters outside ASCII as \\u codes. That is fine inside JSON and wrong once the text is cut out of it without a JSON reader.',
    'Read JSON with JSON.parse, not with string functions.',
    (text) => [jsonCodes(text, /[^\x00-\x7f]/g, false), jsonCodes(text, /[^\x00-\x7f]|'/g, true)]),
  damage('mail-word', 'Mail header not decoded',
    'Mail headers carry letters outside ASCII as encoded words. The reader did not decode them, or the sender encoded a header that was already encoded.',
    'Use a mail library to write and to read headers, and encode once.',
    (text) => {
      if (!hasNonAscii(text)) return [];
      return ['UTF-8', 'utf-8'].flatMap((charset) => {
        const q = (word: string) => `=?${charset}?Q?${mailQ(word)}?=`;
        const b = (word: string) => `=?${charset}?B?${base64(utf8.encode(word))}?=`;
        return [q, b].flatMap((word) => [word(text), text.split(' ').map((w) => (hasNonAscii(w) ? word(w) : w)).join(' ')]);
      });
    }),
  damage('quoted-printable', 'Mail body not decoded',
    'Mail bodies often travel as quoted-printable. These bytes were shown without decoding them.',
    'Decode the body as its Content-Transfer-Encoding header says.',
    (text) => {
      if (!hasNonAscii(text)) return [];
      const bytes = encode(text, western);
      return [quotedPrintable(utf8.encode(text)), bytes && quotedPrintable(bytes)];
    }),
  damage('decomposed', 'Looks right, is stored differently',
    'The letter is stored as a plain letter followed by a separate mark. It looks right, but searching and comparing with the one-character form fail.',
    "Call normalize('NFC') on names as they come in.",
    (text) => [text.normalize('NFD')]),
  damage('cedilla', 'Turkish letters in a Romanian name',
    'Romanian Ș and Ț have a comma below. Older code pages such as Windows-1250 only have Ş and Ţ with a cedilla, and Ş is the Turkish letter.',
    'Stay in UTF-8 all the way, and turn the cedilla forms back into comma forms in Romanian names.',
    (text) => [text.replace(/[ȘșȚț]/g, (c) => ({ Ș: 'Ş', ș: 'ş', Ț: 'Ţ', ț: 'ţ' })[c]!)]),
  damage('cut', 'Cut short',
    'A column, a form field or a file format has a length limit. A limit that counts bytes can cut the last letter in half.',
    'Raise the limit, or refuse input that is too long instead of cutting it. Count letters, not bytes.',
    cut),
  damage('capitals', 'Capitals changed',
    "Code changed the case of the name: all capitals, or a title-case function that does not know names such as O'Connor or van der Berg.",
    'Show the name exactly as it was typed.',
    (text) => [
      text.toUpperCase(),
      text.toLowerCase(),
      text.split(' ').map(capital).join(' '),
      text.replace(/[\p{L}\p{M}]+/gu, capital),
      capital(text),
    ]),
  damage('order', 'Name order changed',
    'The parts of the name changed places. Hungarian puts the family name first, so code that prints the given name and then the family name changes the name.',
    'Keep the full name as one field, written the way its owner writes it.',
    reorder),
];

export function byId(id: string): Damage {
  const found = damages.find((entry) => entry.id === id);
  if (!found) throw new Error(`no damage called ${id}`);
  return found;
}

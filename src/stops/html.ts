// Just enough HTML reading to see what a browser would show as text.
import { entityName, western } from '../damage.ts';

const named = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\xa0'],
  ['lsquo', '‘'], ['rsquo', '’'], ['ldquo', '“'], ['rdquo', '”'], ['ndash', '–'], ['mdash', '—'], ['hellip', '…']]);
for (let code = 0xa0; code <= 0x17f; code++) {
  const name = entityName(String.fromCharCode(code));
  if (name) named.set(name, String.fromCharCode(code));
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, entity: string) => {
    if (entity[0] !== '#') return named.get(entity) ?? all;
    const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (code >= 0x80 && code <= 0x9f) return western.chars[code];
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const token = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<![^>]*>|([^<]+|<)/gi;
const empty = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const block = new Set(('address article aside blockquote body br dd div dl dt fieldset figure footer form h1 h2 h3 h4 h5 h6 ' +
  'head header hr li main nav ol p pre section table td th title tr ul').split(' '));

function attributes(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, double, single, bare] of source.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) {
    found.set(name.toLowerCase(), decodeEntities(double ?? single ?? bare ?? ''));
  }
  return found;
}

function matcher(selector: string): (tag: string, source: string) => boolean {
  const parts = /^([a-z][a-z0-9-]*)?((?:[#.][\w-]+)*)$/i.exec(selector);
  if (!parts || !selector) throw new Error(`page() understands tag, #id and .class, not "${selector}"`);
  const [, wanted, rest] = parts;
  const needs = rest.match(/[#.][\w-]+/g) ?? [];
  return (tag, source) => {
    if (wanted && wanted.toLowerCase() !== tag) return false;
    const found = attributes(source);
    const classes = (found.get('class') ?? '').split(/\s+/);
    return needs.every((need) => (need[0] === '#' ? found.get('id') === need.slice(1) : classes.includes(need.slice(1))));
  };
}

const tidy = (text: string) =>
  text.split('\n').map((line) => line.replace(/[ \t\r\f]+/g, ' ').replace(/^ | $/g, '')).filter(Boolean).join('\n');

export interface Element {
  text: string;
  /** Where it leads, when it is a link. */
  href?: string;
}

/** The first element that matches, or the whole page. Null when nothing matches. */
export function htmlElement(html: string, selector?: string): Element | null {
  const matches = selector === undefined ? null : matcher(selector);
  let text = '';
  let depth = matches ? 0 : 1;
  let inside = '';
  let href: string | undefined;
  for (const [, skipped, closing, name, source, words] of html.matchAll(token)) {
    if (words !== undefined) {
      if (depth) text += decodeEntities(words.replace(/[\r\n]+/g, ' '));
      continue;
    }
    if (skipped || !name) continue;
    const tag = name.toLowerCase();
    if (depth && block.has(tag)) text += '\n';
    if (!matches) continue;
    if (!depth && !closing && matches(tag, source)) {
      const found = attributes(source);
      if (empty.has(tag)) return { text: found.get('value') ?? '' };
      href = found.get('href');
      inside = tag;
      depth = 1;
    } else if (depth && tag === inside) {
      depth += closing ? -1 : 1;
      if (!depth) return { text: tidy(text), href };
    }
  }
  return depth ? { text: tidy(text), href } : null;
}

export const htmlText = (html: string, selector?: string): string | null => htmlElement(html, selector)?.text ?? null;

/** The name itself when the text differs from it only in white space that a browser draws as one space. */
export function asDrawn(text: string, name: string): string {
  return text.replace(/\s+/g, ' ').trim() === name ? name : text;
}

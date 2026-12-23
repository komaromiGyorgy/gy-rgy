// A mail, a page or a PDF holds the name in more places than one. An address made from it is not the name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findName } from '../src/explain.ts';
import { judge } from '../src/run.ts';

const said = (name: string, text: string) => {
  const { seen, whole, steps } = judge(name, { text, document: true });
  return { seen, whole, steps: steps.map((step) => step.id) };
};
const name = 'Komáromi György';
const whole = { seen: name, whole: true, steps: [] };

const fine: [string, string][] = [
  ['a careful link', 'Your public profile: http://localhost:3000/members/1/komaromi-gyorgy'],
  ['a careless link', 'Your page: https://example.test/m/kom-romi-gy-rgy, please share it.'],
  ['an address without https', 'Go to www.example.test/kom-romi-gy-rgy or example.test/m/kom-romi-gy-rgy'],
  ['a path', 'Saved as /badges/kom-romi-gy-rgy.pdf (or "/m/kom-romi-gy-rgy").'],
  ['an e-mail address', 'We write to gyorgy.komaromi@example.test and <komaromi-gyorgy@example.test>'],
  ['a coded address', 'https://example.test/?name=Kom%C3%A1romi+Gy%C3%B6rgy'],
  ['a link that stands there as text', 'Profile: komaromi-gyorgy'],
  ['a careless link that stands there as text', 'badge-kom-romi-gy-rgy.pdf'],
  ['a link with the other order', 'gyorgy-komaromi'],
  ['a heading in capitals', 'MEMBER KOMÁROMI GYÖRGY'],
];
for (const [what, line] of fine) {
  test(`${what} next to the whole name is no damage`, () => {
    assert.deepEqual(said(name, `Dear ${name},\n\nwelcome to the club.\n${line}\n`), whole);
    assert.deepEqual(said(name, `${line}\nDear ${name}`), whole);
  });
}

const broken: [string, string, string, string[]][] = [
  ['Komáromi György', 'KomÃ¡romi GyÃ¶rgy', 'KomÃ¡romi GyÃ¶rgy', ['utf8-as-1252']],
  ['Komáromi György', 'KomÃ¡romi GyÃ¶rgy <gyorgy@example.test>', 'KomÃ¡romi GyÃ¶rgy', ['utf8-as-1252']],
  ['Komáromi György', '1;KomÃ¡romi GyÃ¶rgy;person-01@example.test', 'KomÃ¡romi GyÃ¶rgy', ['utf8-as-1252']],
  ['Komáromi György', 'https://example.test/m/1;KomÃ¡romi GyÃ¶rgy', 'KomÃ¡romi GyÃ¶rgy', ['utf8-as-1252']],
  ['Komáromi György', 'Komaromi Gyorgy', 'Komaromi Gyorgy', ['no-accents']],
  // the accents are gone here as well, and a title-case function is no heading
  ['Komáromi György', 'KOMAROMI GYORGY', 'KOMAROMI GYORGY', ['no-accents', 'capitals']],
  ['Annelies van der Berg', 'Annelies Van Der Berg', 'Annelies Van Der Berg', ['capitals']],
  // a link made from a name that was broken before
  ['György', 'Profile: gya-rgy', 'gya-rgy', ['utf8-as-1252', 'slug']],
];
for (const [right, line, seen, steps] of broken) {
  test(`${line} still counts next to a whole copy`, () => {
    assert.deepEqual(said(right, `Dear ${right},\n${line}\n`), { seen, whole: false, steps });
  });
}

test('without a whole copy, capitals and a link are what became of the name', () => {
  assert.deepEqual(said(name, 'Dear KOMÁROMI GYÖRGY,\nwelcome'), { seen: 'KOMÁROMI GYÖRGY', whole: false, steps: ['capitals'] });
  assert.deepEqual(said(name, 'Dear kom-romi-gy-rgy,\nwelcome'), { seen: 'kom-romi-gy-rgy', whole: false, steps: ['link-letters'] });
});

test('a name that stands only in an address is not found', () => {
  for (const line of ['https://example.test/m/kom-romi-gy-rgy', 'gyorgy.komaromi@example.test', '/m/kom-romi-gy-rgy']) {
    assert.deepEqual(judge(name, { text: `Welcome!\nYour page: ${line}`, document: true }).notes, ['not found'], line);
    assert.equal(said(name, line).seen, null, line);
  }
});

test('an address between two words does not join them', () => {
  assert.equal(said(name, 'Komáromi https://example.test György').seen, null);
  assert.equal(said(name, 'Komáromi\nkati@example.test\nGyörgy').seen, null);
});

test('a slash or an @ between other words is no address', () => {
  assert.deepEqual(said(name, `Name/Név: ${name}`), whole);
  assert.deepEqual(said(name, `Kovács Anna / ${name} @ club`), whole);
  assert.deepEqual(said(name, 'Kovács Anna/KomÃ¡romi GyÃ¶rgy').steps, ['utf8-as-1252']);
});

test('findName leaves out what is no damage next to a whole copy', () => {
  assert.deepEqual(findName('György, see gy-rgy', 'György'), { steps: [], seen: 'György' });
  assert.deepEqual(findName('GYÖRGY\nDear György', 'György'), { steps: [], seen: 'György' });
});

test('a long text without a space in it, such as a picture in an API answer, is searched at once', () => {
  const picture = Buffer.alloc(45_000, 'gy-rgy').toString('base64');
  const start = process.cpuUsage();
  assert.deepEqual(said(name, `${name}\ndata:image/png;base64,${picture}\nmember`), whole);
  const { user, system } = process.cpuUsage(start);
  assert.ok(user + system < 1_000_000, `${((user + system) / 1000).toFixed(0)} ms`);
});

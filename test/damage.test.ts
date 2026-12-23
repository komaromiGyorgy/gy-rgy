import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byId, console437, console850, damages, entityName } from '../src/damage.ts';
import { explain } from '../src/explain.ts';

// right name, what came out, and the one damage that does it
const examples: [string, string, string][] = [
  ['utf8-as-1252', 'György', 'GyÃ¶rgy'],
  ['utf8-as-1250', 'György', 'GyĂ¶rgy'],
  ['utf8-as-console', 'Müller', 'M├╝ller'],
  ['utf8-as-console', 'György', 'Gy├╢rgy'],
  ['utf8-as-console', 'György', 'Gy├Ârgy'],
  ['utf8-as-mac', 'Müller', 'M√ºller'],
  ['utf8-as-1251', 'Михаил', 'РњРёС…Р°РёР»'],
  ['utf8-as-gbk', '王小明', '鐜嬪皬鏄\uFFFD'],
  ['1254-as-1252', 'Çağlar', 'Çaðlar'],
  ['1254-as-1252', 'İpek Yılmaz', 'Ýpek Yýlmaz'],
  ['1250-as-1252', 'Erdős', 'Erdõs'],
  ['1250-as-1252', 'Ştefan Ţurcanu', 'ªtefan Þurcanu'],
  ['not-utf8', 'György', 'Gy\uFFFDrgy'],
  ['question-marks', 'György', 'Gy?rgy'],
  ['question-marks', 'Erdős', 'Erd?s'],
  ['low-byte', 'Erdős', 'ErdQs'],
  ['hex-shift', 'Erdős', 'Erd 0'],
  ['hex-shift', 'Győző', 'Gy ¡Q'],
  ['no-accents', 'György', 'Gyorgy'],
  ['no-accents', 'Łukasz', 'Lukasz'],
  ['umlauts', 'Müller', 'Mueller'],
  ['umlauts', 'Jürgen Weiß', 'Juergen Weiss'],
  ['umlauts', 'Øyvind Ågren', 'Oeyvind Aagren'],
  ['letters-dropped', 'György', 'Gyrgy'],
  // no fault of a PDF font, although one could give the same
  ['letters-dropped', 'Łukasz', 'ukasz'],
  ['letters-dropped', 'Łucja', 'ucja'],
  ['letters-dropped', 'Őri', 'ri'],
  ['letters-dropped', "Siobhán O'Connor", 'Siobhán OConnor'],
  ['letters-dropped', 'Anna-Mária', 'AnnaMria'],
  ['no-accents', 'Guðmundur', 'Gudmundur'],
  ['no-accents', 'Lecœur', 'Lecoeur'],
  ['slug', 'Łukasz Wójcik', 'lukasz-wojcik'],
  ['link-letters', 'György', 'gy-rgy'],
  ['link-empty', '王小明', '-'],
  ['mark-left', 'İpek Yılmaz', 'i\u0307pek yılmaz'],
  ['html-entities', 'György', 'Gy&ouml;rgy'],
  ['html-entities', 'György', 'Gy&#246;rgy'],
  ['html-entities', "O'Connor", 'O&#39;Connor'],
  ['escaped', "O'Connor", "O\\'Connor"],
  ['escaped', "O'Connor", "O''Connor"],
  ['url-codes', 'György', 'Gy%C3%B6rgy'],
  ['url-codes', 'Komáromi György', 'Kom%C3%A1romi+Gy%C3%B6rgy'],
  ['json-escapes', 'György', 'Gy\\u00f6rgy'],
  ['mail-word', 'György', '=?UTF-8?Q?Gy=C3=B6rgy?='],
  ['mail-word', 'György', '=?UTF-8?B?R3nDtnJneQ==?='],
  ['quoted-printable', 'György', 'Gy=C3=B6rgy'],
  ['decomposed', 'György', 'Gyo\u0308rgy'],
  ['cedilla', 'Ștefan', 'Ştefan'],
  ['cut', 'Komáromi György', 'Komáromi Györ'],
  ['capitals', "O'Connor", "O'connor"],
  ['capitals', 'van der Berg', 'Van Der Berg'],
  ['capitals', 'Komáromi', 'KOMÁROMI'],
  ['order', 'Komáromi György', 'György Komáromi'],
];

for (const [id, right, seen] of examples) {
  test(`${id}: ${right} comes out as ${seen}`, () => {
    assert.ok(byId(id).apply(right).includes(seen), `apply gave ${JSON.stringify(byId(id).apply(right))}`);
    const found = explain(right, seen);
    assert.deepEqual(found?.steps.map((step) => step.id), [id]);
    assert.equal(found?.seen, seen);
  });
}

test('every damage has an example, a title, a cause and a fix', () => {
  assert.equal(damages.length, 30);
  for (const damage of damages) {
    assert.ok(examples.some(([id]) => id === damage.id), `no example for ${damage.id}`);
    assert.ok(damage.title && damage.what.endsWith('.') && damage.fix.endsWith('.'), damage.id);
  }
});

test('a damage that changes nothing gives no variants', () => {
  for (const damage of damages) {
    for (const variant of damage.apply('Gyorgy Komaromi')) assert.notEqual(variant, 'Gyorgy Komaromi', damage.id);
  }
  assert.deepEqual(byId('utf8-as-1252').apply('Anna'), []);
  assert.deepEqual(byId('order').apply('王小明'), []);
});

test('reading bytes correctly is not called damage', () => {
  // GyÃ¶rgy stored one byte per letter and read as UTF-8 is György again: a repair, with no \uFFFD in it
  assert.deepEqual(byId('not-utf8').apply('GyÃ¶rgy'), []);
  assert.equal(explain('GyÃ¶rgy', 'György'), null);
});

test('cutting by bytes can leave half a letter', () => {
  // ö is two bytes, so a cut after byte 3 of György ends in the middle of it
  assert.ok(byId('cut').apply('György').includes('Gy\uFFFD'));
});

test('low bytes read as Windows-1252 are covered too', () => {
  assert.ok(byId('low-byte').apply('王小明').includes('‹\x0F\x0E'));
});

// from https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP437.TXT and CP850.TXT
test('the two typed code pages agree with the mapping files of Unicode', () => {
  const upper = (page: typeof console437, bytes: number[]) => bytes.map((byte) => page.chars[byte]).join('');
  const bytes = [0x80, 0x9b, 0x9e, 0xa9, 0xb6, 0xbc, 0xc3, 0xd0, 0xd5, 0xe1, 0xe7, 0xee, 0xfb, 0xfe];
  assert.equal(upper(console437, bytes), 'Ç¢₧⌐╢╝├╨╒ßτε√■');
  assert.equal(upper(console850, bytes), 'Çø×®Â╝├ðıßþ¯¹■');
  assert.deepEqual([console437.chars[0xff], console850.chars[0xf0], console850.chars[0xff]], ['\xa0', '\xad', '\xa0']);
  for (const page of [console437, console850]) {
    assert.equal(page.chars.length, 256);
    assert.equal(page.bytes.size, 256);
    assert.equal(page.chars[0x41], 'A');
  }
});

test('only names that HTML knows are given to letters', () => {
  assert.equal(entityName('ő'), 'odblac');
  for (const letter of 'ĔĕģĬĭŎŏ') assert.equal(entityName(letter), null, letter);
});

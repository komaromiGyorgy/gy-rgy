// A link made from a name may be written plainly. It may not lose a letter.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { explain } from '../src/explain.ts';
import { link, page, run } from '../src/index.ts';
import { readLink } from '../src/link.ts';
import { html } from '../src/report/html.ts';
import { report, why } from '../src/report/text.ts';
import { damages } from '../src/damage.ts';
import { person } from '../src/people.ts';
import { judge } from '../src/run.ts';

const careful: [string, string][] = [
  ['Komáromi György', 'komaromi-gyorgy'],
  ['Łukasz Wójcik', 'lukasz-wojcik'],
  ["Siobhán O'Connor", 'siobhan-o-connor'],
  ["Siobhán O'Connor", 'siobhan-oconnor'],
  ['Þórdís Jónsdóttir', 'thordis-jonsdottir'],
  ['İpek Yılmaz', 'ipek-yilmaz'],
  ['Annelies van der Berg', 'annelies-van-der-berg'],
  // both ways of writing a letter plainly
  ['Jürgen Weiß', 'jurgen-weiss'],
  ['Jürgen Weiß', 'juergen-weiss'],
  ['Åsa Öström', 'asa-ostrom'],
  ['Åsa Öström', 'aasa-oestroem'],
  ['Jörg Schäfer', 'joerg-schaefer'],
  ['Søren Ægidius', 'soren-aegidius'],
  ['Søren Ægidius', 'soeren-aegidius'],
  ['Đorđe Đurić', 'dorde-duric'],
  ['Đorđe Đurić', 'djordje-djuric'],
  ['Guðmundur Lœvenbruck', 'gudmundur-loevenbruck'],
  // the letters as they are, coded or not
  ['Komáromi György', '/m/Komáromi-György'],
  ['Komáromi György', 'kom%C3%A1romi_gy%C3%B6rgy'],
  ['王小明', '王小明'],
  ['王小明', '%E7%8E%8B%E5%B0%8F%E6%98%8E'],
  // case, separators, and what stands around the name
  ['Komáromi György', 'KomaromiGyorgy'],
  ['Komáromi György', 'komaromi.gyorgy'],
  ['Komáromi György', 'komaromi-gyorgy-2'],
  ['Komáromi György', 'komaromigyorgy7'],
  ['Komáromi György', 'komaromi-gyorgy-b41f'],
  ['Komáromi György', 'https://example.test/members/1/komaromi-gyorgy?from=mail'],
  ['Komáromi György', '12-komaromi-gyorgy'],
  // the order of the parts is no letter lost
  ['Komáromi György', 'gyorgy-komaromi'],
];

for (const [name, seen] of careful) {
  test(`${seen} keeps every letter of ${name}`, () => {
    const found = readLink(name, seen);
    assert.deepEqual([found.lost, found.marks], [[], []]);
    assert.ok(found.kept > 0);
    const judged = judge(name, { text: seen, link: true });
    assert.deepEqual([judged.whole, judged.steps, judged.seen], [true, [], seen]);
  });
}

const careless: [string, string, string[]][] = [
  ['Łukasz Wójcik', 'ukasz-wojcik', ['Ł']],
  ['Komáromi György', 'kom-romi-gy-rgy', ['á', 'ö']],
  ['Komáromi György', 'komromi-gyrgy', ['á', 'ö']],
  ['Erdős Győző', 'erd-s-gy-z-', ['ő']],
  ['İpek Yılmaz', 'ipek-y-lmaz', ['ı']],
  ['Þórdís Jónsdóttir', 'ordis-jonsdottir', ['Þ']],
  ['Nguyễn Thị Ánh', 'nguy-n-th-nh', ['ễ', 'ị', 'Á']],
  ['Jiří Dvořák', 'ji-dvo-k', ['ř', 'í', 'á']],
  // Á is lost here, not the a after it, which no filter takes
  ['Áaron Kovács', 'aron-kovacs', ['Á']],
  ['王 Anna', 'anna', ['王']],
  // a whole part, the end, or all but the first letter
  ['Komáromi György', 'komaromi', ['György']],
  ['Komáromi György', '/members/gyorgy-2', ['Komáromi']],
  ['Komáromi György', 'komaromi-gyo', ['rgy']],
  ['Komáromi György', 'k-gyorgy', ['omáromi']],
];

for (const [name, seen, lost] of careless) {
  test(`${seen} lost ${lost.join(', ')} of ${name}`, () => {
    assert.deepEqual(readLink(name, seen).lost, lost);
    const judged = judge(name, { text: seen, link: true });
    assert.equal(judged.whole, false);
    assert.deepEqual(judged.steps, [{ id: 'link-letters', title: 'Letters lost in a link', letters: lost }]);
  });
}

for (const [name, seen] of [['王小明', 'member'], ['王小明', ''], ['王小明', '-'], ['Annelies van der Berg', 'member-11'],
  ['Komáromi György', '12'], ['Burcu Sezer', 'user-12'], ['Annelies van der Berg', '/id/11']]) {
  test(`nothing of ${name} is left in ${JSON.stringify(seen)}`, () => {
    const judged = judge(name, { text: seen, link: true });
    assert.deepEqual([judged.whole, judged.seen], [false, seen]);
    assert.deepEqual(judged.steps, [{ id: 'link-empty', title: 'Nothing of the name is left in the link' }]);
  });
}

test('a mark that stayed behind is a fault of its own', () => {
  for (const seen of ['İpek Yılmaz'.toLowerCase().replace('ı', 'i').replace(' ', '-'), 'i%CC%87pek-yilmaz']) {
    const found = readLink('İpek Yılmaz', seen);
    assert.deepEqual([found.lost, found.marks], [[], ['\u0307']]);
    assert.deepEqual(judge('İpek Yılmaz', { text: seen, link: true }).steps, [{ id: 'mark-left', title: 'A mark stayed behind' }]);
  }
  const both = judge('İpek Yılmaz', { text: 'i\u0307pek-y-lmaz', link: true });
  assert.deepEqual(both.steps.map((step) => step.id), ['link-letters', 'mark-left']);
});

test('a link made from a name that was broken before names the fault before', () => {
  const judged = judge('György', { text: 'gya-rgy', link: true });
  assert.deepEqual(judged.steps.map((step) => step.id), ['utf8-as-1252', 'slug']);
  assert.equal(judged.whole, false);
});

test('a page stays strict: a link where the name should stand is damage', () => {
  const careful = judge('Łukasz Wójcik', { text: 'lukasz-wojcik' });
  assert.deepEqual([careful.whole, careful.steps.map((step) => step.id)], [false, ['slug']]);
  const careless = judge('Łukasz Wójcik', { text: 'ukasz-wojcik' });
  assert.deepEqual([careless.whole, careless.steps], [false, [{ id: 'link-letters', title: 'Letters lost in a link', letters: ['Ł'] }]]);
});

const answers: [string, string, string, string][] = [
  ['Łukasz Wójcik', 'lukasz-wojcik', 'Turned into a link.', 'Every letter is still there in plain form.'],
  ['Łukasz Wójcik', 'ukasz-wojcik', 'Letters lost in a link.', 'Ł is gone. The other letters are still there.'],
  ['György', 'gy-rgy', 'Letters lost in a link.', 'ö is gone. The other letters are still there.'],
  ['Komáromi György', 'komromi-gyrgy', 'Letters lost in a link.', 'á and ö are gone. The other letters are still there.'],
  ['Jürgen Weiß', 'juergen-weiss', 'Turned into a link.', 'Every letter is still there in plain form.'],
  ["Siobhán O'Connor", 'siobhan-oconnor', 'Turned into a link.', 'Every letter is still there in plain form.'],
  ['İpek Yılmaz', 'i\u0307pek-yilmaz', 'A mark stayed behind.',
    'İ became i and a separate mark, U+0307. It looks like one letter, but an address then holds %CC%87.'],
  ['İpek Yılmaz', 'i\u0307pek yılmaz', 'A mark stayed behind.',
    'İ became i and a separate mark, U+0307. It looks like one letter, but an address then holds %CC%87.'],
];
for (const [name, seen, title, line] of answers) {
  test(`why ${name} ${JSON.stringify(seen)} says which letters are still there`, () => {
    const said = why(name, explain(name, seen)).split('\n');
    assert.deepEqual(said.slice(0, 2), [title, line]);
    assert.match(said.at(-1)!, /^Fix: /);
  });
}

test('why says when nothing is left', () => {
  assert.match(why('王小明', explain('王小明', '-')), /^Nothing of the name is left in the link\./);
});

test('a word that is no link is not called one', () => {
  assert.equal(explain('György', 'tamas'), null);
  assert.equal(explain('Komáromi György', 'kovacs-anna'), null);
  assert.deepEqual(explain('Anna-María', 'Anna-Maria')?.steps.map((step) => step.id), ['no-accents']);
  assert.deepEqual(explain('Rose', 'rose')?.steps.map((step) => step.id), ['capitals']);
  // the other order is told as well
  assert.deepEqual(explain('Komáromi György', 'gyorgy-komaromi')?.steps.map((step) => step.id), ['order', 'slug']);
});

describe('the link stop', () => {
  let server: Server;
  let url: string;
  let body = '';
  before(async () => {
    server = createServer((_, response) => response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  const read = async (name: string, content: string, stop = link('Profile link', { path: () => '/', pick: '#to' })) => {
    body = content;
    return (await run({ url, stops: [stop], names: [name] }))[0].stops[0];
  };

  test('it reads the element, and a careful link is whole where a page would not be', async () => {
    const content = '<p>Share: <a id="to" href="/members/1/lukasz-wojcik">lukasz-wojcik</a></p>';
    assert.deepEqual(await read('Łukasz Wójcik', content), {
      title: 'Profile link', seen: 'lukasz-wojcik', whole: true, link: true, steps: [], notes: [],
    });
    const strict = await read('Łukasz Wójcik', content, page('Profile link', { path: () => '/', pick: '#to' }));
    assert.deepEqual([strict.whole, strict.steps.map((step) => step.id)], [false, ['slug']]);
  });

  test('a link with other words on it is read by its address', async () => {
    const whole = await read('Łukasz Wójcik', '<a id="to" href="/members/1/lukasz-wojcik">See the profile</a>');
    assert.deepEqual([whole.whole, whole.seen], [true, '/members/1/lukasz-wojcik']);
    const coded = await read('王小明', '<a id="to" href="/m/%E7%8E%8B%E5%B0%8F%E6%98%8E">王小明</a>');
    assert.deepEqual([coded.whole, coded.seen], [true, '王小明']);
  });

  test('an element that is not there is an error, and an empty one has nothing of the name', async () => {
    assert.match((await read('Łukasz Wójcik', '<p>no link</p>')).error!, /nothing matches #to/);
    const empty = await read('王小明', '<a id="to"></a>');
    assert.deepEqual([empty.seen, empty.whole, empty.steps.map((step) => step.id)], ['', false, ['link-empty']]);
  });
});

/** Two people at one stop each, as the reports get them. */
const stop = (name: string, seen: string) => ({
  person: person(name, '', '', 'Somewhere', 'A test.', 1),
  stops: [{ title: 'Profile link', ...judge(name, { text: seen, link: true }) }],
});

test('the text report names the letters, and counts a careful link as whole', () => {
  const text = report([stop('Łukasz Wójcik', 'ukasz-wojcik'), stop('Jiří Dvořák', 'jiri-dvorak'), stop('王小明', '')], damages);
  assert.match(text, /^1 of 3 names came out whole\./);
  assert.match(text, /\nŁukasz Wójcik\n {2}Profile link {2}ukasz-wojcik {12}Letters lost in a link: Ł\n/);
  assert.match(text, /\nJiří Dvořák {2}whole at every stop\n/);
  assert.match(text, /\n王小明\n {2}Profile link {2}\(empty\) {17}Nothing of the name is left in the link\n/);
  assert.match(text, /\n {2}Profile link: Letters lost in a link \(1 name\)\n {4}Fix: /);
});

test('the HTML report sets a link under the letters it was made from, and marks only the lost ones', () => {
  const lost = html([stop('Łukasz Wójcik', 'ukasz-wojcik')]);
  assert.equal(lost.match(/<td role="cell" class="l/g)?.length, 13);
  assert.equal(lost.match(/<td role="cell" class="l x"/g)?.length, 1);
  assert.match(lost, /<span class="sr">Ł is missing<\/span>/);
  assert.match(lost, /<p class="fault">Letters lost in a link: Ł<\/p>/);
  const whole = html([stop('Łukasz Wójcik', 'lukasz-wojcik')]);
  assert.match(whole, /<tr role="row" class="whole aligned">/);
  assert.doesNotMatch(whole, /class="l x"|class="fault"/);
  assert.match(whole, /<span class="sr">Came out as <span translate="no">lukasz-wojcik<\/span>, with every letter still there\.<\/span>/);
  // what cannot stand under its letters is one string
  for (const [name, seen] of [['Komáromi György', 'gyorgy-komaromi'], ['王小明', 'member']]) {
    assert.match(html([stop(name, seen)]), new RegExp(`<td role="cell" class="one text" translate="no">${seen}</td>`));
  }
});

test('a mark nobody sees is shown', () => {
  const marked = stop('İpek Yılmaz', 'i\u0307pek-yilmaz');
  assert.match(report([marked], damages), /i<0307>pek-yilmaz/);
  assert.match(html([marked]), /<span class="sr">İ came out as i and a separate mark<\/span>/);
});

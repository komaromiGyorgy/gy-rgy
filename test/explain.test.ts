import assert from 'node:assert/strict';
import { test } from 'node:test';
import { align } from '../src/align.ts';
import { couldShift, damages } from '../src/damage.ts';
import { couldGive, explain, findName, trace } from '../src/explain.ts';
import { people } from '../src/people.ts';

const ids = (found: ReturnType<typeof explain>) => found?.steps.map((step) => step.id);

test('the same damage twice', () => {
  assert.deepEqual(ids(explain('György', 'GyÃƒÂ¶rgy')), ['utf8-as-1252', 'utf8-as-1252']);
});

test('two different damages, in the order they happened', () => {
  assert.deepEqual(ids(explain('Ștefan', 'ªtefan')), ['cedilla', '1250-as-1252']);
});

test('a different name is not a damage', () => {
  assert.equal(explain('György', 'Tamás'), null);
  assert.equal(explain('György', ''), null);
});

test('equal strings need no steps', () => {
  assert.deepEqual(explain('György', 'György'), { steps: [], seen: 'György' });
});

test('a right name typed in the decomposed form is the same name', () => {
  assert.deepEqual(explain('Gyo\u0308rgy', 'György'), { steps: [], seen: 'György' });
});

test('a name that lost some of its letters, whichever they are, went through a filter', () => {
  for (const [right, seen] of [['Łukasz Wójcik', 'ukasz Wójcik'], ['Nguyễn Thị Ánh', 'Nguyn Thị Ánh'], ['Đorđe Đurić', 'ore urić'],
    ["Siobhán O'Connor", 'SiobhnOConnor'], ['Komáromi György', 'KomáromiGyörgy']]) {
    assert.deepEqual(ids(explain(right, seen)), ['letters-dropped'], seen);
    assert.deepEqual(trace(right, explain(right, seen)!.steps, seen), [right, seen]);
  }
  // one ő of three is no filter, and no filter takes a letter of the alphabet
  assert.deepEqual(ids(explain('Győző', 'Győz')), ['cut']);
  assert.equal(explain('Erdős Győző', 'Erdős Gyző'), null);
  assert.equal(explain('Martina', 'Matina'), null);
});

test('the same letters missing in a longer text are not blamed on a PDF font', () => {
  assert.deepEqual(ids(findName('Dear ukasz Wójcik,\nwelcome', 'Łukasz Wójcik')), ['letters-dropped']);
  assert.deepEqual(ids(findName('Dear Siobhán OConnor,\nwelcome', "Siobhán O'Connor")), ['letters-dropped']);
});

test('the new faults are found in a chain as well', () => {
  assert.deepEqual(ids(explain('Müller', 'MUELLER')), ['umlauts', 'capitals']);
  assert.deepEqual(ids(explain("O'Connor", "O\\\\\\'Connor")), ['escaped', 'escaped']);
  assert.deepEqual(ids(explain('Çağlar', 'Ã‡aÃ°lar')), ['1254-as-1252', 'utf8-as-1252']);
});

test('the shortest explanation wins', () => {
  assert.deepEqual(ids(explain('György', 'Gyorgy')), ['no-accents']);
});

test('trace gives the text after each step', () => {
  const found = explain('Ștefan', 'ªtefan')!;
  assert.deepEqual(trace('Ștefan', found.steps, 'ªtefan'), ['Ștefan', 'Ştefan', 'ªtefan']);
});

test('twelve people, each with their own address', () => {
  assert.equal(people.length, 12);
  assert.equal(new Set(people.map((p) => p.email)).size, 12);
  people.forEach((p, i) => {
    assert.equal(p.email, `person-${String(i + 1).padStart(2, '0')}@example.test`);
    assert.equal(p.name, p.name.normalize('NFC'));
    assert.ok(p.name.includes(p.family) && p.name.includes(p.given), p.name);
    assert.ok(p.from && p.why.endsWith('.'), p.name);
  });
});

test('what the list says about the letters is true', () => {
  assert.equal('Ł'.normalize('NFD').length, 1);
  assert.equal('ễ'.normalize('NFD').length, 3);
});

test('every damage that applies to every name is explained by a chain that gives the same text', () => {
  for (const person of people) {
    for (const damage of damages) {
      for (const seen of damage.apply(person.name)) {
        const found = explain(person.name, seen);
        assert.ok(found, `${person.name} -> ${JSON.stringify(seen)} (${damage.id}) not explained`);
        assert.ok(found.steps.length <= 1, `${damage.id} on ${person.name} took ${found.steps.length} steps`);
        assert.ok(trace(person.name, found.steps, seen), `${person.name} -> ${JSON.stringify(seen)}`);
      }
    }
  }
});

test('the quick tests before the last step never turn down the damage that did it', () => {
  for (const person of people) {
    const before = [person.name, ...damages.filter((d) => d.id !== 'hex-shift').flatMap((d) => d.apply(person.name))];
    for (const text of before) {
      for (const damage of damages) {
        for (const seen of damage.apply(text)) {
          const test = damage.id === 'hex-shift' ? (input: string) => couldShift(input, seen) : couldGive(seen)[damage.id];
          assert.ok(test && test(text), `${damage.id}: ${JSON.stringify(text)} -> ${JSON.stringify(seen)}`);
        }
      }
    }
  }
});

test('explaining stays under 50 ms per name, also when nothing fits', () => {
  for (const person of people) {
    // Time on the processor, not on the clock, and the best of a few runs: the rest is what else the machine is doing.
    let best = Infinity;
    for (let tries = 0; tries < 10 && best >= 50; tries++) {
      const start = process.cpuUsage();
      explain(person.name, 'Tamás Kovács');
      const { user, system } = process.cpuUsage(start);
      best = Math.min(best, (user + system) / 1000);
    }
    assert.ok(best < 50, `${person.name}: ${best.toFixed(0)} ms`);
  }
});

test('a very long name is still answered in seconds, with shorter chains', () => {
  const long = 'Ő'.repeat(300);
  const start = performance.now();
  assert.equal(explain(long, 'Tamás'), null);
  assert.deepEqual(ids(explain(long, '?'.repeat(300))), ['question-marks']);
  assert.ok(performance.now() - start < 10_000);
});

test('findName reports the damaged copy when the name is there twice', () => {
  const found = findName('Dear Komáromi György, your badge: KomÃ¡romi GyÃ¶rgy.', 'Komáromi György');
  assert.deepEqual(ids(found), ['utf8-as-1252']);
  assert.equal(found?.seen, 'KomÃ¡romi GyÃ¶rgy');
});

test('findName finds a whole name in a longer text', () => {
  assert.deepEqual(findName('Welcome, Komáromi György!', 'Komáromi György'), { steps: [], seen: 'Komáromi György' });
});

test('findName does not call part of a name a cut', () => {
  assert.equal(findName('Welcome, Komáromi!', 'Komáromi György'), null);
  assert.equal(findName('Total: 12 members', 'Komáromi György'), null);
  assert.equal(findName('a - b - c', '王小明'), null);
});

test('findName finds a damaged name inside a link or a sentence', () => {
  assert.deepEqual(ids(findName('See /members/kom-romi-gy-rgy for details', 'Komáromi György')), ['link-letters']);
  assert.deepEqual(ids(findName('Dear ErdQs GyQzQ,\nyour badge', 'Erdős Győző')), ['low-byte']);
  assert.equal(findName('Komáromi Györ | 2', 'Komáromi György')?.seen, 'Komáromi Györ');
});

test('findName does not take a common word for the name when the name is there', () => {
  const whole = (name: string) => ({ steps: [], seen: name });
  assert.deepEqual(findName('Dear Rose, a rose for you. ROSE GARDEN', 'Rose'), whole('Rose'));
  assert.deepEqual(findName('Martina, invited by Martin', 'Martina'), whole('Martina'));
  // without a whole copy, or with a form no other word has, it is still damage
  assert.deepEqual(ids(findName('Dear ROSE,', 'Rose')), ['capitals']);
  assert.deepEqual(ids(findName('György, or Gyorgy', 'György')), ['no-accents']);
});

test('findName does not call it a cut when the word goes on after a sign', () => {
  assert.equal(findName('Dear Siobhán O’Connor,', "Siobhán O'Connor"), null);
  assert.deepEqual(ids(findName("Dear Siobhán O\\'Connor,", "Siobhán O'Connor")), ['escaped']);
});

test('findName does not call a name cut where a PDF font left an empty character', () => {
  assert.equal(findName('Member badge\nKomáromi Gy\0rgy', 'Komáromi György'), null);
});

test('align pairs a broken letter with what it became and leaves the others alone', () => {
  assert.deepEqual(align('György', 'GyÃ¶rgy'), [
    { right: 'G', seen: 'G' }, { right: 'y', seen: 'y' }, { right: 'ö', seen: 'Ã¶' },
    { right: 'r', seen: 'r' }, { right: 'g', seen: 'g' }, { right: 'y', seen: 'y' },
  ]);
});

test('align keeps one cell per letter', () => {
  assert.deepEqual(align('Nguyễn', 'Nguy?n').map((cell) => cell.right), ['N', 'g', 'u', 'y', 'ễ', 'n']);
  assert.deepEqual(align('Gyo\u0308rgy', 'Gyrgy').map((cell) => cell.right), ['G', 'y', 'o\u0308', 'r', 'g', 'y']);
});

test('align shows a lost letter as an empty cell', () => {
  assert.deepEqual(align('György', 'Gyrgy').map((cell) => cell.seen), ['G', 'y', '', 'r', 'g', 'y']);
  assert.deepEqual(align('Anna', 'An').map((cell) => cell.seen), ['A', 'n', '', '']);
});

test('align shares a run of broken letters by their size in bytes', () => {
  assert.deepEqual(align('aéễb', 'aÃ©áº…b').map((cell) => cell.seen), ['a', 'Ã©', 'áº…', 'b']);
});

test('align does not let letters inside a code take the place of real ones', () => {
  assert.deepEqual(align('Erdős', 'Erd&odblac;s').map((cell) => cell.seen), ['E', 'r', 'd', '&odblac;', 's']);
});

test('align never loses text', () => {
  for (const person of people) {
    for (const damage of damages) {
      for (const seen of damage.apply(person.name)) {
        assert.equal(align(person.name, seen).map((cell) => cell.seen).join(''), seen, `${damage.id} ${person.name}`);
      }
    }
  }
});

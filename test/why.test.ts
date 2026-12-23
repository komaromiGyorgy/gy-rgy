import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { typed, visible } from '../src/report/text.ts';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

function gyrgy(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], (error, out, err) => {
      resolve({ code: error ? Number(error.code) : 0, out, err });
    });
  });
}

test('why says what happened, shows it on the letter, and how to fix it', async () => {
  const { code, out } = await gyrgy('why', 'Erdős', 'ErdQs');
  assert.equal(out, [
    'Only the low byte was kept.',
    'ő is number 337, which does not fit in one byte. What is left is 81, the letter Q.',
    "Node does this with the 'latin1' and 'ascii' encodings.",
    'Fix: write UTF-8, and say UTF-8 where the text is read.',
    '',
  ].join('\n'));
  assert.equal(code, 1);
});

const detail: [string, string, string][] = [
  ['György', 'GyÃ¶rgy', 'ö is stored as the bytes C3 B6. Read as Windows-1252, they are Ã and ¶.'],
  ['György', 'GyĂ¶rgy', 'ö is stored as the bytes C3 B6. Read as Windows-1250, they are Ă and ¶.'],
  ['Müller', 'M├╝ller', 'ü is stored as the bytes C3 BC. Shown in code page 437, they are ├ and ╝.'],
  ['György', 'Gy├Ârgy', 'ö is stored as the bytes C3 B6. Shown in code page 850, they are ├ and Â.'],
  ['Müller', 'M√ºller', 'ü is stored as the bytes C3 BC. Read as Mac Roman, they are √ and º.'],
  ['Михаил', 'РњРёС…Р°РёР»', 'М is stored as the bytes D0 9C. Read as Windows-1251, they are Р and њ.'],
  ['王小明', '鐜嬪皬鏄\uFFFD', '王 is stored as the bytes E7 8E 8B. GBK reads two bytes to a letter, so the first is 鐜.'],
  ['Çağlar', 'Çaðlar', 'ğ is byte F0 in Windows-1254. In Windows-1252, byte F0 is ð.'],
  ['Erdős', 'Erdõs', 'ő is byte F5 in Windows-1250. In Windows-1252, byte F5 is õ.'],
  ['György', 'Gy\uFFFDrgy', 'ö is byte F6. On its own that is not UTF-8, so it is shown as \uFFFD.'],
  ['Erdős', 'Erd?s', 'ő is not in Windows-1252, so ? was written in its place.'],
  ['Erdős', 'Erd 0', 'ő is number 337, which is written as the hex digits 151. The font reads two to a letter.'],
  ['György', 'Gyo\u0308rgy', 'ö is stored as U+006F U+0308 instead of U+00F6.'],
  ['Łukasz', 'ukasz', 'Ł is gone. Everything else is still there.'],
  ["Siobhán O'Connor", 'SiobhnOConnor', 'á, the space and the apostrophe are gone. Everything else is still there.'],
  ['Ștefan', 'Ştefan', 'Ș (U+0218) became Ş (U+015E).'],
  ['Komáromi György', 'Komáromi Györ', '13 of the 15 letters are left.'],
  ['György', 'Gy%C3%B6rgy', 'ö is stored as the bytes C3 B6 in UTF-8.'],
];

for (const [right, seen, line] of detail) {
  test(`why ${right} ${JSON.stringify(seen)} shows the letters`, async () => {
    const { out } = await gyrgy('why', right, seen);
    assert.equal(out.split('\n')[1], line);
  });
}

test('two steps are told in the order they happened', async () => {
  const { out } = await gyrgy('why', 'Ștefan', 'ªtefan');
  assert.match(out, /^Turkish letters in a Romanian name\.\n[\s\S]*\n\nThen: Central European bytes read as Western ones\.\nŞ is byte AA/);
});

test('a whole name exits 0', async () => {
  const { code, out } = await gyrgy('why', 'György', 'György');
  assert.equal(out, 'Nothing happened. The name came out whole.\n');
  assert.equal(code, 0);
});

test('when nothing explains it, it says so', async () => {
  const { code, out } = await gyrgy('why', 'György', 'Tamás');
  assert.equal(out, 'No known damage gives this. It may be a typing mistake.\n');
  assert.equal(code, 1);
});

test('control characters are shown, never sent to the terminal', async () => {
  const { out } = await gyrgy('why', 'Ștefan', '\x18tefan');
  assert.match(out, /a control character/);
  assert.doesNotMatch(out, /\x18/);
});

test('a control picture copied from a report is read as the character it stands for', async () => {
  const { out } = await gyrgy('why', 'Ștefan', '\u2418tefan');
  assert.match(out, /^Only the low byte was kept\./);
});

test('characters that cannot be seen are shown by their number, and read back', () => {
  assert.equal(visible('MarÃ\xada\u202e\u200b'), 'MarÃ<AD>a<202E><200B>');
  assert.equal(typed('MarÃ<AD>a<202E><200B>'), 'MarÃ\xada\u202e\u200b');
  assert.equal(typed('<b> <41>'), '<b> <41>');
});

test('wrong usage exits 2', async () => {
  for (const args of [[], ['why', 'only one'], ['nope'], ['why', 'a', 'b', 'c']]) {
    const { code, err } = await gyrgy(...args);
    assert.equal(code, 2, args.join(' '));
    assert.match(err, /gy-rgy why/);
  }
});

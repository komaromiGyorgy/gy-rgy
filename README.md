# gy-rgy

My name is György. Put it through a careless piece of code and it comes out as `gy-rgy`, `GyÃ¶rgy` or `Gy?rgy`.

This tool finds the place in your software where that happens. It signs up people with names like mine and follows each name through the form, the API, the profile link, the e-mail, the CSV and the PDF. Then it shows you where a name broke, and for the faults it knows, why it broke and how to fix it.

To check just one name, [paste it here](https://komaromigyorgy.github.io/gy-rgy/). You don't have to install anything, and nothing you type leaves your browser.

![The top of the demo report: one row for each place where the name shows up, with the broken letters marked like a proofreader's corrections](docs/report.png)

Black is what the software printed. Blue is from the real name.

## See it run

You need Node 22.18 or newer. All of this together takes less than a minute.

```sh
git clone https://github.com/komaromiGyorgy/gy-rgy
cd gy-rgy
npm ci
npx playwright-core install --only-shell chromium
npm run demo
```

The demo is a small membership app that Claude Haiku 5.5 wrote from [a plain prompt](demo/apps/PROMPT.md). [Its code](demo/apps/haiku-1/server.mjs) is unchanged. Twelve made-up people sign up, and this is what happens to four of them:

```text
$ npm run demo -- --names "Łukasz Wójcik,İpek Yılmaz,Erdős Győző,Komáromi György"
1 of 4 names came out whole.

Łukasz Wójcik
  Badge (PDF)        V¶ 7¢ Wójcik            A letter too big for a built-in PDF font

İpek Yılmaz
  Profile link       ipek-y-lmaz             Letters lost in a link: ı
  Badge (PDF)        V² Y ÆÖ                 A letter too big for a built-in PDF font

Erdős Győző
  Badge (PDF)        Erd 2 w‘Qz              A letter too big for a built-in PDF font

Komáromi György  whole at every stop

What to fix
  Badge (PDF): A letter too big for a built-in PDF font (3 names)
    Fix: give the PDF a font file that has the letter: doc.font('path/to/font.ttf').
  Profile link: Letters lost in a link (1 name)
    Fix: spell out ł, ß, þ, ı and their like as l, ss, th and i, take the marks off with
      normalize('NFD') and /\p{M}/gu, and only then replace the rest.
```

The model did think of names like these. The comment above its link function says `"Łukasz Nowak-Müller" -> "lukasz-nowak-muller"`. The same app still prints `V¶ 7¢ Wójcik` on the badge.

For the report in the picture, run `npm run demo -- --html report.html` and open that file.

## Test your own code

```sh
npm install --save-dev --allow-git=all github:komaromiGyorgy/gy-rgy
```

npm 12 needs `--allow-git=all` for packages from GitHub. Older versions ignore it.

### 1. Start with your functions

This doesn't need a server. Make a file, for example `names.js`, that exports the functions you want to test:

```js
import { badgePdf, slugify, welcomeMail } from './src/members.js';

export const link = (person) => slugify(person.name);
export const mail = (person) => welcomeMail(person);
export const badge = (person) => badgePdf(person.name);
```

Then run `npx gy-rgy try names.js`. It calls each function with the same people as in the demo, and prints the same kind of report.

A person has a `name`, `given`, `family` and `email`. Your function can return a string, a Buffer or a promise of one. gy-rgy finds out by itself if that's a PDF, a mail, HTML, a link or just text.

### 2. Then follow names through the running app

**This really signs people up, so use a test system.** Their addresses end in `example.test`, which doesn't exist, so nobody gets a mail.

Forms need a browser, so install one first:

```sh
npm install --save-dev playwright-core
npx playwright-core install --only-shell chromium
```

Then list the places where a name shows up. Each one is called a stop. They go in a file called `gy-rgy.config.js`:

```js
import { form, mail } from 'gy-rgy';

export default {
  url: 'http://localhost:3000',
  stops: [
    form('Sign-up form', {
      path: '/',
      fill: { '#name': (p) => p.name, '#email': (p) => p.email },
      submit: 'button',
      read: '#member-name',
    }),
    mail('Welcome e-mail', { file: (p) => `mail/${p.email}.eml` }),
  ],
};
```

Run it with `npx gy-rgy run`. If you want other names, add `--names "Zoë Brown,Jürgen Weiß"`.

<details>
<summary><b>All the stops you can use</b></summary>

<br>

| Stop | What it reads |
| --- | --- |
| `form(title, {path, fill, submit, read})` | The element `read`, after sending a form in Chromium |
| `json(title, {path, pick})` | What `pick` returns from the answer, or its `name` |
| `page(title, {path, pick})` | An element: a tag, `#id` or `.class` |
| `link(title, {path, pick})` | The same, as a link made from the name |
| `mail(title, {file, part})` | The `body`, `subject` or `to` of an `.eml` file |
| `csv(title, {path})` | The row with the person's e-mail. `{file}` reads from the disk |
| `pdf(title, {path})` | The text of a PDF |

A `.eml` file is a saved e-mail. If your app sends real mail, let the test system write it to a folder instead.

A stop can also use what an earlier one found. The [demo's config](demo/gy-rgy.config.js) shows how.

You can write your own stop too. It's an object with a `title` and an async `read(person, {url})` that returns `{text}`.

</details>

<details>
<summary><b>Exit codes and JSON</b></summary>

<br>

Exit code: 0 every name came out whole, 1 something broke, 2 wrong usage or a stop that could not be read.

`--json` prints the whole result for another program.

</details>

## Why it's called gy-rgy

A lot of code makes a link from a name by keeping a to z and dropping the rest. With György that gives `gy-rgy`. You can ask the tool what happened to a name:

```text
$ npx gy-rgy why "György" "gy-rgy"
Letters lost in a link.
ö is gone. The other letters are still there.
The code for the link keeps a to z and throws the rest away. Taking the accents off first
saves letters like á and ö, but not ł, ø, đ, ß, þ, ð, æ, œ and ı, which are letters of
their own.
Fix: spell out ł, ß, þ, ı and their like as l, ss, th and i, take the marks off with
normalize('NFD') and /\p{M}/gu, and only then replace the rest.
```

A plain `gyorgy` would be fine in a link. [All the faults it knows](docs/faults.md) are on one page, with an example for each.

## The other eight apps

The demo app is one of nine. Haiku 5.5, Sonnet 5.6 and Opus 5.6 got the same prompt three times each, and this is what happened to the twelve names:

- **Form, API, e-mail and CSV** are right in all nine apps.
- **The badge** is right for 5 of 12 names in the three apps by Haiku. They use a font that's built into PDF, and it doesn't have letters like Ł or ő. The other six look for a font on the machine and get 11 or 12 right.
- **The link** is broken for at least one name in four of the apps.
- **Everything is right** in two of them.

That's too few apps to say which model is better. With other fonts installed, the badges can also come out differently.

You can run any of them, for example with `npm run demo -- --app opus-1`. [results.json](demo/apps/results.json) has every broken name.

## What it won't do

- **It reads text and doesn't look at the page.** If CSS cuts a name off or puts it in capitals, you won't hear about it.
- **It only knows the faults on [its list](docs/faults.md).** Anything else is shown the way it came out, or as not found.
- **It can't sign in,** and `form` only types into fields.
- **It can't spell other alphabets in Latin letters.** For 王小明 it calls the link `wang-xiao-ming` broken, although that link is fine.
- **It can miss a name in a PDF,** for example when the letters stand far apart or the font file doesn't have one of them.

<details>
<summary><b>Smaller things</b></summary>

<br>

- `page` and `link` don't run scripts, and they expect every HTML element to be closed.
- With `--names`, the last word is taken for the family name.
- In a PDF it can also miss a name that a built-in font broke in the middle of a line.
- Of the names written from right to left, I've only tried one, in Arabic.

</details>

## How I made this

I told Claude Code what I wanted, and it wrote most of the code and text. The tests run the demo in a real Chromium, and they compare the outputs and numbers on this page with what gy-rgy gives.

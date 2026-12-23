# gy-rgy

gy-rgy types real names into your software, reads them back from the API, the link, the e-mail, the CSV and the PDF, and shows the step where each one broke, and why.

To ask about a single name you need no setup: [What happened to this name?](https://komaromigyorgy.github.io/gy-rgy/)

![The top of the demo report: one row for each stop, broken letters marked like a proofreader's corrections](docs/report.png)

The demo is a membership app that Claude Haiku 5.5 wrote from [a plain prompt](demo/apps/PROMPT.md), [unchanged](demo/apps/haiku-1/server.mjs). Twelve made-up people sign up, and this is what becomes of four of them:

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
    Fix: spell out ł, ß, þ, ı and their like as l, ss, th and i, take the marks off with normalize('NFD') and /\p{M}/gu, and only then replace the rest.
```

A comment above the app's link function says `"Łukasz Nowak-Müller" -> "lukasz-nowak-muller"`, so the model had thought of such names, and the same app prints `V¶ 7¢ Wójcik` on the badge.

With all twelve names, 4 come out whole and 5 are right on the badge. The same prompt gave eight more apps. The two by Haiku get the same 5 badges right, and the six by Sonnet 5.6 and Opus 5.6, which look for a font on the machine, get 11 or 12. [results.json](demo/apps/results.json) has the details.

`--html report.html` writes the page in the picture. Black is what the software printed, blue is the correction.

## The name

The name of the project is what a careless slug function makes of György:

```text
$ gy-rgy why "György" "gy-rgy"
Letters lost in a link.
ö is gone. The other letters are still there.
The code for the link keeps a to z and throws the rest away. Taking the marks off first saves á and ö, but not ł, ø, đ, ß, þ, ð, æ, œ and ı, which are letters of their own.
Fix: spell out ł, ß, þ, ı and their like as l, ss, th and i, take the marks off with normalize('NFD') and /\p{M}/gu, and only then replace the rest.
```

In a link, a plain `gyorgy` counts as whole. [docs/faults.md](docs/faults.md) lists every fault, and how gy-rgy finds the right one.

The web page says the same, and nothing you type there leaves the browser.

## Install

It needs Node 22.18 or newer. For the demo:

```sh
git clone https://github.com/komaromiGyorgy/gy-rgy
cd gy-rgy
npm ci
npx playwright-core install --only-shell chromium   # fills in the forms
npm run demo
npm run demo -- --app opus-1 --html report.html     # another app
```

In your own project, where the command is `npx gy-rgy` (in the clone, `node dist/cli.js`):

```sh
npm install --save-dev --allow-git=all github:komaromiGyorgy/gy-rgy   # npm 12 needs the flag for git
npm install --save-dev playwright-core                                # forms also need the browser, as above
```

## Try your own functions

`gy-rgy try names.js` needs no server. It gives each person to every function that the file exports:

```js
import { badgePdf, slugify, welcomeMail } from './src/members.js';

export const link = (person) => slugify(person.name);
export const mail = (person) => welcomeMail(person);
export const badge = (person) => badgePdf(person.name);
```

A person has a `name`, `given`, `family` and `email`. What comes back is a string, a Buffer or a promise of one, and is recognised as a PDF, a mail, HTML, a link or text.

## Follow names through a running app

`gy-rgy.config.js`, an ES module, says where a name goes:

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

```sh
npx gy-rgy run
npx gy-rgy run other.js --names "Zoë Brown,Jürgen Weiß" --json
```

It signs people up, so point it at a test system. The [demo's config](demo/gy-rgy.config.js) shows how a stop can use what an earlier one found.

| Stop | What it reads |
| --- | --- |
| `form(title, {path, fill, submit, read})` | The element `read`, after sending a form in Chromium |
| `json(title, {path, pick})` | What `pick` returns from the answer, or its `name` |
| `page(title, {path, pick})` | An element: a tag, `#id` or `.class` |
| `link(title, {path, pick})` | The same, as a link made from the name |
| `mail(title, {file, part})` | The `body`, `subject` or `to` of an `.eml` file |
| `csv(title, {path})` | The row with the person's e-mail. `{file}` reads from the disk |
| `pdf(title, {path})` | The text of a PDF |

Your own stop is an object with a `title` and an async `read(person, {url})` that returns `{text}`.

Exit code: 0 every name came out whole, 1 something broke, 2 wrong usage or a stop that could not be read.

## What it cannot do

- It reads what a program says, and does not see what CSS then cuts off or capitalises.
- A fault not on its list is shown as it came out, or as not found.
- It knows no Latin spelling of other alphabets: to it, `wang-xiao-ming` has nothing left of 王小明.
- In a PDF it can miss a name: when the letters stand far apart, the font file lacks one, or a built-in font broke it in mid-line.
- The stops cannot sign in, and `form` only types into fields.
- `page` and `link` run no scripts, and expect every element to be closed.
- With `--names`, the last word is taken for the family name.
- Of names written right to left, only one has been tried, in Arabic.

## How this was made

Planned, written and reviewed with Claude Code. The tests run the demo in a real Chromium, and check that the output, the numbers and the faults shown here are what gy-rgy gives.

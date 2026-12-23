# gy-rgy

gy-rgy types real names into your software, follows them through the API, the e-mail, the CSV and the PDF, and shows the step where each one broke, and why.
The name of the project is what a careless slug function makes of György.

To ask about a single name you need no setup: [What happened to this name?](https://komaromigyorgy.github.io/gy-rgy/)

![The top of the demo report: two names, one row for each stop, broken letters marked like a proofreader's corrections](docs/report.png)

The demo is a membership app that Claude Haiku 5.5 wrote from [this prompt](demo/apps/PROMPT.md), unchanged. This is what gy-rgy says about it for four of its twelve made-up people:

```text
$ npm run demo -- --names "Komáromi György,Erdős Győző,Łukasz Wójcik,İpek Yılmaz"
1 of 4 names came out whole.

Komáromi György  whole at every stop

Erdős Győző
  Badge (PDF)        Erd 2 w‘Qz              A letter too big for a built-in PDF font

Łukasz Wójcik
  Badge (PDF)        V¶ 7¢ Wójcik            A letter too big for a built-in PDF font

İpek Yılmaz
  Profile link       ipek-y-lmaz             Letters lost in a link: ı
  Badge (PDF)        V² Y ÆÖ                 A letter too big for a built-in PDF font

What to fix
  Badge (PDF): A letter too big for a built-in PDF font (3 names)
    Fix: give the PDF a font file that has the letter: doc.font('path/to/font.ttf').
  Profile link: Letters lost in a link (1 name)
    Fix: write ł as l, ß as ss, þ as th and ı as i first, then take the marks off with normalize('NFD') and /\p{M}/gu, and only then replace the rest.
```

A link may be written plainly, so `lukasz-wojcik` is whole. It is damaged when a letter is lost on the way.

With `--html report.html` gy-rgy also writes the page in the picture, which sets each name letter by letter, once for every stop. Black is what the software printed, blue is the correction.
A character that cannot be seen is shown as a small picture of its name or as its number, such as `<AD>`.

## Try it

It needs Node 22.18 or newer.

```sh
git clone https://github.com/komaromiGyorgy/gy-rgy
cd gy-rgy
npm ci
npx playwright-core install --only-shell chromium   # the demo fills its form in a real browser
npm run demo
npm run demo -- --html report.html
npm run demo -- --app opus-1      # another of the nine apps in demo/apps
```

In your own project:

```sh
npm install --save-dev --allow-git=all github:komaromiGyorgy/gy-rgy
npm install --save-dev playwright-core                  # only for the form stop
npx playwright-core install --only-shell chromium
```

`--allow-git=all` is for npm 12, which refuses packages that come from git without it. Older versions ignore it.

## Ask about one name

You have the right name and what a screen or a printout showed. No setup is needed.

```text
$ gy-rgy why "Erdős" "ErdQs"
Only the low byte was kept.
ő is number 337, which does not fit in one byte. What is left is 81, the letter Q.
Node does this with the 'latin1' and 'ascii' encodings.
Fix: write UTF-8, and say UTF-8 where the text is read.
```

In the cloned repository, type `node dist/cli.js` for `gy-rgy`. In your own project, type `npx gy-rgy`.

[The web page](https://komaromigyorgy.github.io/gy-rgy/) gives the same answer. Nothing you type leaves the browser, and the address keeps both names so you can send it to someone. `npm run site` builds the page as one file, `site/dist/index.html`.

## Try your own functions

`gy-rgy try` needs no server. It gives the twelve people, one after the other, to every function that a file exports, and reads what comes back. The file wraps functions of your project:

```js
import { badgePdf, slugify, welcomeMail } from './src/members.js';

export const link = (person) => slugify(person.name);
export const mail = (person) => welcomeMail(person);
export const badge = (person) => badgePdf(person.name);
```

```sh
npx gy-rgy try names.js
```

A person has a `name`, a `given` and a `family` name and an `email`. A function returns a string, a Buffer or a promise of one. What starts with `%PDF` is read as a PDF, what starts with mail headers as a mail, HTML as a page, an address or a word of `a-z0-9-` as a link, and anything else as text.

## Describe your own stops

A config file says where a name goes. This is the demo's, shortened. Save it as `gy-rgy.config.js` in an ES module project.

```js
import { csv, form, json, link, mail, pdf } from 'gy-rgy';

const numbers = new Map();

export default {
  url: 'http://localhost:3000',
  stops: [
    form('Sign-up form', {
      path: '/',
      fill: { '#name': (p) => p.name, '#email': (p) => p.email },
      submit: 'button',
      read: '#member-name',
    }),
    json('Member API', {
      path: () => '/api/members',
      pick: (members, p) => {
        const member = members.find((m) => m.email === p.email);
        numbers.set(p, member?.id);
        return member?.name;
      },
    }),
    link('Profile link', { path: (p) => `/members/${numbers.get(p)}`, pick: '#profile-link' }),
    mail('Welcome e-mail', { file: (p) => `mail/${p.email}.eml` }),
    csv('Member list (CSV)', { path: '/members.csv' }),
    pdf('Badge (PDF)', { path: (p) => `/badges/${numbers.get(p)}.pdf` }),
  ],
};
```

```sh
npx gy-rgy run
npx gy-rgy run other.config.js --html report.html
npx gy-rgy run --names "Zoë Brown,Jürgen Weiß" --json
```

It signs people up, so point it at a test system. It brings twelve made-up people whose names find different faults, each with an address such as `person-01@example.test` that is never made from the name.
Stops run in the order given, one person at a time, so a later stop can read what the form created.

| Stop | What it reads |
| --- | --- |
| `form(title, { path, fill, submit, read })` | Fills a form in Chromium, sends it, and reads the element `read`, or the whole page. |
| `json(title, { path, pick })` | A JSON answer. Without `pick`, its `name`, or every string in it. |
| `page(title, { path, pick })` | HTML as sent, without running scripts. `pick` is a tag, `#id` or `.class`. |
| `link(title, { path, pick })` | A link made from the name, on a page. Plain letters are right in it, lost ones are not. An `<a>` with other words on it is read by its address. |
| `mail(title, { file, part })` | An `.eml` file: `body`, `subject` or `to`. It waits five seconds for the file. |
| `csv(title, { path })` or `csv(title, { file })` | The row with the person's address, in UTF-8, or in UTF-16 with a byte order mark. It warns when a file in UTF-8 has no byte order mark. |
| `pdf(title, { path })` | The text inside a PDF, put back in reading order. |

Exit code 0 means every name came out whole, 1 means something broke, 2 means wrong usage or a stop that could not be read.

A stop is an object, so you can write one for a place these do not reach, such as an API that needs a header:

```js
const profile = {
  title: 'Profile',
  async read(person, { url }) {
    const answer = await fetch(`${url}/me`, { headers: { authorization: `Bearer ${process.env.TOKEN}` } });
    return { text: (await answer.json()).name };
  },
};
```

## How it finds the reason

Each fault in the table below is also a function that damages a string. gy-rgy starts from the right name and applies them until the result is what came out, so the answer is the shortest chain that explains it, up to three steps.
Inside a longer text, such as a mail body, it looks for anything one or two steps can make of the name. It leaves out the addresses in the text, and next to a whole copy also a heading in capitals or a link.
The byte tables are what `TextDecoder` says about each of the 256 bytes. It does not know the two code pages of the Windows console, so those are typed in from [Unicode's mapping files](https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/).

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| UTF-8 read as Windows-1252 | `György` | `GyÃ¶rgy` | A connection, import or response with no character set |
| UTF-8 read as Windows-1250 | `György` | `GyĂ¶rgy` | The same, on a Central European Windows |
| UTF-8 read as Windows-1251 | `Михаил` | `РњРёС…Р°РёР»` | The same, on a Windows set to Russian or Bulgarian |
| UTF-8 read as Mac Roman | `Müller` | `M√ºller` | The same, on a Mac |
| UTF-8 shown by a Windows console | `Müller` | `M├╝ller` | The output of a program, or a log made from it |
| UTF-8 read as GBK | `王小明` | `鐜嬪皬鏄�` | The same, on a Chinese Windows |
| Central European bytes read as Western ones | `Erdős` | `Erdõs` | Old exports and databases |
| Turkish bytes read as Western ones | `Çağlar` | `Çaðlar` | Old exports and databases |
| One-byte text read as UTF-8 | `György` | `Gy�rgy` | A legacy file or field read as UTF-8 |
| Letters the target does not have | `György` | `Gy?rgy` | A column, connection or export that is not Unicode |
| Only the low byte was kept | `Erdős` | `ErdQs` | Node's `latin1` and `ascii` encodings |
| Unknown letters deleted | `György` | `Gyrgy` | An input filter such as `[^a-zA-Z]` |
| A letter too big for a built-in PDF font | `Győző` | `Gy ¡Q` | PDFKit with Helvetica, Times or Courier |
| Accents removed | `Łukasz` | `Lukasz` | Folding for search, saved as the name |
| Umlauts written out | `Müller` | `Mueller` | A system without umlauts |
| Turned into a link | `Łukasz Wójcik` | `lukasz-wojcik` | A slug shown as the name |
| Letters lost in a link | `György` | `gy-rgy` | A slug function that knows only a to z |
| Nothing of the name is left in the link | `王小明` | `-` | The same, with a name in another alphabet |
| A mark stayed behind | `İpek` | `i̇pek` (a separate dot on the i) | `toLowerCase()`, which makes two characters of İ |
| HTML codes shown as text | `György` | `Gy&ouml;rgy` | Escaped twice, or escaped outside HTML |
| Escaped for SQL or a string, and shown | `O'Connor` | `O\'Connor` | A query put together by hand |
| Link codes shown as text | `György` | `Gy%C3%B6rgy` | A value never decoded |
| JSON codes shown as text | `György` | `Gy\u00f6rgy` | JSON cut up with string functions |
| Mail header not decoded | `György` | `=?UTF-8?Q?Gy=C3=B6rgy?=` | A header encoded twice or never decoded |
| Mail body not decoded | `György` | `Gy=C3=B6rgy` | Quoted-printable shown raw |
| Looks right, is stored differently | `György` | `György` (ö as two characters) | Input that was never normalised |
| Turkish letters in a Romanian name | `Ștefan` | `Ştefan` | Older code pages |
| Cut short | `Komáromi György` | `Komáromi Györ` | A length limit |
| Capitals changed | `O'Connor` | `O'connor` | A title-case function |
| Name order changed | `Komáromi György` | `György Komáromi` | Given name printed before family name |

## What it cannot do

- It reads what a program says, not what a screen shows. It reads the text inside a PDF, not what the page looks like. A missing web font, or capitals and cutting done by CSS, can go unseen.
- It only knows the faults above. Anything else is shown as it came out, or as not found.
- A PDF font file that lacks a letter gets no explanation: PDFKit leaves empty characters, and the name is reported as not found.
- In a PDF, widely spaced letters are not joined into a name. A name printed in the middle of a longer line can also be reported as not found when a built-in font broke it.
- It cannot sign in. The stops that come with it send no cookies or headers, and each `form` starts with a fresh browser page.
- `form` types into fields. It does not choose from lists or tick boxes.
- Mail is read from `.eml` files. It does not receive mail itself.
- It does not know how a name in another alphabet is spelled in Latin letters. The link `wang-xiao-ming` counts as one with nothing left of 王小明.
- The byte order mark warning is worked out from the bytes. It has not been compared with Excel itself.
- Names longer than 60 characters are explained with two steps at most, longer than 200 with one.
- `page()` is not a full HTML parser. An element that is never closed can swallow what follows it.
- With `--names`, the last word is taken to be the family name.
- Names written right to left are shown in one piece, not letter by letter. Only one, in Arabic, has been tried.

## How this was made

Planned, written and reviewed with Claude Code. The tests run the demo app in a real Chromium, read back its mail, CSV and PDF, and check that the output and the table shown here are what the tool does.

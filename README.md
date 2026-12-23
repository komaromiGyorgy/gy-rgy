# gy-rgy

gy-rgy types real names into your software, follows them through the API, the e-mail, the CSV and the PDF, and shows the step where each one broke, and why.
The name of the project is what a careless slug function makes of György.

The demo is a small membership app with three ordinary mistakes in it. This is what gy-rgy says about it:

```text
$ npm run demo
0 of 12 names came out whole.

Komáromi György
  Profile link       kom-romi-gy-rgy         Turned into a link

Erdős Győző
  Profile link       erd-s-gy-z-             Turned into a link
  Welcome e-mail     ErdQs GyQzQ             Only the low byte was kept
  Badge (PDF)        Erd 2 w‘Qz              A letter too big for a built-in PDF font

Ștefan Țurcanu
  Profile link       -tefan-urcanu           Turned into a link
  Welcome e-mail     ␘tefan ␚urcanu          Only the low byte was kept
  Badge (PDF)        !‡FV`an !§W&6 àu        A letter too big for a built-in PDF font

Łukasz Wójcik
  Profile link       -ukasz-w-jcik           Turned into a link
  Welcome e-mail     Aukasz Wójcik           Only the low byte was kept
  Badge (PDF)        V¶ 7¢ Wójcik            A letter too big for a built-in PDF font

Nguyễn Thị Ánh
  Profile link       nguy-n-th-nh            Turned into a link
  Welcome e-mail     NguyÅn ThË Ánh          Only the low byte was kept
  Badge (PDF)        Nguy Ån Th Ë Ánh        A letter too big for a built-in PDF font

Siobhán O'Connor
  Profile link       siobh-n-o-connor        Turned into a link

İpek Yılmaz
  Profile link       i-pek-y-lmaz            Turned into a link
  Welcome e-mail     0pek Y1lmaz             Only the low byte was kept
  Badge (PDF)        V² Y ÆÖ                 A letter too big for a built-in PDF font

Þórdís Jónsdóttir
  Profile link       -rd-s-j-nsd-ttir        Turned into a link

Jiří Dvořák
  Profile link       ji-dvo-k                Turned into a link
  Welcome e-mail     JiYí DvoYák             Only the low byte was kept
  Badge (PDF)        Ji žÒ G`o ž °           A letter too big for a built-in PDF font

María José Núñez
  Profile link       mar-a-jos-n-ez          Turned into a link

Annelies van der Berg
  Profile link       annelies-van-der-berg   Turned into a link

王小明
  Profile link       -                       Turned into a link
  Welcome e-mail     ‹␏␎                     Only the low byte was kept
  Badge (PDF)        s‹\ f                   A letter too big for a built-in PDF font

What to fix
  Profile link: Turned into a link (12 names)
    Fix: never show a slug as the name. Keep the real name next to the link.
  Welcome e-mail: Only the low byte was kept (7 names)
    Fix: write UTF-8, and say UTF-8 where the text is read.
  Badge (PDF): A letter too big for a built-in PDF font (7 names)
    Fix: give the PDF a font file that has the letter: doc.font('path/to/font.ttf').

Notes
  Member list (CSV): Excel on a Hungarian Windows opens this as KomĂˇromi GyĂ¶rgy, because the file has no byte order mark. The same goes for 10 more.
```

With `--html report.html` it also writes a page that sets each name letter by letter, once for every stop. Black is what the software printed, blue is the correction.

![The top of the demo report: two names, one row for each stop, broken letters marked like a proofreader's corrections](docs/report.png)

## Try it

It needs Node 22.18 or newer.

```sh
git clone https://github.com/komaromiGyorgy/gy-rgy
cd gy-rgy
npm ci
npx playwright-core install --only-shell chromium   # the demo fills its form in a real browser
npm run demo
npm run demo -- --html report.html
```

In your own project:

```sh
npm install --save-dev github:komaromiGyorgy/gy-rgy
npm install --save-dev playwright-core                  # only for the form stop
npx playwright-core install --only-shell chromium
```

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

`npm run site` builds the same answer as a single web page, `site/dist/index.html`. It works from a file, nothing you type leaves the browser, and the address keeps both names so you can send it to someone.

## Describe your own stops

A config file says where a name goes. This is the demo's, shortened. Save it as `gy-rgy.config.js` in an ES module project.

```js
import { csv, form, json, mail, page, pdf } from 'gy-rgy';

const member = (p) => `email=${encodeURIComponent(p.email)}`;

export default {
  url: 'http://localhost:3000',
  stops: [
    form('Sign-up form', {
      path: '/',
      fill: { '#name': (p) => p.name, '#email': (p) => p.email },
      submit: 'button',
      read: '#member-name',
    }),
    json('Member API', { path: (p) => `/api/member?${member(p)}`, pick: (data) => data.name }),
    page('Profile link', { path: (p) => `/member?${member(p)}`, pick: '#profile-link' }),
    mail('Welcome e-mail', { file: (p) => `mail/${p.email}.eml` }),
    csv('Member list (CSV)', { path: '/members.csv' }),
    pdf('Badge (PDF)', { path: (p) => `/badge.pdf?${member(p)}` }),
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
| `mail(title, { file, part })` | An `.eml` file: `body`, `subject` or `to`. It waits five seconds for the file. |
| `csv(title, { path })` or `csv(title, { file })` | The row with the person's address. It also warns when there is no byte order mark. |
| `pdf(title, { path })` | The text inside a PDF, put back in reading order. |

Exit code 0 means every name came out whole, 1 means something broke, 2 means wrong usage or a stop that could not be read.

## How it finds the reason

Each fault in the table below is also a function that damages a string. gy-rgy starts from the right name and applies them until the result is what came out, so the answer is the shortest chain that explains it, up to three steps.
Inside a longer text, such as a mail body, it looks for anything one or two steps can make of the name.
The byte tables are not typed in: they are what `TextDecoder` says about each of the 256 bytes.

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| UTF-8 read as Windows-1252 | `György` | `GyÃ¶rgy` | A connection, import or response with no character set |
| UTF-8 read as Windows-1250 | `György` | `GyĂ¶rgy` | The same, on a Central European Windows |
| Central European bytes read as Western ones | `Erdős` | `Erdõs` | Old exports and databases |
| One-byte text read as UTF-8 | `György` | `Gy�rgy` | A legacy file or field read as UTF-8 |
| Letters the target does not have | `György` | `Gy?rgy` | A column, connection or export that is not Unicode |
| Only the low byte was kept | `Erdős` | `ErdQs` | Node's `latin1` and `ascii` encodings |
| A letter too big for a built-in PDF font | `Győző` | `Gy ¡Q` | PDFKit with Helvetica, Times or Courier |
| Accents removed | `Łukasz` | `Lukasz` | Folding for search, saved as the name |
| Unknown letters deleted | `György` | `Gyrgy` | An input filter such as `[^a-zA-Z]` |
| Turned into a link | `György` | `gy-rgy` | A slug function |
| HTML codes shown as text | `György` | `Gy&ouml;rgy` | Escaped twice, or escaped outside HTML |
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
- A link is judged like any other place, so `annelies-van-der-berg` counts as changed.
- In a whole page or file, an address or link made from the name counts as a damaged copy, even if a whole copy stands beside it.
- The byte order mark warning is a rule. No spreadsheet is opened to check it.
- Names longer than 60 characters are explained with two steps at most, longer than 200 with one.
- `page()` is not a full HTML parser. An element that is never closed can swallow what follows it.
- With `--names`, the last word is taken to be the family name.
- Names written right to left have not been tried.

## How this was made

Planned, written and reviewed with Claude Code. The tests run the demo app in a real Chromium, read back its mail, CSV and PDF, and check that the output and the table shown here are what the tool does.

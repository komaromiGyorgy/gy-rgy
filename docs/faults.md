# Every way a name can break that gy-rgy knows

If it's about one name, [paste it here](https://komaromigyorgy.github.io/gy-rgy/). You get the reason right away, and how to fix it.

## The list

### The text was read with the wrong character set

A character set says which bytes stand for which letter. If one program writes a name with one set and the next one reads it with another, the letters turn into others.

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

### The font doesn't have the letter

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| A letter too big for a built-in PDF font | `Győző` | `Gy ¡Q` | PDFKit with Helvetica, Times or Courier |

### Somebody made the name simpler

Often this is meant for a link or a search, and then it ends up where people read it. The readable end of a link is called a slug.

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| Accents removed | `Łukasz` | `Lukasz` | Folding for search, saved as the name |
| Umlauts written out | `Müller` | `Mueller` | A system without umlauts |
| Turned into a link | `Łukasz Wójcik` | `lukasz-wojcik` | A slug shown as the name |
| Letters lost in a link | `György` | `gy-rgy` | A slug function that knows only a to z |
| Nothing of the name is left in the link | `王小明` | `-` | The same, with a name in another alphabet |
| A mark stayed behind | `İpek` | `i̇pek` (a separate dot on the i) | `toLowerCase()`, which makes two characters of İ |

### It was packed for another program and never unpacked

HTML, SQL, links, JSON and mail all have their own way to write special letters. Here that code is still there when a person sees the name.

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| HTML codes shown as text | `György` | `Gy&ouml;rgy` | Escaped twice, or escaped outside HTML |
| Escaped for SQL or a string, and shown | `O'Connor` | `O\'Connor` | A query put together by hand |
| Link codes shown as text | `György` | `Gy%C3%B6rgy` | A value never decoded |
| JSON codes shown as text | `György` | `Gy\u00f6rgy` | JSON cut up with string functions |
| Mail header not decoded | `György` | `=?UTF-8?Q?Gy=C3=B6rgy?=` | A header encoded twice or never decoded |
| Mail body not decoded | `György` | `Gy=C3=B6rgy` | Quoted-printable shown raw |

### Small changes that are easy to miss

| Fault | Right | Came out | Where it usually comes from |
| --- | --- | --- | --- |
| Looks right, is stored differently | `György` | `György` (ö as two characters) | Input that was never normalised |
| Turkish letters in a Romanian name | `Ștefan` | `Ştefan` | Older code pages |
| Cut short | `Komáromi György` | `Komáromi Györ` | A length limit |
| Capitals changed | `O'Connor` | `O'connor` | A title-case function |
| Name order changed | `Komáromi György` | `György Komáromi` | Given name printed before family name |

## How it finds the reason

Every fault in the list is also a small function that damages a text in exactly that way. gy-rgy takes the right name and tries these functions on it, up to three steps in a row, until the result is what came out.

- The shortest way there wins. If two are equally short, the fault that's higher up in the list wins.
- A name longer than 60 characters gets two steps at most, and one longer than 200 gets only one. More would take too long.
- In a longer text, such as a mail, it looks for any version of the name that one or two faults could have made. It skips web addresses, e-mail addresses and paths.
- If the name is also there unharmed, another copy of it in capitals or as a link doesn't count as damage.

## When a link is fine

A link doesn't need the accents. It's fine when every letter is still there, as itself or in a plain form. Capitals and separators don't matter.

- `á` can be `a`, and so on for every letter with a mark
- `ä`, `ö` and `ü` can be `a`, `o`, `u` or `ae`, `oe`, `ue`, and `å` can be `a` or `aa`
- `ø` can be `o` or `oe`, `æ` can be `ae`, `œ` can be `oe`, `ß` can be `ss`
- `ł` can be `l`, `đ` can be `d` or `dj`, `ð` can be `d`, `þ` can be `th`, `ı` can be `i`, `ħ` can be `h`

Codes such as `%C3%B6` are decoded first. A number or an id after the name is fine, and so is a path in front of it.

## Good to know

- **Characters you can't see** are shown as a symbol with their short name, or as their number, such as `<AD>`.
- **Excel:** some CSV files don't say in their first bytes that they are UTF-8. Such a file gets a note on how Excel would open it on a Hungarian Windows. gy-rgy works that out from the bytes. I haven't compared it with Excel itself.
- **The byte tables** are what `TextDecoder`, which is part of Node, says about each byte. `TextDecoder` doesn't know the two code pages of the Windows console, so those come from [Unicode's mapping files](https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/).

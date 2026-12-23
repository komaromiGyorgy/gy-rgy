# The faults gy-rgy knows

## How it finds the reason

Each fault in the table is also a function that damages a string. gy-rgy starts from the right name and applies them until the result is what came out. The answer is the shortest chain that gives it, up to three steps, and with equal chains the fault that stands higher in the table.
A name longer than 60 characters gets two steps at most, one longer than 200 only one.

A longer text, such as a mail, is searched for anything that one or two steps can make of the name. Web addresses, e-mail addresses and paths in it are left out. Next to a whole copy of the name, a heading in capitals or a link is no damage.

The byte tables are what `TextDecoder` says about each byte. It does not know the two code pages of the Windows console, so those are typed in from [Unicode's mapping files](https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/).

A character that cannot be seen is shown as a small picture of its name, or as its number, such as `<AD>`.

A CSV file without a byte order mark gets a note on how Excel would open it on a Hungarian Windows. That is worked out from the bytes. It has not been compared with Excel itself.

## When a link is whole

A link made from a name may be written plainly. It is whole when every letter is still there, as itself or in a plain form, whatever the case and the separators:

- `á` as `a`, and so on for every letter with a mark
- `ä`, `ö` and `ü` as `a`, `o`, `u` or `ae`, `oe`, `ue`, and `å` as `a` or `aa`
- `ø` as `o` or `oe`, `æ` as `ae`, `œ` as `oe`, `ß` as `ss`
- `ł` as `l`, `đ` as `d` or `dj`, `ð` as `d`, `þ` as `th`, `ı` as `i`, `ħ` as `h`

Codes such as `%C3%B6` are decoded first. A number or an id behind the name is fine, and so is a path in front of it.

## The table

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

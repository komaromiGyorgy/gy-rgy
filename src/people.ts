// Twelve made-up members, each with a name that finds a different fault.

export interface Person {
  name: string;
  family: string;
  given: string;
  from: string;
  why: string;
  id: string;
  email: string;
}

const list: [name: string, family: string, given: string, from: string, why: string][] = [
  ['Komáromi György', 'Komáromi', 'György', 'Hungarian',
    'ö and á are in both the Western and the Central European Windows code pages.'],
  ['Erdős Győző', 'Erdős', 'Győző', 'Hungarian', 'ő is not in the Western code page, Windows-1252.'],
  ['Ștefan Țurcanu', 'Țurcanu', 'Ștefan', 'Romanian',
    'Ș and Ț have a comma below, which is not the same as a cedilla.'],
  ['Łukasz Wójcik', 'Wójcik', 'Łukasz', 'Polish', 'Ł does not come apart into an L and a mark.'],
  ['Nguyễn Thị Ánh', 'Nguyễn', 'Thị Ánh', 'Vietnamese', 'ễ carries two marks on one letter.'],
  ["Siobhán O'Connor", "O'Connor", 'Siobhán', 'Irish', 'The apostrophe meets HTML and SQL escaping.'],
  ['İpek Yılmaz', 'Yılmaz', 'İpek', 'Turkish', 'A dotted capital İ and a dotless ı in one name.'],
  ['Þórdís Jónsdóttir', 'Jónsdóttir', 'Þórdís', 'Icelandic', 'Þ is a letter of its own, not a P with a mark.'],
  ['Jiří Dvořák', 'Dvořák', 'Jiří', 'Czech', 'ř is not in the Western code page.'],
  ['María José Núñez', 'Núñez', 'María José', 'Spanish', 'Two given names that belong together.'],
  ['Annelies van der Berg', 'van der Berg', 'Annelies', 'Dutch',
    'The family name starts with small words.'],
  ['王小明', '王', '小明', 'Chinese', 'No Latin letters at all.'],
];

export function person(name: string, family: string, given: string, from: string, why: string, number: number): Person {
  const id = `person-${String(number).padStart(2, '0')}`;
  return { name, family, given, from, why, id, email: `${id}@example.test` };
}

export const people: Person[] = list.map(([name, family, given, from, why], i) =>
  person(name, family, given, from, why, i + 1));

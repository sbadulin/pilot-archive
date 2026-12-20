// «Кто делал газету» on the front page. card: what the person's author card holds; with it the name
// links to the card («?author=…»). Set it only for a name present in /archive/authors-index.json or
// in the drawings list (scripts/graphics-artists.json), or the link opens an empty search.
export type Person = {first: string; surname: string; card?: string};

export const people: Person[] = [
  {first: "Олеся", surname: "Луконина", card: "материалы"},
  {first: "Константин", surname: "Луконин", card: "материалы"},
  {first: "Павел", surname: "Трутнев", card: "материалы"},
  {first: "Александр", surname: "Бочкарев", card: "материалы"},
  {first: "Вадим", surname: "Горуленко", card: "материалы"},
  {first: "Ульяна", surname: "Крикливая", card: "материалы"},
  {first: "Алексей", surname: "Ларин", card: "материалы"},
  {first: "Светлана", surname: "Безрукова"},
  {first: "Наталья", surname: "Останина"},
  {first: "Ольга", surname: "Харламова", card: "материалы"},
  {first: "Анна", surname: "Сидорова", card: "материалы"},
  {first: "Сергей", surname: "Долженко", card: "материалы"},
  {first: "Сергей", surname: "Бадулин", card: "материалы"},
  {first: "Марина", surname: "Бабич", card: "материалы"},
  {first: "Кирилл", surname: "Маковеев", card: "материалы"},
  {first: "Александр", surname: "Утюпин", card: "материалы"},
  {first: "Ирина", surname: "Луконина"},
  {first: "Леонид", surname: "Шевченко", card: "материалы"},
  {first: "Евгения", surname: "Белоусова", card: "материалы"},
  {first: "Захар", surname: "Веселов", card: "рисунки и материалы"},
  {first: "Анна", surname: "Кондратенко", card: "рисунки"},
  {first: "Владимир", surname: "Ерошенко"},
  {first: "Дарья", surname: "Демешко"},
];

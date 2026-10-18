'use strict';

const DEFAULT_TOWN = 'Balatonfüred';

// Balatonfüred és a környező települések, ahová a kiszállítás reális.
// Ha a címben ezek egyike szerepel, nem fűzzük hozzá a ", Balatonfüred"-et.
const SETTLEMENTS = [
  'Balatonfüred',
  'Csopak',
  'Balatonarács',
  'Aszófő',
  'Örvényes',
  'Tihany',
  'Balatonszőlős',
  'Lovas',
  'Paloznak',
  'Alsóörs',
  'Felsőörs',
  'Balatonalmádi',
  'Vörösberény',
  'Pécsely',
  'Balatonakali',
  'Balatonudvari',
  'Zánka',
  'Balatonkenese',
  'Veszprém',
];

// "Lovas u. 5" -> az utcanév, nem település.
const STREET_WORDS = new Set([
  'utca', 'u', 'ut', 'ter', 'koz', 'setany', 'park', 'sor', 'dulo', 'korut',
  'fasor', 'rakpart', 'lejto', 'domb', 'telep',
]);

function fold(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const FOLDED = new Set(SETTLEMENTS.map(fold));
const ZIP = /(^|[\s,])8\d{3}(?=[\s,.]|$)/;

function hasSettlement(address) {
  if (ZIP.test(address)) return true;
  const tokens = fold(address).split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.some((t, i) => FOLDED.has(t) && !STREET_WORDS.has(tokens[i + 1]));
}

// A Maps keresőszöveg: ha nincs benne település, hozzáfűzi a ", Balatonfüred"-et.
function mapsQuery(address) {
  const a = String(address).replace(/\s+/g, ' ').trim();
  return hasSettlement(a) ? a : `${a}, ${DEFAULT_TOWN}`;
}

function mapsUrl(address) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery(address))}`;
}

// Push-hoz: a cím első érdemi darabja, irányítószám és településnév nélkül.
function shortAddress(address, max = 40) {
  const segs = String(address).split(',').map((s) => s.trim()).filter(Boolean);
  const onlyPlace = (seg) => {
    const rest = seg.replace(/\b\d{4}\b/g, '').trim();
    return !rest || FOLDED.has(fold(rest));
  };
  const useful = segs.filter((s) => !onlyPlace(s));
  const pick = (useful[0] || segs[0] || String(address)).trim();
  return pick.length > max ? pick.slice(0, max - 1).trimEnd() + '…' : pick;
}

module.exports = { mapsQuery, mapsUrl, hasSettlement, shortAddress, SETTLEMENTS };

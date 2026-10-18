'use strict';

// Magyar mobil előhívók: 9 jegyű nemzeti szám (20, 30, 31, 50, 70).
const MOBILE_PREFIX = /^(20|30|31|50|70)/;

// Telefonszám -> E.164 (+36301234567). Külföldi (+49, +43 ...) számot meghagy.
// Visszatér: { ok: true, e164 } vagy { ok: false }
function normalizePhone(input) {
  if (typeof input !== 'string') return { ok: false };
  const raw = input.trim();
  if (!raw || /[^\d\s+()\-./]/.test(raw)) return { ok: false };

  let digits = raw.replace(/\D/g, '');
  if (!digits) return { ok: false };

  if (raw.startsWith('+')) {
    // már nemzetközi formában van
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('06')) {
    digits = '36' + digits.slice(2);
  } else if (digits.startsWith('0')) {
    return { ok: false };
  } else if (/^36\d{8,9}$/.test(digits)) {
    // "3630..." - országkóddal, plusz nélkül
  } else {
    // "30 123 4567" - hazai szám előhívó nélkül
    digits = '36' + digits;
  }

  if (digits.startsWith('36')) {
    const nsn = digits.slice(2);
    if (nsn.startsWith('0')) return { ok: false };
    if (nsn.length === 9 && MOBILE_PREFIX.test(nsn)) return { ok: true, e164: '+' + digits };
    if (nsn.length === 8 && !MOBILE_PREFIX.test(nsn)) return { ok: true, e164: '+' + digits };
    return { ok: false };
  }

  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return { ok: false };
  return { ok: true, e164: '+' + digits };
}

// +36301234567 -> "+36 30 123 4567". Ismeretlen formát változatlanul ad vissza.
function formatPhone(e164) {
  if (typeof e164 !== 'string' || !e164.startsWith('+36')) return e164 || '';
  const nsn = e164.slice(3);
  if (nsn.length === 9) return `+36 ${nsn.slice(0, 2)} ${nsn.slice(2, 5)} ${nsn.slice(5)}`;
  if (nsn.length === 8 && nsn[0] === '1') return `+36 1 ${nsn.slice(1, 4)} ${nsn.slice(4)}`;
  if (nsn.length === 8) return `+36 ${nsn.slice(0, 2)} ${nsn.slice(2, 5)} ${nsn.slice(5)}`;
  return e164;
}

module.exports = { normalizePhone, formatPhone };

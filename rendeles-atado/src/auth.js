'use strict';

const crypto = require('node:crypto');

const COOKIE = 'bp_auth';
const COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_GLOBAL = 40;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

// PIN-ellenőrzés, aláírt süti és próbálkozás-korlát. Állapot nincs az adatbázisban:
// a süti HMAC-kulcsa az adott szerep PIN-je, ezért a PIN cseréje minden eszközt kiléptet.
function createAuth({ pultPin, futarPin }, now = Date.now) {
  const pins = { pult: pultPin, futar: futarPin };
  const fails = new Map(); // ip -> [időbélyegek]
  let globalFails = [];

  const sign = (role, exp) =>
    crypto.createHmac('sha256', pins[role]).update(`bp1.${role}.${exp}`).digest('base64url');

  function issue(role) {
    const exp = now() + COOKIE_MAX_AGE_S * 1000;
    return `${role}.${exp}.${sign(role, exp)}`;
  }

  function roleFromCookie(value) {
    if (typeof value !== 'string') return null;
    const [role, exp, sig] = value.split('.');
    if ((role !== 'pult' && role !== 'futar') || !/^\d+$/.test(exp || '') || !sig) return null;
    if (Number(exp) < now()) return null;
    const expected = Buffer.from(sign(role, exp));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    return role;
  }

  function pinMatches(role, pin) {
    if ((role !== 'pult' && role !== 'futar') || typeof pin !== 'string') return false;
    return crypto.timingSafeEqual(sha256(pin), sha256(pins[role]));
  }

  const recent = (list) => list.filter((t) => now() - t < FAIL_WINDOW_MS);

  // Ha zárolt: hátralévő másodpercek, különben 0.
  function lockedFor(ip) {
    globalFails = recent(globalFails);
    const own = recent(fails.get(ip) || []);
    fails.set(ip, own);
    let until = 0;
    if (own.length >= MAX_FAILS_PER_IP) until = Math.max(until, own[0] + FAIL_WINDOW_MS);
    if (globalFails.length >= MAX_FAILS_GLOBAL) until = Math.max(until, globalFails[0] + FAIL_WINDOW_MS);
    return until ? Math.ceil((until - now()) / 1000) : 0;
  }

  function recordFail(ip) {
    fails.set(ip, [...recent(fails.get(ip) || []), now()]);
    globalFails.push(now());
    if (fails.size > 1000) for (const [k, v] of fails) if (!recent(v).length) fails.delete(k);
  }

  const recordSuccess = (ip) => fails.delete(ip);

  function parseCookies(header) {
    const out = {};
    for (const part of String(header || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
  }

  const roleOf = (req) => roleFromCookie(parseCookies(req.headers.cookie)[COOKIE]);

  const require_ = (role) => (req, res, next) => {
    if (roleOf(req) === role) return next();
    res.status(401).json({ error: 'auth' });
  };

  function cookieHeader(value, secure) {
    return `${COOKIE}=${value}; Max-Age=${COOKIE_MAX_AGE_S}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  }

  return {
    issue, pinMatches, lockedFor, recordFail, recordSuccess,
    roleOf, require: require_, cookieHeader, roleFromCookie,
  };
}

module.exports = { createAuth, COOKIE };

'use strict';

const webpush = require('web-push');
const { shortAddress } = require('./maps');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Szöveg a push értesítésekhez. A cím csak rövidítve kerül bele.
function buildPayload(type, row) {
  const short = shortAddress(row.address || '');
  switch (type) {
    case 'new':
      return { title: 'Új rendelés', body: `#${row.seq} · ${short}`, tag: `order-${row.id}-new`, url: '/futar' };
    case 'modified':
      return { title: `Módosult: #${row.seq}`, body: short, tag: `order-${row.id}-mod-${Date.now()}`, url: '/futar' };
    case 'cancelled':
      return { title: `Visszavonva: #${row.seq}`, body: short, tag: `order-${row.id}-cancel`, url: '/futar' };
    default:
      throw new Error(`ismeretlen push típus: ${type}`);
  }
}

const TEST_PAYLOAD = () => ({
  title: 'Teszt értesítés',
  body: 'Működik! A Burgerprof értesítések be vannak kapcsolva.',
  tag: `test-${Date.now()}`,
  url: '/futar',
});

// sender: (subscription, payloadString, options) => Promise  (teszthez cserélhető)
function createPush({ db, vapid, sender, now = Date.now, retryDelayMs = 1500, log = console }) {
  if (!sender) {
    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
  }

  const listSubs = db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions');
  const countSubs = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions');
  const upsert = db.prepare(`
    INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`);
  const remove = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
  const setMeta = db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const getMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
  const metaNum = (k) => Number(getMeta.get(k)?.value) || 0;

  // Böngészőtől kapott subscription mentése. Érvénytelen alakra false.
  function subscribe(sub) {
    const ok =
      sub && typeof sub.endpoint === 'string' && sub.endpoint.startsWith('https://') && sub.endpoint.length < 2000 &&
      sub.keys && typeof sub.keys.p256dh === 'string' && typeof sub.keys.auth === 'string';
    if (!ok) return false;
    upsert.run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, now());
    setMeta.run('push_err_at', '0'); // új feliratkozás: tiszta lap, a Teszt gomb igazolja
    return true;
  }

  async function sendOne(sub, body) {
    const subscription = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
    const opts = { TTL: 120, urgency: 'high' };
    const expired = (code) => code === 404 || code === 410;
    try {
      await sender(subscription, body, opts);
      return { ok: true };
    } catch (err) {
      let code = err && err.statusCode;
      if (expired(code)) {
        remove.run(sub.endpoint);
        return { ok: false, code, expired: true };
      }
      if (code === undefined || code === 429 || code >= 500) {
        await sleep(retryDelayMs); // egyszeri újrapróbálás hálózati / szerverhiba esetén
        try {
          await sender(subscription, body, opts);
          return { ok: true };
        } catch (err2) {
          code = err2 && err2.statusCode;
          if (expired(code)) {
            remove.run(sub.endpoint);
            return { ok: false, code, expired: true };
          }
        }
      }
      return { ok: false, code: code ?? 'network' };
    }
  }

  // Minden feliratkozásnak elküldi. Sosem dob kivételt.
  async function sendToAll(payload) {
    const subs = listSubs.all();
    if (!subs.length) return { ok: false, delivered: 0, failed: 0, reason: 'no_subscription' };
    const body = JSON.stringify(payload);
    const results = await Promise.all(subs.map((s) => sendOne(s, body)));
    const delivered = results.filter((r) => r.ok).length;
    if (delivered > 0) {
      setMeta.run('push_ok_at', String(now()));
    } else {
      setMeta.run('push_err_at', String(now()));
      // Személyes adat és endpoint nélkül: csak a státuszkód.
      log.error(`push hiba: ${results.map((r) => r.code).join(',')}`);
    }
    return { ok: delivered > 0, delivered, failed: results.length - delivered };
  }

  const notify = (type, row) => sendToAll(buildPayload(type, row));
  const sendTest = () => sendToAll(TEST_PAYLOAD());

  // A pultos figyelmeztetéséhez. Csak azt látja, amit a push szolgáltató visszajelez.
  function health() {
    if (countSubs.get().n === 0) return { ok: false, reason: 'no_subscription' };
    if (metaNum('push_err_at') > metaNum('push_ok_at')) return { ok: false, reason: 'last_failed' };
    return { ok: true };
  }

  return { subscribe, notify, sendTest, health, sendToAll };
}

module.exports = { createPush, buildPayload };

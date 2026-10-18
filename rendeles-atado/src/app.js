'use strict';

const path = require('node:path');
const express = require('express');
const { createAuth } = require('./auth');
const { createOrders, validateInput } = require('./orders');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Az Express app összerakása. Minden függőség (db, push, idő) kívülről jön, így tesztelhető.
function createApp({ config, db, push, now = Date.now, log = console }) {
  const app = express();
  const orders = createOrders(db);
  const auth = createAuth(config, now);

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);

  // Napló: csak módszer, útvonal, státusz, idő. Body-t, telefonszámot, címet soha.
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => {
      if (req.path !== '/healthz') log.log(`${req.method} ${req.baseUrl}${req.path} ${res.statusCode} ${Date.now() - t0}ms`);
    });
    next();
  });

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/healthz', (req, res) => res.type('text').send('ok'));

  app.use(
    express.static(PUBLIC_DIR, {
      extensions: ['html'],
      index: false,
      setHeaders(res, file) {
        if (file.endsWith('manifest.json')) res.type('application/manifest+json');
        // A HTML/JS mindig frissüljön a futár telefonján; csak az ikon cache-elhető.
        res.set('Cache-Control', file.includes(`${path.sep}icons${path.sep}`) ? 'public, max-age=86400' : 'no-cache');
      },
    }),
  );

  app.use(express.json({ limit: '20kb' }));

  // ---------- belépés ----------
  app.post('/api/login', (req, res) => {
    const { role, pin } = req.body || {};
    if (role !== 'pult' && role !== 'futar') return res.status(400).json({ error: 'bad_request' });
    const wait = auth.lockedFor(req.ip);
    if (wait > 0) return res.status(429).json({ error: 'too_many', retryAfterSec: wait });
    if (!auth.pinMatches(role, pin)) {
      auth.recordFail(req.ip);
      return res.status(401).json({ error: 'bad_pin' });
    }
    auth.recordSuccess(req.ip);
    res.set('Set-Cookie', auth.cookieHeader(auth.issue(role), req.secure));
    res.json({ ok: true });
  });

  const idOf = (req) => {
    const id = Number(req.params.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  };
  const fail = (res, error) =>
    res.status({ not_found: 404, closed: 409, cancelled: 409 }[error] || 400).json({ error });

  // ---------- pultos ----------
  const pult = express.Router();
  pult.use(auth.require('pult'));

  pult.get('/orders', (req, res) => {
    const t = now();
    res.json({
      serverNow: t,
      orders: orders.listActive().map((r) => orders.pultView(r, t)),
      push: push.health(),
    });
  });

  pult.post('/orders', (req, res) => {
    const v = validateInput(req.body);
    if (!v.ok) return res.status(400).json({ error: 'validation', fields: v.errors });
    const row = orders.create(v.value, now());
    push.notify('new', row);
    res.status(201).json({ order: orders.pultView(row, now()) });
  });

  pult.put('/orders/:id', (req, res) => {
    const id = idOf(req);
    if (!id) return res.status(400).json({ error: 'bad_request' });
    const v = validateInput(req.body);
    if (!v.ok) return res.status(400).json({ error: 'validation', fields: v.errors });
    const r = orders.update(id, v.value, now());
    if (!r.ok) return fail(res, r.error);
    if (r.changed) push.notify('modified', r.row);
    res.json({ order: orders.pultView(r.row, now()), changed: r.changed });
  });

  pult.post('/orders/:id/cancel', (req, res) => {
    const id = idOf(req);
    if (!id) return res.status(400).json({ error: 'bad_request' });
    const r = orders.cancel(id, now());
    if (!r.ok) return fail(res, r.error);
    if (r.changed) push.notify('cancelled', r.row);
    res.json({ ok: true });
  });

  app.use('/api/pult', pult);

  // ---------- futár ----------
  const futar = express.Router();
  futar.use(auth.require('futar'));

  futar.get('/orders', (req, res) => {
    res.json({ serverNow: now(), orders: orders.listActive().map(orders.courierView) });
  });

  const courierAction = (fn) => (req, res) => {
    const id = idOf(req);
    if (!id) return res.status(400).json({ error: 'bad_request' });
    const r = fn(id, now());
    if (!r.ok) return fail(res, r.error);
    res.json({ ok: true });
  };
  futar.post('/orders/:id/seen', courierAction(orders.markSeen));
  futar.post('/orders/:id/picked-up', courierAction(orders.markPickedUp));
  futar.post('/orders/:id/delivered', courierAction(orders.markDelivered));

  futar.get('/push/key', (req, res) => res.json({ publicKey: config.vapidPublicKey }));

  futar.post('/push/subscribe', (req, res) => {
    if (!push.subscribe(req.body)) return res.status(400).json({ error: 'bad_subscription' });
    res.json({ ok: true });
  });

  futar.post('/push/test', async (req, res) => {
    res.json(await push.sendTest());
  });

  app.use('/api/futar', futar);

  // ---------- hibakezelés ----------
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // Csak az üzenet kerül a naplóba, a kérés tartalma nem.
    log.error(`hiba: ${err.type || err.name}: ${err.type ? '' : err.message}`);
    const status = err.status && err.status < 500 ? err.status : 500;
    res.status(status).json({ error: status === 500 ? 'server' : 'bad_request' });
  });

  return { app, orders, auth };
}

module.exports = { createApp };

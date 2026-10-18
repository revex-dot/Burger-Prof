'use strict';

const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const countEl = document.getElementById('count');
const netErrorEl = document.getElementById('netError');
const pushStatus = document.getElementById('pushStatus');
const pushMsg = document.getElementById('pushMsg');
const enableBtn = document.getElementById('enablePush');
const testBtn = document.getElementById('testPush');
const guide = document.getElementById('guide');

const showLogin = loginScreen('futar', () => { start(); setupPush(); });
const acking = new Set(); // éppen nyugtázás alatt álló rendelések

const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

// ---------- rendelés kártyák ----------
function card(o) {
  const cash = o.payMethod === 'cash';
  return h('article', { class: 'card' + (o.modified ? ' card-modified' : '') },
    h('div', { class: 'card-head' },
      h('span', { class: 'seq' }, `#${o.seq}`),
      h('span', { class: 'badges' },
        o.modified && h('span', { class: 'badge badge-mod' }, 'Módosult'),
        h('span', { class: 'badge badge-src' }, o.source === 'wolt' ? 'Wolt' : 'Telefon'),
        o.status === 'picked_up' && h('span', { class: 'badge badge-picked' }, 'Átvéve'),
      ),
    ),
    h('a', { class: 'big-link addr', href: safeHref(o.mapsUrl), target: '_blank', rel: 'noopener' }, o.address),
    h('a', { class: 'big-link phone', href: safeHref(`tel:${o.phoneTel}`) }, o.phoneDisplay),
    cash
      ? h('div', { class: 'pay pay-cash' },
        h('span', { class: 'pay-label' }, 'KÉSZPÉNZ'),
        h('span', { class: 'pay-amount' }, money(o.amount)))
      : h('div', { class: 'pay pay-card' }, h('span', { class: 'pay-label' }, 'BANKKÁRTYA')),
    h('p', { class: 'items' }, o.items),
    o.note && h('p', { class: 'note' }, `Megjegyzés: ${o.note}`),
    h('div', { class: 'actions' },
      o.status !== 'picked_up' &&
        h('button', { class: 'btn btn-pickup', type: 'button', onclick: () => act(o, 'picked-up') }, 'Átvettem'),
      h('button', { class: 'btn btn-done', type: 'button', onclick: () => confirmDone(o) }, 'Kiszállítva'),
    ),
  );
}

function confirmDone(o) {
  if (confirm(`Kiszállítva: #${o.seq}?`)) act(o, 'delivered');
}

async function act(o, action) {
  try {
    await api('POST', `/api/futar/orders/${o.id}/${action}`);
  } catch (ex) {
    if (ex.status === 401) return showLogin();
    // pl. közben visszavonták: a frissítés úgyis eltünteti
  }
  refresh();
}

function render(orders) {
  listEl.replaceChildren(...orders.map(card));
  emptyEl.hidden = orders.length > 0;
  countEl.textContent = orders.length ? `${orders.length} aktív` : '';
}

// Amit a futár képernyőn lát, azt "Látta"-nak nyugtázzuk (csak látható oldalon).
function acknowledge(orders) {
  for (const o of orders) {
    if (!o.needsAck || acking.has(o.id)) continue;
    acking.add(o.id);
    api('POST', `/api/futar/orders/${o.id}/seen`).catch(() => {}).finally(() => acking.delete(o.id));
  }
}

async function refresh() {
  try {
    const { orders } = await api('GET', '/api/futar/orders');
    netErrorEl.hidden = true;
    render(orders);
    if (document.visibilityState === 'visible') acknowledge(orders);
  } catch (ex) {
    if (ex.status === 401) return showLogin();
    netErrorEl.hidden = false;
  }
}

let tick = null;
function start() {
  if (!tick) tick = poller(refresh, 5000);
  refresh();
}

// ---------- push ----------
function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function setStatus(ok, text) {
  pushStatus.textContent = text;
  pushStatus.className = 'push-status ' + (ok ? 'push-ok' : 'push-off');
  enableBtn.hidden = ok;
  testBtn.hidden = !ok;
}

async function saveSubscription(sub) {
  await api('POST', '/api/futar/push/subscribe', sub.toJSON());
}

// Induláskor: ha már van engedély és feliratkozás, újra elküldi a szervernek (öngyógyítás).
async function setupPush() {
  if (!pushSupported()) {
    const msg = isIos() && !isStandalone()
      ? 'Értesítéshez add a főképernyőhöz és onnan nyisd meg (lásd lent az 5 lépést).'
      : 'Ez a böngésző nem támogatja az értesítéseket.';
    setStatus(false, msg);
    enableBtn.hidden = true;
    return;
  }
  const reg = await navigator.serviceWorker.register('/sw.js').catch(() => null);
  if (!reg) return setStatus(false, 'Az értesítések nem indíthatók.');
  const sub = await reg.pushManager.getSubscription();
  if (Notification.permission === 'granted' && sub) {
    try { await saveSubscription(sub); setStatus(true, 'Értesítések: bekapcsolva'); return; } catch { /* lent */ }
  }
  setStatus(false, Notification.permission === 'denied'
    ? 'Az értesítések le vannak tiltva. Engedélyezd: Beállítások → Értesítések → Futár.'
    : 'Az értesítések nincsenek bekapcsolva.');
}

enableBtn.addEventListener('click', async () => {
  pushMsg.textContent = '';
  if (!pushSupported()) {
    pushMsg.textContent = 'Előbb add a főképernyőhöz, és onnan nyisd meg az appot (1–4. lépés).';
    guide.open = true;
    return;
  }
  try {
    // A kérés a koppintás hívási láncában induljon, különben az iOS elutasítja.
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      pushMsg.textContent = 'Az engedély nincs megadva. Beállítások → Értesítések → Futár → engedélyezd.';
      return;
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { publicKey } = await api('GET', '/api/futar/push/key');
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
    await saveSubscription(sub);
    setStatus(true, 'Értesítések: bekapcsolva');
    pushMsg.textContent = 'Kész. Koppints a „Teszt értesítés küldése" gombra.';
  } catch (ex) {
    if (ex.status === 401) return showLogin();
    pushMsg.textContent = 'Nem sikerült bekapcsolni. Próbáld újra, vagy töröld az ikont és add hozzá újra.';
  }
});

testBtn.addEventListener('click', async () => {
  pushMsg.textContent = 'Küldés…';
  testBtn.disabled = true;
  try {
    const r = await api('POST', '/api/futar/push/test');
    pushMsg.textContent = r.ok
      ? 'Elküldve. 5 másodpercen belül meg kell jelennie az értesítésnek. Ha nem, nézd meg a lenti hibaelhárítást.'
      : r.reason === 'no_subscription'
        ? 'Nincs bekapcsolt értesítés. Koppints az „Értesítések bekapcsolása" gombra.'
        : 'A küldés nem sikerült. Kapcsold ki-be az értesítéseket, vagy töröld az ikont és add hozzá újra.';
    if (!r.ok) setupPush();
  } catch (ex) {
    if (ex.status === 401) showLogin(); else pushMsg.textContent = 'Nincs kapcsolat.';
  } finally {
    testBtn.disabled = false;
  }
});

// Első betöltés: ha van érvényes süti, indul; ha nincs, a PIN-es képernyő jön.
api('GET', '/api/futar/orders')
  .then(() => { start(); setupPush(); })
  .catch((ex) => { if (ex.status === 401) showLogin(); else { start(); setupPush(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

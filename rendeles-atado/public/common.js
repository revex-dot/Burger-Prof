'use strict';
// Közös segédek a pult és a futár oldalhoz. Keretrendszer nélkül.

// Elem létrehozás. A szöveg mindig textNode: soha nem innerHTML (a Wolt-szöveg nem megbízható).
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  let data = null;
  try { data = await res.json(); } catch { /* nem JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || res.statusText);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Ezres tagolás kézzel: a hu-HU formázó a 4 jegyű számokat nem tagolja (8500), pedig így olvasható: 8 500.
const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0Ft`;
const clock = (ms) => new Date(ms).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });

// Linkeket csak a várt alakban engedünk: a szerver adja, de így a kliens is védett.
const safeHref = (url) =>
  typeof url === 'string' && (url.startsWith('https://www.google.com/maps/') || /^tel:\+\d+$/.test(url)) ? url : '#';

// Időzített lekérdezés, csak amíg az oldal látható. Láthatóvá váláskor azonnal fut.
function poller(fn, ms) {
  let running = false;
  async function tick() {
    if (document.visibilityState !== 'visible' || running) return;
    running = true;
    try { await fn(); } finally { running = false; }
  }
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, ms);
  return tick;
}

// PIN-es belépő réteg. onLogin: sikeres belépés után fut.
function loginScreen(role, onLogin) {
  const box = document.getElementById('login');
  const form = document.getElementById('loginForm');
  const input = document.getElementById('pin');
  const err = document.getElementById('loginError');
  const main = document.getElementById('app');
  let shown = false;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('POST', '/api/login', { role, pin: input.value.trim() });
      input.value = '';
      box.hidden = true;
      main.hidden = false;
      shown = false;
      onLogin();
    } catch (ex) {
      err.textContent =
        ex.status === 429 ? `Túl sok próba. Próbáld újra ${Math.ceil(ex.data.retryAfterSec / 60)} perc múlva.`
          : ex.status === 401 ? 'Hibás PIN.'
            : 'Nem sikerült. Ellenőrizd a netet.';
      input.select();
    }
  });

  return function show() {
    if (shown) return;
    shown = true;
    main.hidden = true;
    box.hidden = false;
    input.focus();
  };
}

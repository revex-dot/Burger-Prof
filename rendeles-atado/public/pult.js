'use strict';

const form = document.getElementById('orderForm');
const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const netErrorEl = document.getElementById('netError');
const pushWarn = document.getElementById('pushWarn');
const lastOrder = document.getElementById('lastOrder');
const lastSeq = document.getElementById('lastSeq');
const flashEl = document.getElementById('flash');
const formTitle = document.getElementById('formTitle');
const submitBtn = document.getElementById('submitBtn');
const cancelEditBtn = document.getElementById('cancelEdit');
const formError = document.getElementById('formError');
const amountReq = document.getElementById('amountReq');

const showLogin = loginScreen('pult', () => start());

const STATUS_LABEL = { new: 'Új', seen: 'Látta', picked_up: 'Átvéve' };
let editingId = null;
let orders = [];
let serverOffset = 0; // szerveridő - kliensidő, a "mennyi ideje" kijelzéshez
const choice = { payMethod: null, source: null };

// ---------- űrlap ----------
function setChoice(group, value) {
  choice[group] = value;
  for (const b of form.querySelectorAll(`.choice[data-group="${group}"]`)) {
    b.setAttribute('aria-pressed', String(b.dataset.value === value));
  }
  if (group === 'payMethod') amountReq.hidden = value !== 'cash';
}
for (const b of form.querySelectorAll('.choice')) {
  b.addEventListener('click', () => setChoice(b.dataset.group, b.dataset.value));
}

function clearErrors() {
  formError.textContent = '';
  for (const p of form.querySelectorAll('[data-error]')) p.textContent = '';
}

function showFieldErrors(fields) {
  for (const [k, msg] of Object.entries(fields || {})) {
    const p = form.querySelector(`[data-error="${k}"]`);
    if (p) p.textContent = msg;
  }
}

function resetForm() {
  form.reset();
  setChoice('payMethod', null);
  setChoice('source', null);
  editingId = null;
  formTitle.textContent = 'Új rendelés';
  submitBtn.textContent = 'Átadás futárnak';
  cancelEditBtn.hidden = true;
  clearErrors();
}

function fillForm(o) {
  resetForm();
  editingId = o.id;
  form.phone.value = o.phoneDisplay;
  form.address.value = o.address;
  form.amount.value = o.amount ?? '';
  form.items.value = o.items;
  form.note.value = o.note ?? '';
  setChoice('payMethod', o.payMethod);
  setChoice('source', o.source);
  formTitle.textContent = `Szerkesztés: #${o.seq}`;
  submitBtn.textContent = 'Mentés és értesítés a futárnak';
  cancelEditBtn.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

cancelEditBtn.addEventListener('click', resetForm);

function flash(text) {
  flashEl.textContent = text;
  flashEl.hidden = false;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { flashEl.hidden = true; }, 6000);
}

lastOrder.addEventListener('click', () => { lastOrder.hidden = true; });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors();
  const body = {
    phone: form.phone.value,
    address: form.address.value,
    payMethod: choice.payMethod,
    amount: form.amount.value,
    items: form.items.value,
    source: choice.source,
    note: form.note.value,
  };
  submitBtn.disabled = true;
  try {
    if (editingId) {
      const r = await api('PUT', `/api/pult/orders/${editingId}`, body);
      flash(r.changed ? `Módosítva: #${r.order.seq}. A futár értesítést kapott.` : 'Nem volt változás.');
      resetForm();
    } else {
      const r = await api('POST', '/api/pult/orders', body);
      resetForm();
      lastSeq.textContent = `#${r.order.seq}`;
      lastOrder.hidden = false;
    }
    refresh();
  } catch (ex) {
    if (ex.status === 401) return showLogin();
    if (ex.status === 400 && ex.data && ex.data.fields) {
      showFieldErrors(ex.data.fields);
      formError.textContent = 'Javítsd a pirossal jelölt mezőket.';
    } else if (ex.status === 409 || ex.status === 404) {
      formError.textContent = 'Ez a rendelés már le van zárva, nem módosítható.';
      resetForm();
      refresh();
    } else {
      formError.textContent = 'Nem sikerült elküldeni. Ellenőrizd a netet, és próbáld újra.';
    }
  } finally {
    submitBtn.disabled = false;
  }
});

// ---------- lista ----------
function orderItem(o) {
  const nowServer = Date.now() + serverOffset;
  const mins = Math.max(0, Math.floor((nowServer - o.createdAt) / 60000));
  return h('article', { class: 'order' + (o.alert ? ' order-alert' : '') },
    h('div', { class: 'order-head' },
      h('span', { class: 'seq' }, `#${o.seq}`),
      h('span', { class: `status status-${o.status}` }, STATUS_LABEL[o.status] || o.status),
      o.modified && h('span', { class: 'badge badge-mod' }, 'Módosult'),
      h('span', { class: 'since' }, `${clock(o.createdAt)} · ${mins} perce`),
    ),
    o.alert && h('p', { class: 'alert-text' }, 'Nem látta, hívd a futárt.'),
    h('p', { class: 'order-addr' }, o.address),
    h('p', { class: 'order-pay' },
      o.payMethod === 'cash' ? `Készpénz ${money(o.amount)}` : 'Bankkártya',
      ` · ${o.source === 'wolt' ? 'Wolt' : 'Telefon'}`),
    h('p', { class: 'order-items' }, o.items),
    h('div', { class: 'order-actions' },
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => fillForm(o) }, 'Szerkesztés'),
      h('button', { class: 'btn btn-danger', type: 'button', onclick: () => cancelOrder(o) }, 'Visszavonás'),
    ),
  );
}

async function cancelOrder(o) {
  if (!confirm(`Visszavonod a #${o.seq} rendelést? A futár értesítést kap.`)) return;
  try {
    await api('POST', `/api/pult/orders/${o.id}/cancel`);
    if (editingId === o.id) resetForm();
    flash(`Visszavonva: #${o.seq}.`);
  } catch (ex) {
    if (ex.status === 401) return showLogin();
    flash('Nem sikerült visszavonni, próbáld újra.');
  }
  refresh();
}

async function refresh() {
  try {
    const data = await api('GET', '/api/pult/orders');
    netErrorEl.hidden = true;
    serverOffset = data.serverNow - Date.now();
    orders = data.orders;
    listEl.replaceChildren(...orders.map(orderItem));
    emptyEl.hidden = orders.length > 0;
    pushWarn.hidden = data.push.ok;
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

api('GET', '/api/pult/orders')
  .then(() => start())
  .catch((ex) => { if (ex.status === 401) showLogin(); else start(); });

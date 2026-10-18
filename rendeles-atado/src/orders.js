'use strict';

const { normalizePhone, formatPhone } = require('./phone');
const { mapsUrl } = require('./maps');
const { isActive, ACTIVE } = require('./states');

const TZ = 'Europe/Budapest';
// A "nap" hajnali 4-kor vált: az éjfél után is nyitva tartó esetben a sorszám nem indul újra.
const DAY_CUTOFF_HOUR = 4;
const ALERT_AFTER_MS = 3 * 60 * 1000;
const RETAIN_MS = 24 * 60 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});

// Üzleti nap (YYYY-MM-DD), budapesti idő szerint, 04:00-s határral.
function businessDay(ms) {
  const p = Object.fromEntries(dayFormat.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  if (Number(p.hour) < DAY_CUTOFF_HOUR) {
    return new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) - 1)).toISOString().slice(0, 10);
  }
  return `${p.year}-${p.month}-${p.day}`;
}

function parseAmount(v) {
  if (v === null || v === undefined || v === '') return { empty: true };
  const s = String(v).replace(/ft$/i, '').replace(/[\s.]/g, '');
  if (!/^\d{1,7}$/.test(s)) return { invalid: true };
  const n = Number(s);
  return n >= 1 && n <= 1_000_000 ? { value: n } : { invalid: true };
}

// Pultos űrlap ellenőrzése. { ok:true, value } vagy { ok:false, errors:{mező:üzenet} }
function validateInput(body) {
  const b = body && typeof body === 'object' ? body : {};
  const errors = {};
  const text = (v) => (typeof v === 'string' ? v.replace(/\r/g, '').trim() : '');

  const phone = normalizePhone(typeof b.phone === 'string' ? b.phone : '');
  if (!phone.ok) errors.phone = 'Ezen a számon hív a futár. Ellenőrizd a telefonszámot.';

  const address = text(b.address).replace(/\s+/g, ' ');
  if (!address) errors.address = 'Add meg a címet.';
  else if (address.length > 200) errors.address = 'Túl hosszú cím.';

  const payMethod = b.payMethod;
  if (payMethod !== 'cash' && payMethod !== 'card') errors.payMethod = 'Válassz fizetési módot.';

  const amount = parseAmount(b.amount);
  if (amount.invalid) errors.amount = 'Az összeg csak szám lehet (Ft).';
  else if (payMethod === 'cash' && amount.empty) errors.amount = 'Készpénznél add meg az összeget.';

  const items = text(b.items);
  if (!items) errors.items = 'Írd be, mi a rendelés.';
  else if (items.length > 500) errors.items = 'Túl hosszú szöveg.';

  const source = b.source;
  if (source !== 'phone' && source !== 'wolt') errors.source = 'Válaszd ki a forrást.';

  const note = text(b.note);
  if (note.length > 300) errors.note = 'Túl hosszú megjegyzés.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      phone: phone.e164,
      address,
      payMethod,
      amount: amount.value ?? null,
      items,
      source,
      note: note || null,
    },
  };
}

function createOrders(db) {
  const insert = db.prepare(`
    INSERT INTO orders (day, seq, phone, address, note, pay_method, amount_huf, items, source, status, created_at)
    VALUES (@day, @seq, @phone, @address, @note, @payMethod, @amount, @items, @source, 'new', @now)`);
  const nextSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM orders WHERE day = ?');
  const byId = db.prepare('SELECT * FROM orders WHERE id = ?');
  const activeList = db.prepare(
    `SELECT * FROM orders WHERE closed_at IS NULL AND status IN (${ACTIVE.map(() => '?').join(',')}) ORDER BY id`,
  );

  const createTx = db.transaction((v, now) => {
    const seq = nextSeq.get(businessDay(now)).n;
    const info = insert.run({ ...v, day: businessDay(now), seq, now });
    return byId.get(info.lastInsertRowid);
  });

  const get = (id) => byId.get(id);
  const create = (value, now) => createTx(value, now);
  const listActive = () => activeList.all(...ACTIVE);

  function update(id, v, now) {
    const row = get(id);
    if (!row) return { ok: false, error: 'not_found' };
    if (!isActive(row.status)) return { ok: false, error: 'closed' };
    const same =
      row.phone === v.phone && row.address === v.address && row.pay_method === v.payMethod &&
      row.amount_huf === v.amount && row.items === v.items && row.source === v.source &&
      (row.note ?? null) === v.note;
    if (same) return { ok: true, row, changed: false };
    db.prepare(`
      UPDATE orders SET phone=@phone, address=@address, note=@note, pay_method=@payMethod,
        amount_huf=@amount, items=@items, source=@source, modified_at=@now, modified_seen_at=NULL
      WHERE id=@id`).run({ ...v, id, now });
    return { ok: true, row: get(id), changed: true };
  }

  function cancel(id, now) {
    const row = get(id);
    if (!row) return { ok: false, error: 'not_found' };
    if (row.status === 'cancelled') return { ok: true, row, changed: false };
    if (!isActive(row.status)) return { ok: false, error: 'closed' };
    db.prepare("UPDATE orders SET status='cancelled', closed_at=? WHERE id=?").run(now, id);
    return { ok: true, row: get(id), changed: true };
  }

  // A futár oldala látható és a kártya megjelent: Új -> Látta, és a módosítás is nyugtázva.
  function markSeen(id, now) {
    const row = get(id);
    if (!row) return { ok: false, error: 'not_found' };
    if (!isActive(row.status)) return { ok: true, row, changed: false };
    let changed = false;
    if (row.status === 'new') {
      db.prepare("UPDATE orders SET status='seen', seen_at=? WHERE id=?").run(now, id);
      changed = true;
    }
    if (row.modified_at && !row.modified_seen_at) {
      db.prepare('UPDATE orders SET modified_seen_at=? WHERE id=?').run(now, id);
      changed = true;
    }
    return { ok: true, row: get(id), changed };
  }

  function markPickedUp(id, now) {
    const row = get(id);
    if (!row) return { ok: false, error: 'not_found' };
    if (row.status === 'cancelled') return { ok: false, error: 'cancelled' };
    if (row.status === 'picked_up' || row.status === 'delivered') return { ok: true, row, changed: false };
    db.prepare(`
      UPDATE orders SET status='picked_up', picked_up_at=@now, seen_at=COALESCE(seen_at,@now),
        modified_seen_at=CASE WHEN modified_at IS NOT NULL AND modified_seen_at IS NULL THEN @now ELSE modified_seen_at END
      WHERE id=@id`).run({ id, now });
    return { ok: true, row: get(id), changed: true };
  }

  function markDelivered(id, now) {
    const row = get(id);
    if (!row) return { ok: false, error: 'not_found' };
    if (row.status === 'cancelled') return { ok: false, error: 'cancelled' };
    if (row.status === 'delivered') return { ok: true, row, changed: false };
    db.prepare(`
      UPDATE orders SET status='delivered', closed_at=@now, picked_up_at=COALESCE(picked_up_at,@now),
        seen_at=COALESCE(seen_at,@now),
        modified_seen_at=CASE WHEN modified_at IS NOT NULL AND modified_seen_at IS NULL THEN @now ELSE modified_seen_at END
      WHERE id=@id`).run({ id, now });
    return { ok: true, row: get(id), changed: true };
  }

  // 1) a 24 óránál régebben aktívan maradt rendelést lezárja (visszavonja), hogy címet ne őrizzünk örökre;
  // 2) a lezárás után 24 órával törli a telefont, a címet és a megjegyzést.
  function cleanup(now) {
    const cutoff = now - RETAIN_MS;
    const closedStale = db
      .prepare("UPDATE orders SET status='cancelled', closed_at=? WHERE closed_at IS NULL AND created_at < ?")
      .run(now, cutoff).changes;
    const scrubbed = db
      .prepare(`UPDATE orders SET phone=NULL, address=NULL, note=NULL, scrubbed_at=?
                WHERE closed_at IS NOT NULL AND closed_at < ? AND scrubbed_at IS NULL`)
      .run(now, cutoff).changes;
    return { closedStale, scrubbed };
  }

  // Igaz, ha a futár még nem látta (új rendelés, vagy nyugtázatlan módosítás).
  function unseenSince(row) {
    if (!isActive(row.status)) return null;
    if (row.status === 'new') return row.created_at;
    if (row.modified_at && !row.modified_seen_at) return row.modified_at;
    return null;
  }

  function pultView(row, now) {
    const since = unseenSince(row);
    return {
      id: row.id,
      seq: row.seq,
      status: row.status,
      phone: row.phone,
      phoneDisplay: formatPhone(row.phone),
      address: row.address,
      payMethod: row.pay_method,
      amount: row.amount_huf,
      items: row.items,
      source: row.source,
      note: row.note,
      createdAt: row.created_at,
      modified: row.modified_at !== null,
      unseen: since !== null,
      alert: since !== null && now - since >= ALERT_AFTER_MS,
    };
  }

  function courierView(row) {
    return {
      id: row.id,
      seq: row.seq,
      status: row.status,
      address: row.address,
      mapsUrl: mapsUrl(row.address),
      phoneTel: row.phone,
      phoneDisplay: formatPhone(row.phone),
      payMethod: row.pay_method,
      amount: row.pay_method === 'cash' ? row.amount_huf : null,
      items: row.items,
      note: row.note,
      source: row.source,
      modified: row.modified_at !== null,
      needsAck: unseenSince(row) !== null,
      createdAt: row.created_at,
    };
  }

  return {
    get, create, update, cancel, markSeen, markPickedUp, markDelivered,
    listActive, cleanup, pultView, courierView,
  };
}

module.exports = { createOrders, validateInput, businessDay, ALERT_AFTER_MS };

'use strict';

// Új -> Látta -> Átvéve -> Kiszállítva; bármelyik aktívból -> Visszavonva.
const FLOW = ['new', 'seen', 'picked_up', 'delivered'];
const ACTIVE = ['new', 'seen', 'picked_up'];

const isActive = (status) => ACTIVE.includes(status);

// 'ok'      - az átmenet megengedett
// 'noop'    - már ebben az állapotban van (dupla koppintás, polling versenyhelyzet)
// 'invalid' - nem megengedett (visszafelé lépés, lezárt rendelés módosítása)
// Előre lehet ugrani (pl. Új -> Átvéve), hogy a futár ne ragadjon be.
function transition(from, to) {
  if (from === to) return 'noop';
  if (to === 'cancelled') return isActive(from) ? 'ok' : 'invalid';
  const f = FLOW.indexOf(from);
  const t = FLOW.indexOf(to);
  if (f === -1 || t === -1) return 'invalid';
  return t > f ? 'ok' : 'invalid';
}

// Szerkeszteni csak aktív rendelést lehet.
const canEdit = isActive;

module.exports = { FLOW, ACTIVE, isActive, transition, canEdit };

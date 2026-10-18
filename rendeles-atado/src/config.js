'use strict';

// Környezeti változók beolvasása és ellenőrzése. A PIN-eket a hibaüzenetben sem írjuk ki.
function loadConfig(env = process.env) {
  const errors = [];
  const need = (name) => {
    const v = (env[name] || '').trim();
    if (!v) errors.push(`${name}: hiányzik`);
    return v;
  };

  const pultPin = need('PULT_PIN');
  const futarPin = need('FUTAR_PIN');
  if (pultPin && pultPin.length < 6) errors.push('PULT_PIN: legalább 6 karakter legyen');
  if (futarPin && futarPin.length < 6) errors.push('FUTAR_PIN: legalább 6 karakter legyen');
  if (pultPin && pultPin === futarPin) errors.push('PULT_PIN és FUTAR_PIN nem lehet azonos');

  const vapidPublicKey = need('VAPID_PUBLIC_KEY');
  const vapidPrivateKey = need('VAPID_PRIVATE_KEY');
  const vapidSubject = need('VAPID_SUBJECT');
  if (vapidSubject && !/^(mailto:|https:\/\/)/.test(vapidSubject)) {
    errors.push('VAPID_SUBJECT: "mailto:cim@pelda.hu" vagy https:// címmel kezdődjön');
  }

  if (errors.length) {
    throw new Error('Hibás beállítás:\n - ' + errors.join('\n - '));
  }

  return {
    pultPin,
    futarPin,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    port: Number.parseInt(env.PORT, 10) || 3000,
    dbPath: env.DB_PATH || './data/burgerprof.db',
    trustProxyHops: Number.parseInt(env.TRUST_PROXY_HOPS ?? '1', 10),
  };
}

module.exports = { loadConfig };

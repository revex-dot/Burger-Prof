# Burgerprof rendelés-átadó

Minimális webes rendszer: a pultos felviszi a rendelést, a futár push értesítést kap, és egy koppintással hív vagy navigál.

- **`/pult`** – a pultos oldala (telefon vagy tablet): rendelés felvitele, aktív lista, szerkesztés, visszavonás.
- **`/futar`** – a futár oldala (iPhone, főképernyőre téve): nagy kártyák, hívás, Google Maps, Átvettem / Kiszállítva.

Node.js + Express + SQLite, keretrendszer nélküli HTML/CSS/JS. A repó többi része (Flutter app, `prototipus/`, `promo-video/`) ettől független.

## Hogyan működik

```
Új ──► Látta ──► Átvéve ──► Kiszállítva
 └───────┴──────────┴─────► Visszavonva (csak pultos)
```

- A pultos beküldi a rendelést → automatikus sorszám (naponta 1-től, **hajnali 4-kor** indul újra, hogy az éjfél utáni rendelések ne zavarják) → a futár push értesítést kap.
- **„Látta"** akkor lesz, amikor a futár oldala **látható** a telefonon és a kártya megjelent (értesítésre koppintás vagy az app megnyitása). Zárolt képernyőn nem.
- Ha egy rendelés 3 perc után is „Új", a pultos listán **piros** lesz: „Nem látta, hívd a futárt." Ugyanez igaz a **módosításra** is: ha a pultos javít egy rendelést, és a futár 3 percen belül nem nyitja meg, pirosra vált.
- **Ez a valódi biztosíték, nem a push.** A push az iOS-en best-effort: 5 másodpercen belüli kézbesítést senki nem garantálhat. A „Látta" állapot viszont a futár tényleges megnyitását jelzi.
- A „A futár értesítése nem működik, hívd telefonon." figyelmeztetés akkor jelenik meg, ha nincs bekapcsolt értesítés, vagy a push szolgáltató hibát jelzett (pl. lejárt feliratkozás). Azt **nem** látja, ha a push elfogadva lett, de a telefon nem jelenítette meg (Fókusz mód, kikapcsolt értesítés). Ezekre a piros 3 perces jelzés a védelem.

## Indítás helyben

```bash
cd rendeles-atado
npm install
cp .env.example .env        # majd töltsd ki (lásd lent)
npm run vapid               # kiírja a VAPID kulcspárt, másold a .env-be
npm run dev                 # http://localhost:3000/pult és /futar
npm test                    # tesztek
```

Helyben (`localhost`) a push csak böngészőben próbálható. Az iPhone-hoz HTTPS-es, kint lévő cím kell, lásd a deploy részt.

## Környezeti változók

| Változó | Kötelező | Leírás |
|---|---|---|
| `PULT_PIN` | igen | A pultos belépő PIN-je. Legalább 6 karakter. |
| `FUTAR_PIN` | igen | A futár PIN-je. Legalább 6 karakter, nem lehet azonos a pultoséval. |
| `VAPID_PUBLIC_KEY` | igen | Push kulcs (publikus). |
| `VAPID_PRIVATE_KEY` | igen | Push kulcs (titkos). **Nem kerülhet GitHubra.** |
| `VAPID_SUBJECT` | igen | Kapcsolattartó, pl. `mailto:cimed@pelda.hu`. |
| `PORT` | nem | Alapértelmezés: 3000 (Railway automatikusan beállítja). |
| `DB_PATH` | nem | Az SQLite fájl helye. Dockerben `/data/burgerprof.db`. |
| `TRUST_PROXY_HOPS` | nem | Hány proxy van az app előtt (alapértelmezés: 1). A belépési próbálkozások IP-szerinti korlátozásához kell. |

### VAPID kulcsok generálása

```bash
npm run vapid
```

A kimenet `Public Key` és `Private Key` sorát másold a `VAPID_PUBLIC_KEY` és `VAPID_PRIVATE_KEY` változóba. A kulcspárt **ne cseréld később**, mert a futárnak újra be kellene kapcsolnia az értesítéseket.

## Deploy: Railway (böngészőből, terminál nélkül)

A felület változhat, a lényeg ugyanez marad. HTTPS kötelező a push-hoz, a Railway adja.

1. Regisztrálj a [railway.com](https://railway.com) oldalon (GitHub-fiókkal), és hozz létre egy **New Project → Deploy from GitHub repo** projektet. Válaszd a `Burger-Prof` repót.
2. A létrejött szolgáltatásnál **Settings**:
   - **Source → Root Directory:** `rendeles-atado`
   - **Source → Branch:** `Weboldal-design` (vagy az az ág, ahová a kód kerül)
   - **Region:** EU (Amszterdam / „EU West"). Ellenőrizd, hogy nem US régió van beállítva (adatvédelem).
   - A Railway a mappában lévő `Dockerfile`-t automatikusan felismeri és azzal épít.
3. **Volume** (tartós tárhely az adatbázisnak): a projekt vásznán **Add → Volume**, kapcsold a szolgáltatáshoz, **Mount path: `/data`**.
4. **Variables:** vedd fel a fenti kötelező változókat (`PULT_PIN`, `FUTAR_PIN`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). A `PORT`-ot nem kell.
5. **Settings → Networking → Generate Domain:** kapsz egy `https://....up.railway.app` címet. Ez lesz az oldal címe: `…/pult` és `…/futar`. (Később saját domain is köthető.)
6. (Ajánlott) **Settings → Healthcheck Path:** `/healthz`.
7. Deploy után nyisd meg a `…/healthz` címet: „ok"-ot kell látnod.

Frissítéskor a Railway minden új commitnál újraépít. Rövid kiesés lehet, ez rendben van, mert a futár oldala 5 másodpercenként újrapróbál.

**PIN cseréje:** írd át a változót a Railway-ben. Minden eszköz kilép, és az új PIN-nel kell újra belépni. Elveszett vagy ellopott telefonnál ezt tedd meg.

## Útmutató a futárnak (iPhone, iOS 16.4 vagy újabb)

1. **Safari:** nyisd meg a `https://…/futar` címet a **Safari**ban (ne Chrome-ban).
2. **Megosztás:** koppints alul a Megosztás gombra (négyzet felfelé nyíllal).
3. **Főképernyőhöz adás:** görgess lejjebb, válaszd a „Főképernyőhöz adás", majd a „Hozzáadás" lehetőséget.
4. **Megnyitás a főképernyőről:** zárd be a Safarit, és az új **Futár** ikonnal nyisd meg az appot. Lépj be a PIN-nel (csak egyszer kell).
5. **Értesítések bekapcsolása:** koppints az „Értesítések bekapcsolása" gombra, és az iPhone kérdésére válaszd az **Engedélyezés**-t. Utána koppints a **„Teszt értesítés küldése"** gombra: pár másodpercen belül meg kell jelennie egy értesítésnek.

**Ha nem jön értesítés:**
- Az iPhone legyen iOS 16.4 vagy újabb (Beállítások → Általános → Szoftverfrissítés).
- Ha elutasítottad az engedélyt: Beállítások → Értesítések → Futár → Értesítések engedélyezése.
- Fókusz / Ne zavarjanak módban engedélyezd a Futár appot.
- Töröld az ikont a főképernyőről, és kezdd újra a 3. lépéstől.

Az értesítés a zárolt képernyőn is mutatja a sorszámot és a rövidített címet.

## Első napi ellenőrző lista

Ezt a valódi iPhone-on és az éles címen érdemes végigpróbálni:

1. A futár végigcsinálja az útmutatót, a **Teszt értesítés** megérkezik főképernyőről megnyitott appból.
2. A pultos felvisz egy próbarendelést, a futár iPhone-ja értesítést kap, rákoppint, megnyílik a `/futar`.
3. A pultos listán a rendelés **Látta** lesz.
4. A telefonszámra koppintva a tárcsázó a helyes számmal nyílik meg.
5. A címre koppintva a Google Maps a helyes címet nyitja meg. Teszteld egy település nélküli címmel is (pl. „Széchenyi u. 12.").
6. A pultos szerkeszti a rendelést → a futár „Módosult: #…" értesítést kap, a kártyán „Módosult" jelvény látszik.
7. A pultos visszavon egy rendelést → a futár értesítést kap, a kártya eltűnik.
8. Zárold le a futár telefonját, vidd fel a rendelést, és várj 3 percet: a pultos listán pirosra kell váltania. Ez a push-tól független biztosíték.
9. Kapcsold ki a futár iPhone-ján az értesítést (Beállítások → Értesítések → Futár → ki), és vigyél fel egy rendelést. A telefon nem fog jelezni, ezért a pultosnál 3 perc után pirosra kell váltania. (Ha a push szolgáltató hibát jelez, a „A futár értesítése nem működik" sáv is megjelenik.) Utána kapcsold vissza.

Próbarendelés után nincs külön törlés: kiszállítva vagy visszavonva jelölve 24 órán belül törlődik a személyes adata.

## Adatkezelés

- A **telefonszám, a cím és a megjegyzés** a rendelés lezárása (kiszállítva / visszavonva) után **24 órával törlődik** (a takarító job indításkor és óránként fut). A sorszám, a fizetési mód, az összeg, a tartalom és a forrás megmarad.
- Ha egy rendelés 24 óránál tovább aktív marad (elfelejtették lezárni), a rendszer visszavonja (push nélkül), majd az adatai is törlődnek.
- A szerver naplója csak `módszer útvonal státusz idő` sorokat tartalmaz. Telefonszám, cím vagy rendelés-tartalom soha nem kerül bele.
- A push üzenet titkosítva megy a push szolgáltatón (Apple) keresztül. A zárolt képernyőn viszont látszik a sorszám és a rövidített cím.
- Hosting: EU régió (lásd a deploy részt).

## Hozzáférés

- Két PIN: a pultosé a `/pult`-hoz, a futáré a `/futar`-hoz. Sikeres belépés után egy évig érvényes, `httpOnly` süti marad a telefonon.
- Hibás PIN-eknél IP-nként 5 próbálkozás után 15 percre zár. Ezen felül az összes IP együtt legfeljebb 40 hibás próbát enged 15 percenként. Ez csak az új belépést érinti, a már belépett telefonokat nem.

## Fájlok

```
src/phone.js    telefonszám normalizálás (+36 formára)
src/maps.js     Google Maps link (település nélküli címhez: ", Balatonfüred")
src/states.js   állapotgép
src/orders.js   rendelések, sorszám, takarítás
src/push.js     web-push, figyelmeztetés a pultosnak
src/auth.js     PIN, süti, próbálkozás-korlát
src/app.js      Express útvonalak
public/         pult és futár oldal, service worker, manifest
test/           node:test tesztek (npm test)
```

A Maps-linknél használt településlista a `src/maps.js` elején van (`SETTLEMENTS`), bővíthető.

# Prépa course

Programme de course à pied sur mesure (5 km, 10 km, semi, marathon), ajusté aux séances importées depuis Garmin Connect (CSV).
Application web installable : les données restent sur le téléphone de chacun, avec sauvegarde / restauration par fichier,
sauvegarde automatique chiffrée chaque mois et synchronisation chiffrée entre appareils (facultative).

- `engine.js` : moteur du programme (testable avec Node)
- `csv.js` : lecture des exports CSV Garmin
- `sync.js` : chiffrement (AES-GCM, clé tirée d'un code de 16 caractères) et fusion pour la synchronisation et la sauvegarde
- `app.js`, `shell.html` : interface
- `build-web.js` : assemble l'application dans `docs/` (servie par Cloudflare Pages), avec le service worker
- `functions/api/sync.js` : copie chiffrée du programme (base D1 `DB`) ; le serveur ne peut pas la lire
- `functions/api/push.js` : rappels du matin (Web Push) ; clés VAPID créées par le serveur au premier besoin
- `.github/workflows/rappels.yml` : appelle chaque heure `/api/push?run` pour envoyer les rappels dus
- `sim/` : simulations
  - `node sim/static.js 3000` : contrôles semaine par semaine sur des profils variés
  - `node sim/dyn.js 300` : coureurs virtuels qui suivent le programme
  - `node sim/refs.js 800` : comparaison avec les repères des méthodes connues (Daniels, Pfitzinger, Higdon, 80/20, affûtage)
  - `node sim/push-test.js` : test du serveur de rappels (chiffrement RFC 8291, signature VAPID)

Publier une nouvelle version : `node build-web.js`, puis commit et push. Les personnes qui ont installé l'appli voient « Nouvelle version disponible » et choisissent quand mettre à jour.

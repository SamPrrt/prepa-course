# Prépa course

Programme de course à pied sur mesure (5 km, 10 km, semi, marathon), ajusté aux séances importées depuis Garmin Connect (CSV).
Application web installable : les données restent sur le téléphone de chacun, avec sauvegarde / restauration par fichier.

- `engine.js` : moteur du programme (testable avec Node)
- `csv.js` : lecture des exports CSV Garmin
- `app.js`, `shell.html` : interface
- `build-web.js` : assemble l'application dans `docs/` (servie par GitHub Pages)
- `sim/` : simulations (`node sim/static.js 10000`, `node sim/dyn.js 150`)

Publier une nouvelle version : `node build-web.js`, puis commit et push. Les personnes qui ont installé l'appli voient « Nouvelle version disponible » et choisissent quand mettre à jour.

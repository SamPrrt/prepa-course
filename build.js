// Assemble la page publiée : insère engine.js, csv.js et app.js dans shell.html.
const fs = require('fs');
const read = f => fs.readFileSync(__dirname + '/' + f, 'utf8').replace(/<\/script/gi, '<\/script');
let html = fs.readFileSync(__dirname + '/shell.html', 'utf8');
html = html.replace('/*ENGINE*/', () => read('engine.js')).replace('/*CSV*/', () => read('csv.js')).replace('/*SYNC*/', () => read('sync.js')).replace('/*APP*/', () => read('app.js'));
fs.writeFileSync(__dirname + '/prepa-5km.html', html);
// version locale pour l'aperçu (avec squelette)
fs.writeFileSync(__dirname + '/preview.html', '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body style="margin:0">' + html + '</body></html>');
console.log('ok', html.length);

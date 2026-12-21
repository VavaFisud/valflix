// Accès à distance : ouvre un tunnel Cloudflare gratuit vers VALFLIX et affiche le lien privé.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 8765;
const LOCAL = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getKey = () => fetch(`${LOCAL}/api/key`).then(r => r.json()).then(j => j.key).catch(() => null);

let key = await getKey(), server = null;
if (!key) {
  console.log('  Démarrage de VALFLIX…');
  server = spawn(process.execPath, [path.join(DIR, 'server.js')], { stdio: 'inherit' });
  for (let i = 0; i < 40 && !key; i++) { await sleep(500); key = await getKey(); }
}
if (!key) { console.error('\n  VALFLIX ne répond pas. Lance-le d\'abord, puis relance ce script.'); process.exit(1); }

const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
cf.on('error', () => {
  console.error('\n  cloudflared n\'est pas installé.\n  Mac : brew install cloudflared\n  Windows : winget install --id Cloudflare.cloudflared\n  Puis relance ce script.');
  server?.kill(); process.exit(1);
});
let shown = false;
const read = d => {
  const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(d));
  if (m && !shown) {
    shown = true;
    console.log(`\n  Ton lien privé (à ouvrir sur ton téléphone ou un autre ordinateur) :\n\n    ${m[0]}/?k=${key}\n\n  Garde cette fenêtre ouverte. Le lien change à chaque lancement.\n  Toute personne qui a ce lien peut utiliser ton VALFLIX : ne le partage pas.\n`);
  }
};
cf.stdout.on('data', read); cf.stderr.on('data', read);
cf.on('close', code => { console.log(`  Tunnel fermé${code ? ` (code ${code})` : ''}.`); server?.kill(); process.exit(code || 0); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cf.kill(); server?.kill(); process.exit(0); });

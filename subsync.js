// Calage automatique des sous-titres sur les dialogues.
// 1. ffmpeg sort la bande « voix » du son (canal central d'un 5.1 quand il existe) ; on en tire, par tranche de 20 ms,
//    une mesure de « ça parle » : énergie dans la bande de la voix + rythme syllabique (la parole module vite, la musique non).
// 2. On cherche le décalage (et, au besoin, le rapport de vitesse 25 ↔ 23,976 images/s) pour lequel les sous-titres
//    tombent le mieux sur les moments où ça parle.
import { spawn } from 'node:child_process';
import os from 'node:os';

export const FRAME = 0.02;          // secondes par tranche
const RATE = 8000, N = RATE * FRAME; // 160 échantillons par tranche
const MAX_SEC = 45 * 60;            // on analyse au plus les 45 premières minutes

function decode(url, audio, pan, maxSec, timeout, low) {
  return new Promise((resolve, reject) => {
    const af = `${pan ? 'pan=mono|c0=FC,' : ''}highpass=f=250,lowpass=f=3400,aresample=${RATE}:async=1:first_pts=0`;
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-vn', '-sn', '-dn', '-i', url, '-map', `0:a:${audio}`, '-t', String(maxSec), '-af', af, '-ac', '1', '-f', 's16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (low) { try { os.setPriority(p.pid, 15); } catch {} } // analyse lancée toute seule : elle laisse la place à la lecture
    const energy = []; let rest = Buffer.alloc(0), err = '';
    const to = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('délai dépassé')); }, timeout);
    p.stderr.on('data', d => { if (err.length < 2000) err += d; });
    p.stdout.on('data', d => {
      const b = rest.length ? Buffer.concat([rest, d]) : d, bytes = N * 2;
      let o = 0;
      for (; o + bytes <= b.length; o += bytes) {
        let sum = 0;
        for (let i = 0; i < bytes; i += 2) { const x = b.readInt16LE(o + i); sum += x * x; }
        energy.push(10 * Math.log10(1 + sum / N));
      }
      rest = b.subarray(o);
    });
    p.on('error', e => { clearTimeout(to); reject(e); });
    p.on('close', code => { clearTimeout(to); if (code !== 0 && !energy.length) reject(new Error(err.trim().split('\n').pop() || 'ffmpeg a échoué')); else resolve(Float32Array.from(energy)); });
  });
}

// Activité de parole par tranche, entre 0 et 1.
export async function speechTrack(url, { audio = 0, channels = 2, maxSec = MAX_SEC, timeout = 240000, low = false } = {}) {
  let db;
  if (channels >= 5) { try { db = await decode(url, audio, true, maxSec, timeout, low); } catch {} }
  if (!db || db.length < 50) db = await decode(url, audio, false, maxSec, timeout, low);
  const n = db.length; if (n < 3000) throw new Error('son trop court');
  const sorted = Float32Array.from(db).sort(), floor = sorted[Math.floor(n * 0.1)], top = sorted[Math.floor(n * 0.97)];
  const span = Math.max(6, top - floor), gate = floor + span * 0.3;
  // rythme syllabique : variation moyenne du niveau sur une demi-seconde
  const diff = new Float32Array(n);
  for (let i = 1; i < n; i++) diff[i] = Math.min(12, Math.abs(Math.max(db[i], floor) - Math.max(db[i - 1], floor)));
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + diff[i];
  const W = 12, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - W), b = Math.min(n, i + W + 1), mod = (pre[b] - pre[a]) / (b - a);   // dB par tranche
    const loud = Math.max(0, Math.min(1, (db[i] - gate) / (span * 0.4)));
    out[i] = loud * Math.max(0, Math.min(1, (mod - 1) / 3));
  }
  return out;
}

export function parseCues(vtt) {
  const out = [], re = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
  const ts = (h, m, s, ms) => (+h || 0) * 3600 + +m * 60 + +s + +(ms + '00').slice(0, 3) / 1000;
  for (const block of vtt.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n'), i = lines.findIndex(l => re.test(l)); if (i < 0) continue;
    const m = re.exec(lines[i]), text = lines.slice(i + 1).join(' ').replace(/<[^>]+>|\{\\[^}]*\}/g, '').trim();
    // les cartons de musique ou de bruitage ne sont pas des dialogues
    if (!text || /^[\s♪♫#*-]*$/.test(text) || /^[[(][^\])]*[\])]$/.test(text) || /[♪♫]/.test(text)) continue;
    const s = ts(m[1], m[2], m[3], m[4]), e = ts(m[5], m[6], m[7], m[8]);
    if (e > s && e - s < 20) out.push([s, e]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const RATIOS = [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25];
// Cherche t' = t × rapport + décalage. `z` dit de combien le meilleur calage sort du lot (en écarts-types).
export function align(cues, speech, { range = 120 } = {}) {
  const n = speech.length, dur = n * FRAME;
  let mean = 0; for (let i = 0; i < n; i++) mean += speech[i]; mean /= n;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + speech[i] - mean;
  const at = x => pre[x < 0 ? 0 : x > n ? n : x];
  const R = Math.round(range / FRAME);
  let best = null;
  for (const ratio of RATIOS) {
    const S = [], E = [];
    for (const [s, e] of cues) { if (s * ratio > dur + range) break; S.push(Math.round((s * ratio) / FRAME)); E.push(Math.round((e * ratio) / FRAME)); }
    if (S.length < 8) continue;
    const scores = new Float64Array(2 * R + 1); let sum = 0, sq = 0, top = -Infinity, topK = 0;
    for (let k = -R; k <= R; k++) {
      let sc = 0;
      for (let c = 0; c < S.length; c++) sc += at(E[c] + k) - at(S[c] + k);
      scores[k + R] = sc; sum += sc; sq += sc * sc;
      if (sc > top) { top = sc; topK = k; }
    }
    const m = sum / scores.length, sd = Math.sqrt(Math.max(1e-9, sq / scores.length - m * m)), z = (top - m) / sd;
    // second meilleur calage, loin du premier : s'il est presque aussi bon, le résultat n'est pas sûr
    let second = -Infinity;
    for (let k = -R; k <= R; k++) if (Math.abs(k - topK) > 2 / FRAME && scores[k + R] > second) second = scores[k + R];
    const r = { ratio, shift: topK * FRAME, score: top, z, margin: (top - m) / Math.max(1e-9, second - m), used: S.length };
    // un rapport de vitesse autre que 1 doit faire nettement mieux pour être retenu
    if (!best || r.score > best.score * (ratio === 1 || best.ratio !== 1 ? 1 : 1.12)) best = r;
  }
  return best;
}

// Essai en ligne de commande : node subsync.js <film> <sous-titres.vtt> [piste] [canaux]
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()) && process.argv[2]) {
  const fs = await import('node:fs');
  const t0 = Date.now(), sp = await speechTrack(process.argv[2], { audio: +process.argv[4] || 0, channels: +process.argv[5] || 2 });
  const cues = parseCues(fs.readFileSync(process.argv[3], 'utf8'));
  const t1 = Date.now(), r = align(cues, sp);
  console.log(`${(sp.length * FRAME / 60).toFixed(1)} min de son en ${((t1 - t0) / 1000).toFixed(1)} s, calage en ${((Date.now() - t1) / 1000).toFixed(2)} s, ${cues.length} sous-titres →`, r && { ...r, shift: +r.shift.toFixed(2), ratio: +r.ratio.toFixed(5), z: +r.z.toFixed(1), margin: +r.margin.toFixed(2), score: Math.round(r.score) });
}

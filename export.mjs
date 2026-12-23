// export.mjs — write data.json beside index.html; leaves the file untouched when nothing changed
// (so the publisher commits only on real activity, not on every timestamp tick).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './collector.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'data.json');

const strip = d => { const c = { ...d }; delete c.generated_at; return JSON.stringify(c); };

let prev = null;
try { prev = JSON.parse(fs.readFileSync(out, 'utf8')); } catch {}

const data = collect();
const text = JSON.stringify(data);
const changed = !prev || strip(prev) !== strip(data);

if (changed) {
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, text + '\n');
  fs.renameSync(tmp, out);
}

console.log(JSON.stringify({
  changed,
  live: data.live.count,
  jobs: data.live.jobs.length,
  sessions: data.sessions.length,
  bytes: text.length,
}));

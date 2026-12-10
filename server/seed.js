// Data DUMMY untuk mencoba dashboard. Jangan dipakai sebagai dataset asli: jalankan "Hapus semua data" sebelum mengambil data sungguhan.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import db, { DATA_DIR } from './db.js';
import { buildCsv } from './util.js';
import { PROSEDUR, SAMPEL } from './rancangan.js';

const BASE = { mq3: 450, mq2: 600, mq4: 700, mq9: 550 };
const PUNCAK = {
  O: { mq3: 1300, mq2: 1000, mq4: 850, mq9: 750 },
  A: { mq3: 3000, mq2: 1600, mq4: 1000, mq9: 1000 },
  I: { mq3: 2100, mq2: 1400, mq4: 1100, mq9: 900 },
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const N = PROSEDUR.baca / PROSEDUR.interval;

db.exec("DELETE FROM pembacaan; DELETE FROM sqlite_sequence WHERE name = 'pembacaan';");
const ins = db.prepare('INSERT INTO pembacaan (ts, device, run, sample_id, jenis, kondisi, lama, ulangan, status, data) VALUES (?,?,?,?,?,?,?,?,1,?)');
let t = new Date('2026-12-07T09:00:00+07:00').getTime();
db.exec('BEGIN');
for (const s of SAMPEL) {
  const p = PUNCAK[s.awal[0]], skala = (1 + (Math.random() - 0.5) * 0.16) * (s.awal[1] === '1' ? 0.55 : 1);
  t += PROSEDUR.tunggu * 1000;
  for (let i = 0; i < N; i++) {
    const d = {};
    for (const k of Object.keys(BASE)) {
      const v = p ? BASE[k] + (p[k] - BASE[k]) * skala * (1 - Math.exp(-i / 6)) : BASE[k];
      d[k] = Math.max(0, Math.min(4095, Math.round(v + gauss() * BASE[k] * 0.03)));
    }
    ins.run(new Date(t).toISOString(), 'dummy', 'D' + s.id, s.id, s.jenis, s.kondisi, s.lama, s.ulangan, JSON.stringify(d));
    t += PROSEDUR.interval * 1000;
  }
  t += PROSEDUR.bersih * 1000;
}
db.exec('COMMIT');
const rows = db.prepare('SELECT * FROM pembacaan ORDER BY id').all();
writeFileSync(join(DATA_DIR, 'dummy_parfum.csv'), buildCsv(rows));
console.log(`${rows.length} baris dummy -> data/dummy_parfum.csv`);

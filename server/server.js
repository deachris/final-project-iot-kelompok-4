import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import db from './db.js';
import { flatten, sensorKeys, buildCsv, urut } from './util.js';
import { PROSEDUR, SAMPEL, GRUP, UJI } from './rancangan.js';

const app = express();
const PORT = process.env.PORT || 3000;
const META = new Set(['device', 'warmup']);
const LIVE = [];               // buffer bacaan langsung (hanya untuk grafik, tidak masuk database)
let alat = { terakhir: 0, device: null, warmup: false };
let run = null;                // pengambilan yang sedang berjalan { id, sample, t0, saved }

const insert = db.prepare(
  'INSERT INTO pembacaan (ts, device, run, sample_id, jenis, kondisi, lama, ulangan, status, data) VALUES (?,?,?,?,?,?,?,?,0,?)');

function fase() {
  if (!run) return null;
  const e = (Date.now() - run.t0) / 1000, { tunggu, baca, bersih } = PROSEDUR;
  if (e < tunggu) return { nama: 'TUNGGU', sisa: tunggu - e, total: tunggu };
  if (e < tunggu + baca) return { nama: 'BACA', sisa: tunggu + baca - e, total: baca };
  if (e < tunggu + baca + bersih) return { nama: 'BERSIH', sisa: tunggu + baca + bersih - e, total: bersih };
  return { nama: 'SELESAI', sisa: 0, total: 0 };
}
const draftN = () => (run ? db.prepare('SELECT COUNT(*) n FROM pembacaan WHERE run = ? AND status = 0').get(run.id).n : 0);

app.use(express.json());
app.use(express.static(join(dirname(fileURLToPath(import.meta.url)), 'public')));

// Dipanggil ESP32 tiap interval. Respons memberi tahu alat fase yang sedang berjalan.
app.post('/api/data', (req, res) => {
  const data = {};
  for (const [k, v] of Object.entries(req.body || {})) {
    if (META.has(k)) continue;
    const n = Number(v);
    if (/^[a-z][a-z0-9_]*$/i.test(k) && Number.isFinite(n)) data[k.toLowerCase()] = n;
  }
  if (!Object.keys(data).length) return res.status(400).json({ error: 'tidak ada nilai sensor' });
  const ts = new Date().toISOString(), f = fase();
  alat = { terakhir: Date.now(), device: req.body.device || 'esp32-1', warmup: !!Number(req.body.warmup) };
  LIVE.push({ ts, fase: f?.nama ?? null, ...data });
  if (LIVE.length > 300) LIVE.shift();
  if (run && f?.nama === 'BACA' && !alat.warmup) {
    const s = run.sample;
    insert.run(ts, alat.device, run.id, s.id, s.jenis, s.kondisi, s.lama, s.ulangan, JSON.stringify(data));
  }
  res.json({ ok: true, fase: f?.nama ?? 'IDLE', sisa: Math.ceil(f?.sisa ?? 0) });
});

app.get('/api/live', (req, res) => {
  const rows = LIVE.slice(-(Math.min(Number(req.query.limit) || 150, 300)));
  res.json({ sensors: [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => /^mq/.test(k))))].sort(urut), rows });
});

app.get('/api/state', (req, res) => {
  if (run?.saved && fase().nama === 'SELESAI') run = null;
  const saved = db.prepare("SELECT sample_id, data FROM pembacaan WHERE status = 1 AND sample_id != 'UJI'").all();
  const per = {};
  for (const r of saved) {
    const s = SAMPEL.find((x) => x.id === r.sample_id);
    if (!s) continue;
    const g = (per[s.awal] ??= { n: 0, ids: new Set(), sum: {} });
    g.n++; g.ids.add(r.sample_id);
    for (const [k, v] of Object.entries(JSON.parse(r.data))) g.sum[k] = (g.sum[k] || 0) + v;
  }
  const avg = (g) => Object.fromEntries(Object.entries(g.sum).map(([k, v]) => [k, Math.round(v / g.n)]));
  const grup = GRUP.map((g) => {
    const p = per[g.awal], ids = SAMPEL.filter((s) => s.awal === g.awal).map((s) => s.id);
    return { ...g, rentang: `${ids[0]}–${ids[ids.length - 1]}`, n: p?.n ?? 0, ulanganSelesai: p?.ids.size ?? 0, avg: p ? avg(p) : {} };
  });
  const jenis = [...new Set(GRUP.map((g) => g.jenis))].map((j) => {
    const ps = GRUP.filter((g) => g.jenis === j).map((g) => per[g.awal]).filter(Boolean);
    const m = { n: 0, sum: {} };
    ps.forEach((p) => { m.n += p.n; for (const [k, v] of Object.entries(p.sum)) m.sum[k] = (m.sum[k] || 0) + v; });
    return { jenis: j, n: m.n, avg: m.n ? avg(m) : {} };
  });
  const f = fase();
  res.json({
    prosedur: PROSEDUR, sampel: SAMPEL, uji: UJI,
    selesai: [...new Set(saved.map((r) => r.sample_id))],
    total: saved.length, grup, jenis,
    alat: { online: Date.now() - alat.terakhir < 8000, device: alat.device, warmup: alat.warmup },
    run: run && { id: run.id, sample: run.sample, fase: f, draft: draftN(), saved: !!run.saved },
  });
});

app.get('/api/data', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 3000);
  const where = ["sample_id != ''"], args = [];
  if (req.query.sample) { where.push('sample_id = ?'); args.push(req.query.sample); }
  const rows = db.prepare(`SELECT * FROM pembacaan WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args, limit);
  res.json({ sensors: sensorKeys(rows), rows: rows.map(flatten) });
});

// Mulai satu ulangan: TUNGGU -> BACA (data direkam sebagai draft) -> BERSIH
app.post('/api/mulai', (req, res) => {
  const sample = req.body?.id === 'UJI' ? UJI : SAMPEL.find((s) => s.id === req.body?.id);
  if (!sample) return res.status(400).json({ error: 'ID Sampel tidak dikenal' });
  if (Date.now() - alat.terakhir > 8000) return res.status(409).json({ error: 'Alat belum mengirim data. Cek WiFi dan SERVER_URL.' });
  if (alat.warmup) return res.status(409).json({ error: 'Sensor masih pemanasan, tunggu selesai.' });
  if (run) {
    const f = fase();
    if (draftN() > 0 && !run.saved) return res.status(409).json({ error: 'Data sesi sebelumnya belum disimpan. Tekan Simpan atau Buang dulu.' });
    if (f.nama !== 'SELESAI' && run.saved) return res.status(409).json({ error: 'Pembersihan sensor belum selesai (minimal 60 detik).' });
    if (f.nama !== 'SELESAI' && !run.saved) return res.status(409).json({ error: 'Pengambilan masih berjalan. Tekan Buang untuk membatalkan.' });
  }
  run = { id: 'R' + Date.now(), sample, t0: Date.now(), saved: false };
  res.json({ ok: true });
});

app.post('/api/simpan', (req, res) => {
  const f = fase(), n = draftN();
  if (!run || run.saved) return res.status(409).json({ error: 'Tidak ada data untuk disimpan.' });
  if (f.nama === 'TUNGGU' || f.nama === 'BACA') return res.status(409).json({ error: 'Tunggu fase pembacaan selesai dulu.' });
  if (!n) return res.status(409).json({ error: 'Belum ada data terbaca.' });
  db.exec('BEGIN');
  db.prepare('DELETE FROM pembacaan WHERE sample_id = ? AND status = 1').run(run.sample.id); // timpa ulangan lama
  db.prepare('UPDATE pembacaan SET status = 1 WHERE run = ?').run(run.id);
  db.exec('COMMIT');
  run.saved = true;
  res.json({ ok: true, n });
});

app.post('/api/buang', (req, res) => {
  if (run) db.prepare('DELETE FROM pembacaan WHERE run = ? AND status = 0').run(run.id);
  run = null;
  res.json({ ok: true });
});

app.get('/api/export.csv', (req, res) => {
  const { sample, sep, semua } = req.query;
  const where = ['status = 1'], args = [];
  if (!semua) where.push("sample_id != 'UJI'");
  if (sample) { where.push('sample_id = ?'); args.push(sample); }
  const rows = db.prepare(`SELECT * FROM pembacaan WHERE ${where.join(' AND ')} ORDER BY id`).all(...args);
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="dataset_parfum_${stamp}.csv"` });
  res.send('\ufeff' + buildCsv(rows, sep === ';' ? ';' : ','));
});

app.delete('/api/data', (req, res) => {
  run = null;
  db.exec("DELETE FROM pembacaan; DELETE FROM sqlite_sequence WHERE name = 'pembacaan';");
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => console.log(`Dashboard: http://localhost:${PORT}`));

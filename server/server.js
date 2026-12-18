import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import db, { DATA_DIR } from './db.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { flatten, sensorKeys, buildCsv, urut } from './util.js';

// ================= PENGATURAN RANCANGAN (ubah di sini bila perlu) =================
const PROSEDUR = {
  tunggu: 30,   // detik: waktu tunggu setelah sampel didekatkan ke sensor (stabilisasi)
  baca: 60,    // detik: durasi pembacaan (minimal 60)
  bersih: 60,  // detik: pembersihan sensor antar sampel (minimal 60)
  ulangan: 5,   // jumlah ulangan tiap kondisi (minimal 5)
  interval: 2,  // detik antar data dari alat
  targetData: 200, // minimal total data
};
const ORI = 'Original Non-Alcohol', ALK = 'Alcohol-Based Perfume', INS = 'Inspired Perfume';
// Huruf awal kode -> jenis sampel (dipakai otomatis saat kode diketik)
const JENIS_KODE = { K: 'Kontrol (udara ruang)', O: ORI, A: ALK, I: INS, OA: 'Original + Alcohol' };
const GRUP = [
  ['K0', 'Kontrol (udara ruang)', 'Kontrol', 'Sesuai definisi kontrol'],
  ['O0', ORI, 'Menit ke-0', '0 menit'], ['O1', ORI, 'Menit ke-15', '15 menit'],
  ['A0', ALK, 'Menit ke-0', '0 menit'], ['A1', ALK, 'Menit ke-15', '15 menit'],
  ['I0', INS, 'Menit ke-0', '0 menit'], ['I1', INS, 'Menit ke-15', '15 menit'],
  ['OA0', 'Original + Alcohol', 'Menit ke-0', '0 menit'],   // parfum asli + etanol
].map(([awal, jenis, kondisi, lama]) => ({ awal, jenis, kondisi, lama }));
// ID: K01..K05, O001..O005, O101..O105, dst (pola sama dengan lembar rancangan)
const kode = (g, n) => (g.awal === 'K0' ? 'K0' : g.awal + '0') + n;
const SAMPEL = GRUP.flatMap((g) =>
  Array.from({ length: PROSEDUR.ulangan }, (_, i) => ({ id: kode(g, i + 1), awal: g.awal, jenis: g.jenis, kondisi: g.kondisi, lama: g.lama, ulangan: i + 1 })));
const UJI = { id: 'UJI', awal: 'UJI', jenis: 'Uji Coba (bukan dataset)', kondisi: 'Uji gas korek', lama: '-', ulangan: 1 };
// ====================================================================================

const app = express();
const PORT = process.env.PORT || 3000;
const META = new Set(['device', 'warmup']);
const LIVE = [];               // buffer bacaan langsung (hanya untuk grafik, tidak masuk database)
let alat = { terakhir: 0, device: null, warmup: false };
const BFILE = join(DATA_DIR, 'baseline.json');
let baseline = {};            // nilai ADC udara bersih per sensor, dipakai untuk hitung selisih real-time
try { baseline = JSON.parse(readFileSync(BFILE, 'utf8')); } catch {}
const PFILE = join(DATA_DIR, 'prosedur.json');   // durasi fase yang diatur dari dashboard (tetap tersimpan setelah restart)
try { const d = JSON.parse(readFileSync(PFILE, 'utf8')); for (const k of ['tunggu', 'baca', 'bersih']) if (d[k] >= 1) PROSEDUR[k] = d[k]; } catch {}
let run = null;                // pengambilan yang sedang berjalan { id, sample, t0, saved }

const insert = db.prepare(
  'INSERT INTO pembacaan (ts, device, run, sample_id, jenis, kondisi, lama, ulangan, status, data) VALUES (?,?,?,?,?,?,?,?,0,?)');

const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
const keyOf = (r) => [r.jenis, r.kondisi, r.lama].join('|').toLowerCase();
// Kode sampel diketik sendiri (mis. O001). Jenis diambil dari huruf awal kode (K, O, A, I, OA) kecuali diisi manual.
function rencana(b) {
  const id = norm(b.kode).toUpperCase().replace(/\s/g, '');
  const kondisi = norm(b.keterangan) || '-', lama = norm(b.lama) || '-';
  if (id === 'UJI') return { id, jenis: 'Uji Coba (bukan dataset)', kondisi, lama, ulangan: 1 };
  const jenis = norm(b.jenis) || JENIS_KODE[(id.match(/^[A-Z]+/) || [''])[0]];
  if (!jenis) return { error: 'Kode baru: isi kolom Jenis sampel.' };
  const d = id.match(/([1-9])$/);
  const ulangan = d ? Number(d[1]) : db.prepare("SELECT COUNT(DISTINCT run) n FROM pembacaan WHERE status = 1 AND sample_id = ?").get(id).n + 1;
  return { id, jenis, kondisi, lama, ulangan };
}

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
  res.json({ baseline, sensors: [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => /^mq/.test(k))))].sort(urut), rows });
});

// Baseline = rata-rata 10 bacaan terakhir (± 20 detik) saat sensor di udara bersih
app.post('/api/baseline', (req, res) => {
  const rows = LIVE.slice(-10);
  if (rows.length < 5 || Date.now() - alat.terakhir > 8000) return res.status(409).json({ error: 'Alat harus online dan sudah mengirim minimal 5 data.' });
  const b = {};
  for (const k of Object.keys(rows.at(-1)).filter((k) => /^mq/.test(k))) b[k] = Math.round(rows.reduce((a, r) => a + (r[k] || 0), 0) / rows.length);
  baseline = b; writeFileSync(BFILE, JSON.stringify(b));
  res.json({ ok: true, baseline });
});
app.delete('/api/baseline', (req, res) => { baseline = {}; writeFileSync(BFILE, '{}'); res.json({ ok: true }); });

// Atur durasi fase dari dashboard (hanya saat tidak ada pengambilan yang berjalan)
app.post('/api/prosedur', (req, res) => {
  if (run && !(run.saved && fase().nama === 'SELESAI')) return res.status(409).json({ error: 'Durasi tidak bisa diubah saat pengambilan berjalan. Tekan Buang atau tunggu selesai.' });
  const n = {};
  for (const k of ['tunggu', 'baca', 'bersih']) {
    const v = Math.round(Number(req.body?.[k]));
    if (!Number.isFinite(v) || v < 1 || v > 3600) return res.status(400).json({ error: `Durasi ${k} harus 1–3600 detik.` });
    n[k] = v;
  }
  Object.assign(PROSEDUR, n); writeFileSync(PFILE, JSON.stringify(n));
  res.json({ ok: true, prosedur: PROSEDUR });
});

app.get('/api/state', (req, res) => {
  if (run?.saved && fase().nama === 'SELESAI') run = null;
  const rows = db.prepare("SELECT sample_id, jenis, kondisi, lama, run, data FROM pembacaan WHERE status = 1 AND sample_id != 'UJI' ORDER BY id").all();
  const per = new Map();
  for (const r of rows) {
    const g = per.get(keyOf(r)) ?? { jenis: r.jenis, kondisi: r.kondisi, lama: r.lama, n: 0, runs: new Set(), ids: [], sum: {} };
    g.n++; g.runs.add(r.run); if (!g.ids.includes(r.sample_id)) g.ids.push(r.sample_id);
    for (const [k, v] of Object.entries(JSON.parse(r.data))) g.sum[k] = (g.sum[k] || 0) + v;
    per.set(keyOf(r), g);
  }
  const avg = (g) => Object.fromEntries(Object.entries(g.sum).map(([k, v]) => [k, Math.round(v / g.n)]));
  const rg = new Map(GRUP.map((g) => {
    const ids = SAMPEL.filter((x) => x.awal === g.awal).map((x) => x.id);
    return [keyOf(g), { jenis: g.jenis, kondisi: g.kondisi, lama: g.lama, rentang: `${ids[0]}–${ids[ids.length - 1]}`, n: 0, ulanganSelesai: 0, avg: {} }];
  }));
  for (const [k, g] of per) rg.set(k, { jenis: g.jenis, kondisi: g.kondisi, lama: g.lama, rentang: g.ids.length > 1 ? `${g.ids[0]}–${g.ids[g.ids.length - 1]}` : g.ids[0], n: g.n, ulanganSelesai: g.runs.size, avg: avg(g) });
  const grup = [...rg.values()];
  const jm = new Map();
  for (const g of per.values()) {
    const j = jm.get(g.jenis.toLowerCase()) ?? { jenis: g.jenis, n: 0, sum: {} };
    j.n += g.n; for (const [k, v] of Object.entries(g.sum)) j.sum[k] = (j.sum[k] || 0) + v;
    jm.set(g.jenis.toLowerCase(), j);
  }
  const jenis = [...jm.values()].map((j) => ({ jenis: j.jenis, n: j.n, avg: avg(j) }));
  const ids = db.prepare('SELECT DISTINCT sample_id FROM pembacaan WHERE status = 1 ORDER BY sample_id').all().map((r) => r.sample_id);
  const f = fase();
  res.json({
    prosedur: PROSEDUR, kodeJenis: JENIS_KODE, ids, total: rows.length, grup, jenis,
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
  if (!norm(req.body?.kode)) return res.status(400).json({ error: 'Isi kode sampel dulu.' });
  const sample = rencana(req.body);
  if (sample.error) return res.status(400).json({ error: sample.error });
  if (Date.now() - alat.terakhir > 8000) return res.status(409).json({ error: 'Alat belum mengirim data. Cek WiFi dan SERVER_URL.' });
  if (alat.warmup) return res.status(409).json({ error: 'Sensor masih pemanasan, tunggu selesai.' });
  if (run) {
    const f = fase();
    if (draftN() > 0 && !run.saved) return res.status(409).json({ error: 'Data sesi sebelumnya belum disimpan. Tekan Simpan atau Buang dulu.' });
    if (f.nama !== 'SELESAI' && run.saved) return res.status(409).json({ error: `Pembersihan sensor belum selesai (${PROSEDUR.bersih} detik).` });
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
  db.prepare('DELETE FROM pembacaan WHERE sample_id = ? AND status = 1').run(run.sample.id); // ulang kode yang sama = menimpa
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

app.delete('/api/data/:sample', (req, res) => {
  const r = db.prepare('DELETE FROM pembacaan WHERE sample_id = ?').run(req.params.sample.toUpperCase());
  res.json({ ok: true, dihapus: Number(r.changes) });
});

app.delete('/api/data', (req, res) => {
  run = null;
  db.exec("DELETE FROM pembacaan; DELETE FROM sqlite_sequence WHERE name = 'pembacaan';");
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => console.log(`Dashboard: http://localhost:${PORT}`));

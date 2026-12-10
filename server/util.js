const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const URUT = ['mq3', 'mq2', 'mq4', 'mq9']; // urutan kolom sama dengan lembar catatan
export const urut = (a, b) => (URUT.indexOf(a) + 1 || 99) - (URUT.indexOf(b) + 1 || 99) || natural(a, b);
export const nama = (k) => k.replace(/^mq(\d+)/i, 'MQ-$1').toUpperCase();

const wibFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'medium' });
export const wib = (ts) => { const [tanggal, waktu] = wibFmt.format(new Date(ts)).split(' '); return { tanggal, waktu }; };

export const flatten = (r) => ({
  id: r.id, ts: r.ts, ...wib(r.ts), device: r.device, sample_id: r.sample_id, jenis: r.jenis,
  kondisi: r.kondisi, lama: r.lama, ulangan: r.ulangan, status: r.status, ...JSON.parse(r.data),
});

export const sensorKeys = (rows) =>
  [...new Set(rows.flatMap((r) => Object.keys(JSON.parse(r.data))))].sort(urut);

const esc = (v) => {
  const s = v == null ? '' : String(v);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Kolom CSV = kolom "Tabel Catatan" pada lembar akuisisi data
export function buildCsv(rows, sep = ',') {
  const keys = sensorKeys(rows);
  const head = ['No', 'ID Sampel', 'Jenis Parfum', 'Kondisi Pengamatan', 'Lama Penyimpanan', 'Ulangan Ke-', 'Tanggal', 'Waktu', ...keys.map(nama)];
  const lines = rows.map((r, i) => {
    const d = JSON.parse(r.data), w = wib(r.ts);
    return [i + 1, r.sample_id, r.jenis, r.kondisi, r.lama, r.ulangan, w.tanggal, w.waktu, ...keys.map((k) => d[k])].map(esc).join(sep);
  });
  return [head.join(sep), ...lines].join('\n') + '\n';
}

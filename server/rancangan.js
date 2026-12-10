// Rancangan pengambilan data. Ubah di sini jika rancangan tim berbeda; dashboard ikut berubah otomatis.
export const PROSEDUR = {
  tunggu: 30,   // detik: waktu tunggu setelah sampel didekatkan ke sensor (stabilisasi)
  baca: 60,    // detik: durasi pembacaan (minimal 60)
  bersih: 60,  // detik: pembersihan sensor antar sampel (minimal 60)
  ulangan: 5,   // jumlah ulangan tiap kondisi (minimal 5)
  interval: 2,  // detik antar data dari alat
  targetData: 200, // minimal total data
};
const ORI = 'Original Non-Alcohol', ALK = 'Alcohol-Based Perfume', INS = 'Inspired Perfume';
export const GRUP = [
  ['K0', 'Kontrol (udara ruang)', 'Kontrol', 'Sesuai definisi kontrol'],
  ['O0', ORI, 'Menit ke-0', '0 menit'], ['O1', ORI, 'Menit ke-15', '15 menit'],
  ['A0', ALK, 'Menit ke-0', '0 menit'], ['A1', ALK, 'Menit ke-15', '15 menit'],
  ['I0', INS, 'Menit ke-0', '0 menit'], ['I1', INS, 'Menit ke-15', '15 menit'],
].map(([awal, jenis, kondisi, lama]) => ({ awal, jenis, kondisi, lama }));
// ID: K01..K05, O001..O005, O101..O105, dst (pola sama dengan lembar rancangan)
const kode = (g, n) => (g.awal === 'K0' ? 'K0' : g.awal + '0') + n;
export const SAMPEL = GRUP.flatMap((g) =>
  Array.from({ length: PROSEDUR.ulangan }, (_, i) => ({ id: kode(g, i + 1), awal: g.awal, jenis: g.jenis, kondisi: g.kondisi, lama: g.lama, ulangan: i + 1 })));
export const UJI = { id: 'UJI', awal: 'UJI', jenis: 'Uji Coba (bukan dataset)', kondisi: 'Uji gas korek', lama: '-', ulangan: 1 };

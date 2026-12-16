# Deteksi Parfum: Original Non-Alcohol vs Alcohol-Based vs Inspired (MQ-2, MQ-3, MQ-4, MQ-9)

Disusun oleh Kelompok 4:
| Nama | NRP |
|---|---|
| Nafis Faqih Allmuzaky Maolidi	| 5027241095 |
| Afriza Tristan Calendra Rajasa | 5027241104 |
| Dea Chrisna Butarbutar | 5027251035 |
| Muhammad Attalah Mas’udi | 5027251071 |
| Najla Tufailah | 5027251078 |
| Nur Rizki Syahbana | 5027251095 |
| Dian Hanna Simanjuntak | 5027251116 |

## Deploy 
Link dashboard: https://lab4parfume.up.railway.app

## Menjalankan server dan dashboard
    cd server
    npm install
    npm run seed   # OPSIONAL, data DUMMY untuk mencoba tampilan. Hapus (tombol "Hapus semua data") sebelum ambil data asli.
    npm start      # buka http://localhost:3000

## Firmware ESP32
Buka `firmware/parfum_sensor/parfum_sensor.ino`, isi `WIFI_SSID`, `WIFI_PASS`, `SERVER_URL` (IP laptop, satu WiFi), upload, Serial Monitor 115200.

## Prosedur pengambilan data (di dashboard)
1. Tunggu chip status hijau (alat mengirim data, pemanasan 60 detik selesai).
2. Pilih ID Sampel, tekan **Mulai**.
3. Fase otomatis: **Tunggu** (30 dtk) -> **Baca** (60 dtk, data direkam sebagai draft) -> **Bersih** (60 dtk).
4. Setelah Baca selesai tekan **Simpan** (atau **Buang** untuk mengulang). Ulangan berikutnya baru bisa dimulai setelah pembersihan selesai.
5. Ulangi sampai tiap kondisi 5 ulangan. Ekspor CSV dari tombol kanan atas atau tab Dataset.

Rancangan (ID sampel, kondisi, durasi, jumlah ulangan) diatur di `server/rancangan.js`.

## API
- `POST /api/data` `{"device":"esp32-1","warmup":0,"mq3":..,"mq2":..,"mq4":..,"mq9":..}`
- `GET /api/export.csv` (opsional `?sample=ID`, `?sep=;`, `?semua=1` untuk menyertakan data uji)


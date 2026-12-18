// Deteksi parfum: Original Non-Alcohol vs Alcohol-Based vs Inspired
// Sensor: MQ-2, MQ-3, MQ-4, MQ-9 -> ESP32-C3 -> HTTP POST ke server dashboard
// PENTING: output MQ bisa sampai 5 V, sedangkan ADC ESP32 maksimal 3,3 V. Pakai pembagi tegangan (mis. 10k + 20k).
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>

const char* WIFI_SSID = "XD";
const char* WIFI_PASS = "apayapassnya";
const char* SERVER_URL = "https://lab4parfume.up.railway.app/api/data";  // server dashboard di Railway (HTTPS)
const char* DEVICE_ID = "esp32-1";

const uint8_t PIN_POMPA = 10;        // pin kendali relay pompa
const bool POMPA_AKTIF_HIGH = true;  // ganti false jika relay aktif LOW

struct Sensor { const char* nama; uint8_t pin; };
Sensor sensors[] = {   // sesuaikan pin dengan rangkaian. Tambah sensor baru = tambah satu baris.
  {"mq3", 1},
  {"mq2", 0},
  {"mq4", 3},
  {"mq9", 4},
};
const int JUMLAH = sizeof(sensors) / sizeof(sensors[0]);

const uint32_t WARMUP_MS = 300000;   // pemanasan sensor 5 menit setelah menyala (data tetap dikirim, tapi ditandai warmup)
const uint32_t INTERVAL_MS = 2000;   // harus sama dengan PROSEDUR.interval di server/rancangan.js
const int SAMPEL = 10;               // rata-rata 10 pembacaan ADC per kiriman agar stabil

void setPompa(bool on) {
  digitalWrite(PIN_POMPA, on == POMPA_AKTIF_HIGH ? HIGH : LOW);
}

int bacaRata(uint8_t pin) {
  long total = 0;
  for (int i = 0; i < SAMPEL; i++) { total += analogRead(pin); delay(5); }
  return total / SAMPEL;
}

void sambungWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Menyambung WiFi");
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print("."); }
  Serial.printf("\nWiFi terhubung, IP %s\n", WiFi.localIP().toString().c_str());
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  for (int i = 0; i < JUMLAH; i++) {
    pinMode(sensors[i].pin, INPUT);
    analogSetPinAttenuation(sensors[i].pin, ADC_11db);
  }

  pinMode(PIN_POMPA, OUTPUT);
  setPompa(false);
  // Tes pompa 3 detik saat alat menyala (hapus tanda // di dua baris berikut untuk mengetes):
  // setPompa(true); delay(3000); setPompa(false);

  sambungWifi();
}

void loop() {
  static uint32_t terakhir = 0;
  if (millis() - terakhir < INTERVAL_MS) return;
  terakhir = millis();

  if (WiFi.status() != WL_CONNECTED) sambungWifi();

  bool warmup = millis() < WARMUP_MS;
  String json = "{\"device\":\"" + String(DEVICE_ID) + "\",\"warmup\":" + (warmup ? "1" : "0");
  for (int i = 0; i < JUMLAH; i++) {
    json += ",\"" + String(sensors[i].nama) + "\":" + String(bacaRata(sensors[i].pin));
  }
  json += "}";

  WiFiClientSecure client;
  client.setInsecure();   // tanpa cek sertifikat, cukup untuk keperluan proyek
  HTTPClient http;
  http.setTimeout(8000);  // HTTPS butuh waktu lebih lama dari HTTP biasa
  http.begin(client, SERVER_URL);
  http.addHeader("Content-Type", "application/json");
  int kode = http.POST(json);
  String balasan = kode > 0 ? http.getString() : "";   // berisi fase: TUNGGU / BACA / BERSIH / IDLE
  http.end();

  int a = balasan.indexOf("\"fase\":\"");
  String fase = a >= 0 ? balasan.substring(a + 8, balasan.indexOf('"', a + 8)) : "-";

  // Pompa menyala saat pemanasan dan selama fase TUNGGU, BACA, BERSIH; mati saat IDLE
  setPompa(warmup || fase == "TUNGGU" || fase == "BACA" || fase == "BERSIH");

  Serial.printf("%s -> HTTP %d | fase: %s%s\n", json.c_str(), kode, fase.c_str(), warmup ? " (pemanasan)" : "");
}
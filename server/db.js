import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data');
mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(join(DATA_DIR, 'parfum.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS pembacaan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,          -- waktu server saat data diterima (ISO UTC)
    device TEXT,
    run TEXT,                  -- id satu kali pengambilan (satu ulangan)
    sample_id TEXT,            -- ID Sampel, mis. O001
    jenis TEXT, kondisi TEXT, lama TEXT,
    ulangan INTEGER,
    status INTEGER DEFAULT 0,  -- 0 = draft (belum disimpan), 1 = tersimpan
    data TEXT NOT NULL         -- JSON nilai sensor
  );
  CREATE INDEX IF NOT EXISTS idx_p_sample ON pembacaan(sample_id);
  CREATE INDEX IF NOT EXISTS idx_p_run ON pembacaan(run);
`);
export default db;

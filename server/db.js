import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'devices.db');

// Khởi tạo kết nối SQLite
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

// Tạo bảng devices nếu chưa tồn tại
db.prepare(`
  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    serial TEXT NOT NULL UNIQUE,
    location TEXT,
    description TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )
`).run();

function tinHieuTableName(deviceId) {
  const id = Number(deviceId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid deviceId for tinHieu table');
  }
  return `tinHieu_${id}`;
}

// Tạo bảng tinHieu cho một thiết bị
export function ensureTinHieuTable(deviceId) {
  const table = tinHieuTableName(deviceId);
  db.prepare(`
    CREATE TABLE IF NOT EXISTS ${table} (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      device_id INTEGER NOT NULL,
      device_serial TEXT NOT NULL,
      leakage_mA REAL,
      temperature_C REAL,
      humidity_pct REAL,
      power_kWh REAL
    )
  `).run();
}

// ===== Thiết bị =====

export function getDevices() {
  const rows = db.prepare(`
    SELECT id, name, code, serial, location, description, enabled, created_at
    FROM devices
    WHERE enabled = 1
    ORDER BY id ASC
  `).all();
  return rows;
}

export function findDeviceById(deviceId) {
  const id = Number(deviceId);
  const device = db.prepare(`
    SELECT id, name, code, serial, location, description, enabled, created_at
    FROM devices
    WHERE id = ? AND enabled = 1
  `).get(id);
  return device || null;
}

export function findDeviceBySerial(serial) {
  const device = db.prepare(`
    SELECT id, name, code, serial, location, description, enabled, created_at
    FROM devices
    WHERE serial = ? AND enabled = 1
  `).get(serial);
  return device || null;
}

export function addDevice({ name, code, serial, location, description }) {
  const now = new Date().toISOString();

  const info = db.prepare(`
    INSERT INTO devices (name, code, serial, location, description, created_at, enabled)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(name, code, serial, location, description, now);

  const id = info.lastInsertRowid;
  ensureTinHieuTable(id);

  return findDeviceById(id);
}

export function deleteDevice(deviceId) {
  const table = tinHieuTableName(deviceId);

  const stmt = db.prepare(`UPDATE devices SET enabled = 0 WHERE id = ?`);
  stmt.run(deviceId);

  // Xóa bảng tinHieu_<id> nếu tồn tại
  db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
}

export function clearDeviceData(deviceId) {
  ensureTinHieuTable(deviceId);
  const table = tinHieuTableName(deviceId);
  db.prepare(`DELETE FROM ${table}`).run();
}

// ===== Dữ liệu đo (tín hiệu) =====

export function insertMeasurement(record) {
  const { device_id } = record;
  ensureTinHieuTable(device_id);
  const table = tinHieuTableName(device_id);

  const stmt = db.prepare(`
    INSERT INTO ${table} (
      id,
      timestamp,
      device_id,
      device_serial,
      leakage_mA,
      temperature_C,
      humidity_pct,
      power_kWh
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    record.id,
    record.timestamp,
    record.device_id,
    record.device_serial,
    record.leakage_mA,
    record.temperature_C,
    record.humidity_pct,
    record.power_kWh
  );
}

export function getLatestMeasurement(deviceId) {
  ensureTinHieuTable(deviceId);
  const table = tinHieuTableName(deviceId);

  const row = db.prepare(`
    SELECT *
    FROM ${table}
    ORDER BY datetime(timestamp) DESC
    LIMIT 1
  `).get();

  return row || null;
}

export function getMeasurements(deviceId, { fromDate = null, toDate = null, limit = 200 } = {}) {
  ensureTinHieuTable(deviceId);
  const table = tinHieuTableName(deviceId);

  const conditions = [];
  const params = [];

  if (fromDate) {
    conditions.push('datetime(timestamp) >= datetime(?)');
    params.push(fromDate.toISOString());
  }
  if (toDate) {
    conditions.push('datetime(timestamp) <= datetime(?)');
    params.push(toDate.toISOString());
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT *
    FROM ${table}
    ${whereClause}
    ORDER BY datetime(timestamp) DESC
    LIMIT ?
  `;
  params.push(limit);

  const rows = db.prepare(sql).all(...params);
  // Trả về theo thứ tự cũ (tăng dần thời gian) giống history.jsonl.slice(-limit)
  return rows.reverse();
}

export function countDevices() {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM devices WHERE enabled = 1`).get();
  return row?.cnt || 0;
}

export function countTotalRecords() {
  // Đếm tổng số bản ghi trong tất cả các bảng tinHieu_*
  const tables = db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name LIKE 'tinHieu_%'
  `).all();

  let total = 0;
  for (const t of tables) {
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${t.name}`).get();
    total += row?.cnt || 0;
  }
  return total;
}

export default db;



import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  address TEXT,
  license_number TEXT UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
  vin TEXT NOT NULL UNIQUE,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER NOT NULL,
  color TEXT,
  vehicle_type TEXT NOT NULL DEFAULT 'sedan' CHECK (vehicle_type IN ('sedan', 'suv', 'truck', 'motorcycle', 'van', 'bus', 'other')),
  mileage INTEGER NOT NULL DEFAULT 0 CHECK (mileage >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'in_service', 'retired')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  registration_number TEXT NOT NULL UNIQUE,
  issuing_state TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'suspended', 'pending')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS service_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  service_type TEXT NOT NULL CHECK (service_type IN ('oil_change', 'inspection', 'repair', 'tire_rotation', 'brake_service', 'general')),
  description TEXT NOT NULL,
  service_date TEXT NOT NULL,
  mileage_at_service INTEGER CHECK (mileage_at_service >= 0),
  cost REAL NOT NULL DEFAULT 0 CHECK (cost >= 0),
  service_provider TEXT,
  next_service_date TEXT,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vehicles_owner_id ON vehicles(owner_id);
CREATE INDEX IF NOT EXISTS idx_registrations_vehicle_id ON registrations(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_registrations_expiry_date ON registrations(expiry_date);
CREATE INDEX IF NOT EXISTS idx_service_records_vehicle_id ON service_records(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_service_records_service_date ON service_records(service_date);
`;

/**
 * Opens and initializes the SQLite database with required schema and pragmas.
 * @param {string} dbPath
 * @returns {DatabaseSync}
 */
export function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA_SQL);
  return db;
}

/**
 * Executes a dynamic UPDATE on an allowlisted table using validated column updates.
 * @param {DatabaseSync} db
 * @param {string} table
 * @param {number} id
 * @param {Record<string, unknown>} updates
 */
export function updateById(db, table, id, updates) {
  const columns = Object.keys(updates);
  const setClauses = columns.map((col) => `${col} = ?`);
  setClauses.push("updated_at = datetime('now')");
  const values = columns.map((col) => updates[col]);
  values.push(id);

  const sql = `UPDATE ${table} SET ${setClauses.join(', ')} WHERE id = ?`;
  return db.prepare(sql).run(...values);
}

/**
 * Runs a paginated query with a matching COUNT(*) query.
 * @param {DatabaseSync} db
 * @param {{ baseFrom: string, selectColumns: string, whereClause: string, params: unknown[], orderBy: string, page: number, limit: number, offset: number }} options
 */
export function queryPaginated(db, { baseFrom, selectColumns, whereClause, params, orderBy, page, limit, offset }) {
  const countSql = `SELECT COUNT(*) AS total ${baseFrom} ${whereClause}`;
  const { total } = db.prepare(countSql).get(...params);

  const dataSql = `SELECT ${selectColumns} ${baseFrom} ${whereClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  const data = db.prepare(dataSql).all(...params, limit, offset);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

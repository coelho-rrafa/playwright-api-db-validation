import { DatabaseSync } from "node:sqlite";

export type OrderDatabase = DatabaseSync;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  coupon_code TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('CREATED')),
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents INTEGER NOT NULL CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents),
  total_cents INTEGER NOT NULL CHECK (total_cents = subtotal_cents - discount_cents),
  discount_percent INTEGER NULL,
  discount_cap_cents INTEGER NULL,
  discount_min_subtotal_cents INTEGER NULL,
  discount_raw_cents INTEGER NULL,
  discount_cap_applied INTEGER NULL CHECK (discount_cap_applied IN (0, 1)),
  rounding_policy TEXT NOT NULL,
  reference_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents = quantity * unit_price_cents)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
`;

export function openDatabase(dbPath: string): OrderDatabase {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);
  return db;
}

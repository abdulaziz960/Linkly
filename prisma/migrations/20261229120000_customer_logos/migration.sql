-- Customers' logos shown on the home page. One new table; nothing existing changes.
CREATE TABLE IF NOT EXISTS customer_logos (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  image TEXT NOT NULL,
  dark INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS customer_logos_active_sort_order_idx ON customer_logos(active, sort_order);

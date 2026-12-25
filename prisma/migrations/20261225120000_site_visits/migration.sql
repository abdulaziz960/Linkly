-- Anonymous counts of website visits. Two new tables; nothing existing changes.
CREATE TABLE IF NOT EXISTS site_visits (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    day TEXT NOT NULL,
    hour INTEGER NOT NULL,
    visitor TEXT NOT NULL,
    entry INTEGER NOT NULL DEFAULT 0,
    path TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    browser TEXT NOT NULL DEFAULT '',
    os TEXT NOT NULL DEFAULT ''
  );
CREATE INDEX IF NOT EXISTS site_visits_at_idx ON site_visits (at);
CREATE INDEX IF NOT EXISTS site_visits_visitor_at_idx ON site_visits (visitor, at);
CREATE TABLE IF NOT EXISTS site_visit_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL);

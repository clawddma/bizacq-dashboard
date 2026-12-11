-- Esquema D1 de la plataforma BizAcq. Idempotente.
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  url_key TEXT NOT NULL,                   -- URL canónica (https, sin www, sin / final): llave de deduplicación de la ingesta
  origin TEXT NOT NULL CHECK (origin IN ('verified','base','auto')),
  state TEXT,
  flow_type TEXT CHECK (flow_type IS NULL OR flow_type IN ('SDE','EBITDA','Cash Flow','Profits')),
  status TEXT NOT NULL DEFAULT 'active',
  mandates TEXT NOT NULL DEFAULT '[]',
  payload TEXT NOT NULL,                   -- ficha completa (JSON) tal como la consume la interfaz
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listings_origin ON listings(origin);
CREATE INDEX IF NOT EXISTS idx_listings_url ON listings(url_key);
CREATE TABLE IF NOT EXISTS ingest_runs (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  task TEXT NOT NULL,
  status TEXT NOT NULL,
  seen INTEGER DEFAULT 0,
  added INTEGER DEFAULT 0,
  updated INTEGER DEFAULT 0,
  protected INTEGER DEFAULT 0,             -- fichas verificadas observadas: solo se anota la observación
  error TEXT
);
CREATE TABLE IF NOT EXISTS ingest_state (k TEXT PRIMARY KEY, v TEXT NOT NULL);

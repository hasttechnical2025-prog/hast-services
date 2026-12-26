-- Migration 130: Ephemeral Print & Scan SMB Deployment Sessions (Zero-Retention)
-- Du lieu phien & danh sach PC chi ton tai tam thoi trong buoi cai dat,
-- XOA CUNG (DELETE + ON DELETE CASCADE) ngay sau khi xuat CSV hoac tu dong khi het han.

CREATE TABLE IF NOT EXISTS soct_pd_sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  short_code        TEXT NOT NULL,
  report_secret     TEXT NOT NULL,
  created_by        UUID NOT NULL REFERENCES soct_users(id) ON DELETE CASCADE,
  site_label        TEXT NOT NULL DEFAULT '',
  printers_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  scan_config_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  sealed_scan_pass  TEXT,
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_soct_pd_sessions_code
  ON soct_pd_sessions (short_code);

CREATE INDEX IF NOT EXISTS idx_soct_pd_sessions_expires
  ON soct_pd_sessions (expires_at);

CREATE TABLE IF NOT EXISTS soct_pd_machines (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id        UUID NOT NULL REFERENCES soct_pd_sessions(id) ON DELETE CASCADE,
  machine_key       TEXT NOT NULL,
  display_name      TEXT NOT NULL,
  hostname          TEXT NOT NULL,
  ip_address        TEXT NOT NULL DEFAULT '',
  mac_address       TEXT NOT NULL DEFAULT '',
  local_scan_path   TEXT NOT NULL DEFAULT '',
  share_name        TEXT NOT NULL DEFAULT '',
  print_ok          BOOLEAN NOT NULL DEFAULT false,
  scan_ok           BOOLEAN NOT NULL DEFAULT false,
  error_note        TEXT NOT NULL DEFAULT '',
  reported_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, machine_key)
);

CREATE INDEX IF NOT EXISTS idx_soct_pd_machines_session
  ON soct_pd_machines (session_id, reported_at DESC);

ALTER TABLE soct_pd_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE soct_pd_machines ENABLE ROW LEVEL SECURITY;

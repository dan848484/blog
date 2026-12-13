ALTER TABLE users ADD COLUMN last_login_at TEXT;

ALTER TABLE user_identities DROP COLUMN last_login_at;

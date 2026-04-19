CREATE TABLE users (
	id INTEGER PRIMARY KEY,
	public_id TEXT NOT NULL UNIQUE,
	state TEXT NOT NULL DEFAULT 'onboarding' CHECK (
		state IN (
			'onboarding',
			'active',
			'suspended',
			'deleted'
		)
	),
	display_name TEXT,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	activated_at TEXT,
	suspended_at TEXT,
	deleted_at TEXT
);

CREATE INDEX users_state_idx ON users (state);

CREATE TABLE user_identities (
	id INTEGER PRIMARY KEY,
	user_id INTEGER NOT NULL,
	provider TEXT NOT NULL,
	provider_user_id TEXT NOT NULL,
	email TEXT,
	email_verified INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	last_login_at TEXT,
	FOREIGN KEY (user_id) REFERENCES users (id),
	UNIQUE (provider, provider_user_id)
);

CREATE INDEX user_identities_user_id_idx ON user_identities (user_id);

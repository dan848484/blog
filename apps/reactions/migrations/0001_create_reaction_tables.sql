CREATE TABLE article_manifests (
	article_id TEXT NOT NULL,
	version INTEGER NOT NULL,
	manifest_hash TEXT NOT NULL,
	created_at TEXT NOT NULL,
	-- Doubles as the registration lock: two concurrent registrations of the same version collide here.
	PRIMARY KEY (article_id, version)
);

CREATE TABLE reactable_blocks (
	block_id TEXT PRIMARY KEY,
	article_id TEXT NOT NULL,
	-- paragraph | heading | list_item | image | carousel
	kind TEXT NOT NULL,
	-- active | orphaned
	status TEXT NOT NULL,
	-- Index in the current manifest; NULL when orphaned.
	position INTEGER,
	-- block_key in the current manifest; NULL when orphaned.
	current_key TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX reactable_blocks_by_article ON reactable_blocks (article_id, status);

-- Every block_key ever registered for an article stays mapped to its block_id.
CREATE TABLE block_keys (
	article_id TEXT NOT NULL,
	block_key TEXT NOT NULL,
	block_id TEXT NOT NULL,
	PRIMARY KEY (article_id, block_key)
);

CREATE TABLE reactions (
	block_id TEXT NOT NULL,
	account_id TEXT NOT NULL,
	-- The exact Unicode emoji sequence. Values starting with ':' are reserved for custom emoji.
	emoji TEXT NOT NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (block_id, account_id, emoji)
);

CREATE INDEX reactions_by_account ON reactions (account_id, block_id);

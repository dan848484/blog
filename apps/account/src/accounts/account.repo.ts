import type { AccountRow } from './account';

const selectAccountColumns = `
	users.id,
	users.public_id,
	users.state,
	users.display_name,
	users.created_at,
	users.updated_at,
	users.activated_at,
	users.deleted_at,
	users.last_login_at
`;

export const findAccountByIdentity = async (db: D1Database, provider: string, providerUserId: string) => {
	return await db
		.prepare(
			`SELECT
				${selectAccountColumns}
			FROM user_identities
			INNER JOIN users ON users.id = user_identities.user_id
			WHERE user_identities.provider = ?
				AND user_identities.provider_user_id = ?
			LIMIT 1`,
		)
		.bind(provider, providerUserId)
		.first<AccountRow>();
};

export const findAccountById = async (db: D1Database, accountId: string) => {
	return await db
		.prepare(
			`SELECT
				${selectAccountColumns}
			FROM users
			WHERE public_id = ?
			LIMIT 1`,
		)
		.bind(accountId)
		.first<AccountRow>();
};

export const findAccountsByIds = async (db: D1Database, accountIds: string[]) => {
	const placeholders = accountIds.map(() => '?').join(', ');
	const result = await db
		.prepare(
			`SELECT
				${selectAccountColumns}
			FROM users
			WHERE public_id IN (${placeholders})`,
		)
		.bind(...accountIds)
		.all<AccountRow>();
	return result.results;
};

export const insertAccountWithIdentity = async (db: D1Database, accountId: string, provider: string, providerUserId: string) => {
	// Ideally this registration flow would be wrapped in a real SQL transaction so
	// `users` and `user_identities` are committed atomically. In the current D1
	// runtime used here, explicit BEGIN/COMMIT is not available, so we serialize
	// the writes through one primary session and compensate manually on failure.
	const session = db.withSession('first-primary');
	const userInsert = await session.prepare(`INSERT INTO users (public_id, state) VALUES (?, 'onboarding')`).bind(accountId).run();
	const userId = userInsert.meta.last_row_id;

	try {
		await session
			.prepare(`INSERT INTO user_identities (user_id, provider, provider_user_id) VALUES (?, ?, ?)`)
			.bind(userId, provider, providerUserId)
			.run();
	} catch (error) {
		// If identity creation fails after the user row was inserted, remove the
		// partially-created user so we do not leave an orphaned account behind.
		await db.prepare(`DELETE FROM users WHERE id = ?`).bind(userId).run();
		throw error;
	}
};

export const updateDisplayName = async (db: D1Database, accountId: string, displayName: string, activate: boolean) => {
	if (activate) {
		await db
			.prepare(
				`UPDATE users
				 SET display_name = ?,
				 	 state = 'active',
				 	 activated_at = CURRENT_TIMESTAMP,
				 	 updated_at = CURRENT_TIMESTAMP
				 WHERE public_id = ?`,
			)
			.bind(displayName, accountId)
			.run();
		return;
	}

	await db
		.prepare(
			`UPDATE users
			 SET display_name = ?,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
		.bind(displayName, accountId)
		.run();
};

export const markDeleted = async (db: D1Database, accountId: string) => {
	await db
		.prepare(
			`UPDATE users
			 SET state = 'deleted',
			 	 deleted_at = CURRENT_TIMESTAMP,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
		.bind(accountId)
		.run();
};

export const touchLastLoginAt = async (db: D1Database, accountId: string) => {
	await db
		.prepare(
			`UPDATE users
			 SET last_login_at = CURRENT_TIMESTAMP,
			     updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
		.bind(accountId)
		.run();
};

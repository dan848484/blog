import { BadRequestError, NotFoundError } from '../errors';
import type { Account, AccountListSort, AccountState, Env } from '../types';

type AccountRow = {
	id: number;
	public_id: string;
	state: AccountState;
	display_name: string | null;
	created_at: string;
	updated_at: string;
	activated_at: string | null;
	deleted_at: string | null;
	last_login_at: string | null;
};

const mapAccountRow = (row: AccountRow): Account => {
	const publicId = row.public_id;

	return {
		accountId: publicId,
		state: row.state,
		displayName: row.display_name,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		activatedAt: row.activated_at,
		deletedAt: row.deleted_at,
		lastLoginAt: row.last_login_at,
	};
};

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

const getAccountRowByIdentity = async (env: Env, provider: string, providerUserId: string) => {
	return await env.ACCOUNTS_DB.prepare(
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

const getAccountRowByAccountId = async (env: Env, accountId: string) => {
	return await env.ACCOUNTS_DB.prepare(
		`SELECT
			${selectAccountColumns}
		FROM users
		WHERE public_id = ?
		LIMIT 1`,
	)
		.bind(accountId)
		.first<AccountRow>();
};

export type ListAccountsFilters = {
	provider?: string;
	state?: AccountState;
	q?: string;
};

const escapeLikePattern = (s: string) => s.replace(/[\\%_]/g, (match) => `\\${match}`);

const getListAccountsOrderBy = (sort: AccountListSort) => {
	switch (sort) {
		case 'created_asc':
			return 'users.created_at ASC, users.id ASC';
		case 'last_login_desc':
			return 'last_login_at IS NULL ASC, last_login_at DESC, users.created_at DESC, users.id DESC';
		case 'last_login_asc':
			return 'last_login_at IS NULL ASC, last_login_at ASC, users.created_at ASC, users.id ASC';
		case 'created_desc':
			return 'users.created_at DESC, users.id DESC';
	}
};

const createAccountTransaction = async (env: Env, accountId: string, provider: string, providerUserId: string) => {
	// Ideally this registration flow would be wrapped in a real SQL transaction so
	// `users` and `user_identities` are committed atomically. In the current D1
	// runtime used here, explicit BEGIN/COMMIT is not available, so we serialize
	// the writes through one primary session and compensate manually on failure.
	const session = env.ACCOUNTS_DB.withSession('first-primary');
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
		await env.ACCOUNTS_DB.prepare(`DELETE FROM users WHERE id = ?`).bind(userId).run();
		throw error;
	}
};

export const getAccountByIdentity = async (env: Env, provider: string, providerUserId: string) => {
	const row = await getAccountRowByIdentity(env, provider, providerUserId);
	if (!row) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	return mapAccountRow(row);
};

export const registerAccount = async (env: Env, provider: string, providerUserId: string) => {
	const existing = await getAccountRowByIdentity(env, provider, providerUserId);
	if (existing) {
		return mapAccountRow(existing);
	}

	const accountId = crypto.randomUUID();

	try {
		await createAccountTransaction(env, accountId, provider, providerUserId);
	} catch (error) {
		const existingAfterFailure = await getAccountRowByIdentity(env, provider, providerUserId);
		if (existingAfterFailure) {
			return mapAccountRow(existingAfterFailure);
		}

		throw error;
	}

	const created = await getAccountRowByIdentity(env, provider, providerUserId);
	if (!created) {
		throw new BadRequestError('Failed to register account', 'account_registration_failed');
	}

	return mapAccountRow(created);
};

export const updateAccountDisplayName = async (env: Env, accountId: string, displayName: string) => {
	const existing = await getAccountRowByAccountId(env, accountId);
	if (!existing) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}
	if (existing.state === 'deleted') {
		throw new BadRequestError('Deleted accounts cannot be updated', 'account_deleted');
	}

	const trimmedDisplayName = displayName.trim();
	if (existing.state === 'onboarding') {
		await env.ACCOUNTS_DB.prepare(
			`UPDATE users
			 SET display_name = ?,
			 	 state = 'active',
			 	 activated_at = CURRENT_TIMESTAMP,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
			.bind(trimmedDisplayName, accountId)
			.run();
	} else {
		await env.ACCOUNTS_DB.prepare(
			`UPDATE users
			 SET display_name = ?,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
			.bind(trimmedDisplayName, accountId)
			.run();
	}

	const updated = await getAccountRowByAccountId(env, accountId);
	if (!updated) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	return mapAccountRow(updated);
};

export const softDeleteAccount = async (env: Env, accountId: string) => {
	const existing = await getAccountRowByAccountId(env, accountId);
	if (!existing) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	if (existing.state !== 'deleted') {
		await env.ACCOUNTS_DB.prepare(
			`UPDATE users
			 SET state = 'deleted',
			 	 deleted_at = CURRENT_TIMESTAMP,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`,
		)
			.bind(accountId)
			.run();
	}
};

export const ensureAccountExists = async (env: Env, accountId: string) => {
	const existing = await getAccountRowByAccountId(env, accountId);
	if (!existing) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}
};

export const updateAccountLastLoginAt = async (env: Env, accountId: string) => {
	const result = await env.ACCOUNTS_DB.prepare(
		`UPDATE users
		 SET last_login_at = CURRENT_TIMESTAMP,
		     updated_at = CURRENT_TIMESTAMP
		 WHERE public_id = ?`,
	)
		.bind(accountId)
		.run();

	if (result.meta.changes === 0) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}
};

export const listAccounts = async (env: Env, filters: ListAccountsFilters, n: number, sort: AccountListSort) => {
	const whereClauses: string[] = [];
	const bindValues: Array<string | number> = [];

	if (filters.provider) {
		whereClauses.push(
			`EXISTS (
				SELECT 1
				FROM user_identities
				WHERE user_identities.user_id = users.id
				  AND user_identities.provider = ?
			)`,
		);
		bindValues.push(filters.provider);
	}

	if (filters.state) {
		whereClauses.push(`users.state = ?`);
		bindValues.push(filters.state);
	}

	if (filters.q) {
		const likePattern = `%${escapeLikePattern(filters.q)}%`;
		whereClauses.push(
			`(
				users.public_id LIKE ? ESCAPE '\\'
				OR users.display_name LIKE ? ESCAPE '\\'
				OR EXISTS (
					SELECT 1
					FROM user_identities
					WHERE user_identities.user_id = users.id
					  AND user_identities.provider_user_id LIKE ? ESCAPE '\\'
				)
			)`,
		);
		bindValues.push(likePattern, likePattern, likePattern);
	}

	const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
	const orderBySql = getListAccountsOrderBy(sort);
	const result = await env.ACCOUNTS_DB.prepare(
		`SELECT
			${selectAccountColumns}
		FROM users
		${whereSql}
		ORDER BY ${orderBySql}
		LIMIT ?`,
	)
		.bind(...bindValues, n)
		.all<AccountRow>();

	return result.results.map(mapAccountRow);
};

export const hardDeleteAccount = async (env: Env, accountId: string) => {
	const existing = await getAccountRowByAccountId(env, accountId);
	if (!existing) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	await env.ACCOUNTS_DB.batch([
		env.ACCOUNTS_DB.prepare(`DELETE FROM user_identities WHERE user_id = ?`).bind(existing.id),
		env.ACCOUNTS_DB.prepare(`DELETE FROM users WHERE id = ?`).bind(existing.id),
	]);
};

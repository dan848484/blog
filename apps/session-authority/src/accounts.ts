import { BadRequestError, NotFoundError } from './errors';
import type { Env } from './types';

export type AccountState = 'onboarding' | 'active' | 'suspended' | 'deleted';

export type AccountRecord = {
	accountId: string;
	state: AccountState;
	displayName: string | null;
	createdAt: string;
	updatedAt: string;
	activatedAt: string | null;
	deletedAt: string | null;
};

type AccountRow = {
	public_id: string;
	state: AccountState;
	display_name: string | null;
	created_at: string;
	updated_at: string;
	activated_at: string | null;
	deleted_at: string | null;
};

const mapAccountRow = (row: AccountRow): AccountRecord => ({
	accountId: row.public_id,
	state: row.state,
	displayName: row.display_name,
	createdAt: row.created_at,
	updatedAt: row.updated_at,
	activatedAt: row.activated_at,
	deletedAt: row.deleted_at,
});

const getAccountRowByIdentity = async (env: Env, provider: string, providerUserId: string) => {
	return await env.ACCOUNTS_DB.prepare(
		`SELECT
			users.public_id,
			users.state,
			users.display_name,
			users.created_at,
			users.updated_at,
			users.activated_at,
			users.deleted_at
		FROM user_identities
		INNER JOIN users ON users.id = user_identities.user_id
		WHERE user_identities.provider = ?
			AND user_identities.provider_user_id = ?
		LIMIT 1`
	)
		.bind(provider, providerUserId)
		.first<AccountRow>();
};

const getAccountDbIdByPublicId = async (env: Env, accountId: string) => {
	return await env.ACCOUNTS_DB.prepare(
		`SELECT
			id,
			public_id,
			state,
			display_name,
			created_at,
			updated_at,
			activated_at,
			deleted_at
		FROM users
		WHERE public_id = ?
		LIMIT 1`
	)
		.bind(accountId)
		.first<AccountRow & { id: number }>();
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

	await env.ACCOUNTS_DB.batch([
		env.ACCOUNTS_DB.prepare(`INSERT INTO users (public_id, state) VALUES (?, 'onboarding')`).bind(accountId),
		env.ACCOUNTS_DB.prepare(
			`INSERT INTO user_identities (user_id, provider, provider_user_id)
			 SELECT id, ?, ?
			 FROM users
			 WHERE public_id = ?`
		).bind(provider, providerUserId, accountId),
	]);

	const created = await getAccountRowByIdentity(env, provider, providerUserId);
	if (!created) {
		throw new BadRequestError('Failed to register account', 'account_registration_failed');
	}

	return mapAccountRow(created);
};

export const updateAccountDisplayName = async (env: Env, accountId: string, displayName: string) => {
	const existing = await getAccountDbIdByPublicId(env, accountId);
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
			 WHERE public_id = ?`
		)
			.bind(trimmedDisplayName, accountId)
			.run();
	} else {
		await env.ACCOUNTS_DB.prepare(
			`UPDATE users
			 SET display_name = ?,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`
		)
			.bind(trimmedDisplayName, accountId)
			.run();
	}

	const updated = await getAccountDbIdByPublicId(env, accountId);
	if (!updated) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	return mapAccountRow(updated);
};

export const softDeleteAccount = async (env: Env, accountId: string) => {
	const existing = await getAccountDbIdByPublicId(env, accountId);
	if (!existing) {
		throw new NotFoundError('Account not found', 'account_not_found');
	}

	if (existing.state !== 'deleted') {
		await env.ACCOUNTS_DB.prepare(
			`UPDATE users
			 SET state = 'deleted',
			 	 deleted_at = CURRENT_TIMESTAMP,
			 	 updated_at = CURRENT_TIMESTAMP
			 WHERE public_id = ?`
		)
			.bind(accountId)
			.run();
	}
};

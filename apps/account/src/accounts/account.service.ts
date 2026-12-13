import type { Account, AccountResult, AccountSummary } from '@blog/contracts/account';
import { fail, isUsable, mapAccountRow, mapAccountSummaryRow, ok } from './account';
import {
	findAccountById,
	findAccountsByIds,
	findAccountByIdentity,
	insertAccountWithIdentity,
	markDeleted,
	touchLastLoginAt,
	updateDisplayName,
} from './account.repo';

const notFound = () => fail('account_not_found', 'Account not found');

export const getAccountByIdentity = async (db: D1Database, provider: string, providerUserId: string): Promise<AccountResult<Account>> => {
	const row = await findAccountByIdentity(db, provider, providerUserId);
	return row ? ok(mapAccountRow(row)) : notFound();
};

export const registerAccount = async (db: D1Database, provider: string, providerUserId: string): Promise<AccountResult<Account>> => {
	const existing = await findAccountByIdentity(db, provider, providerUserId);
	if (existing) {
		return ok(mapAccountRow(existing));
	}

	try {
		await insertAccountWithIdentity(db, crypto.randomUUID(), provider, providerUserId);
	} catch (error) {
		// A concurrent registration for the same identity may have won the UNIQUE constraint.
		const existingAfterFailure = await findAccountByIdentity(db, provider, providerUserId);
		if (existingAfterFailure) {
			return ok(mapAccountRow(existingAfterFailure));
		}
		throw error;
	}

	const created = await findAccountByIdentity(db, provider, providerUserId);
	if (!created) {
		throw new Error('Failed to register account');
	}
	return ok(mapAccountRow(created));
};

export const updateAccountDisplayName = async (db: D1Database, accountId: string, displayName: string): Promise<AccountResult<Account>> => {
	const existing = await findAccountById(db, accountId);
	if (!existing) {
		return notFound();
	}
	if (!isUsable(existing.state)) {
		return fail('account_unavailable', 'Deleted or suspended accounts cannot be updated');
	}

	await updateDisplayName(db, accountId, displayName.trim(), existing.state === 'onboarding');

	const updated = await findAccountById(db, accountId);
	return updated ? ok(mapAccountRow(updated)) : notFound();
};

export const softDeleteAccount = async (db: D1Database, accountId: string): Promise<AccountResult<null>> => {
	const existing = await findAccountById(db, accountId);
	if (!existing) {
		return notFound();
	}
	if (existing.state !== 'deleted') {
		await markDeleted(db, accountId);
	}
	return ok(null);
};

export const checkUsable = async (db: D1Database, accountId: string): Promise<AccountResult<null>> => {
	const existing = await findAccountById(db, accountId);
	if (!existing) {
		return notFound();
	}
	if (!isUsable(existing.state)) {
		return fail('account_unavailable', 'Account is deleted or suspended');
	}
	return ok(null);
};

export const getAccountSummaries = async (db: D1Database, accountIds: string[]): Promise<AccountResult<{ accounts: AccountSummary[] }>> => {
	const uniqueIds = [...new Set(accountIds)];
	if (uniqueIds.length === 0) {
		return ok({ accounts: [] });
	}
	const rows = await findAccountsByIds(db, uniqueIds);
	return ok({ accounts: rows.map(mapAccountSummaryRow) });
};

export const recordLogin =async (db: D1Database, accountId: string): Promise<AccountResult<null>> => {
	const usable = await checkUsable(db, accountId);
	if (!usable.ok) {
		return usable;
	}
	await touchLastLoginAt(db, accountId);
	return ok(null);
};

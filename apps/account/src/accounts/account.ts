import type { Account, AccountErrorCode, AccountResult, AccountState, AccountSummary } from '@blog/contracts/account';

export type AccountRow = {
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

export const mapAccountRow = (row: AccountRow): Account => ({
	accountId: row.public_id,
	state: row.state,
	displayName: row.display_name,
	createdAt: row.created_at,
	updatedAt: row.updated_at,
	activatedAt: row.activated_at,
	deletedAt: row.deleted_at,
	lastLoginAt: row.last_login_at,
});

export const mapAccountSummaryRow = (row: AccountRow): AccountSummary => ({
	accountId: row.public_id,
	state: row.state,
	// A deleted account no longer exposes its name.
	displayName: row.state === 'deleted' ? null : row.display_name,
});

// The one place that decides which accounts may log in and keep their sessions.
export const isUsable = (state: AccountState) => state === 'onboarding' || state === 'active';

export const ok = <T>(value: T): AccountResult<T> => ({ ok: true, value });

export const fail = (code: AccountErrorCode, message: string): AccountResult<never> => ({ ok: false, error: { code, message } });

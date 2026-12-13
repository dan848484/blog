export type AccountState = 'onboarding' | 'active' | 'suspended' | 'deleted';

export type Account = {
	accountId: string;
	state: AccountState;
	displayName: string | null;
	createdAt: string;
	updatedAt: string;
	activatedAt: string | null;
	deletedAt: string | null;
	lastLoginAt: string | null;
};

// What the reaction Worker needs to show a name and to decide who may write. No email or provider data.
export type AccountSummary = {
	accountId: string;
	state: AccountState;
	displayName: string | null; // null for onboarding and deleted accounts
};

// Expected failures only. Bugs and outages are thrown and reach the caller as a rejected promise.
export type AccountErrorCode =
	| 'invalid_argument' // empty or non-string argument
	| 'caller_not_allowed' // props.caller is not allowed to call this method
	| 'account_not_found'
	| 'account_unavailable'; // state is deleted or suspended

export type AccountResult<T> = { ok: true; value: T } | { ok: false; error: { code: AccountErrorCode; message: string } };

export interface AccountRpc {
	getByIdentity(provider: string, providerUserId: string): Promise<AccountResult<Account>>;
	register(provider: string, providerUserId: string): Promise<AccountResult<Account>>;
	updateDisplayName(accountId: string, displayName: string): Promise<AccountResult<Account>>;
	delete(accountId: string): Promise<AccountResult<null>>;
	recordLogin(accountId: string): Promise<AccountResult<null>>;
	checkUsable(accountId: string): Promise<AccountResult<null>>;
	// At most 100 IDs. Unknown IDs are omitted; soft-deleted accounts come back with state "deleted".
	getAccountSummaries(accountIds: string[]): Promise<AccountResult<{ accounts: AccountSummary[] }>>;
}

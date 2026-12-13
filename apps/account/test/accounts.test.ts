import type { Account, AccountResult } from '@blog/contracts/account';
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';

const blog = env.RPC_AS_BLOG;
const sessionAuthority = env.RPC_AS_SESSION_AUTHORITY;

const unwrap = <T>(result: AccountResult<T>) => {
	if (!result.ok) {
		throw new Error(`expected ok, got ${result.error.code}`);
	}
	return result.value;
};

const expectFailure = (result: AccountResult<unknown>, code: string) => {
	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.error.code).toBe(code);
		expect(result.error.message).toEqual(expect.any(String));
	}
};

const registerAccount = async (providerUserId: string): Promise<Account> => unwrap(await blog.register('yahoo', providerUserId));

describe('Accounts RPC', () => {
	beforeEach(async () => {
		// The migrations are applied once in setupFiles; only the rows are reset between tests.
		await env.ACCOUNTS_DB.batch([env.ACCOUNTS_DB.prepare('DELETE FROM user_identities'), env.ACCOUNTS_DB.prepare('DELETE FROM users')]);
	});

	it('registers, looks up, renames and soft-deletes an account', async () => {
		const registered = await registerAccount('sub-1');
		expect(registered.state).toBe('onboarding');

		const updated = unwrap(await blog.updateDisplayName(registered.accountId, '  Alice  '));
		expect(updated.displayName).toBe('Alice');
		expect(updated.state).toBe('active');
		expect(updated.activatedAt).not.toBeNull();

		unwrap(await blog.delete(registered.accountId));
		// The deleted account is still found by its identity, with its state.
		const found = unwrap(await blog.getByIdentity('yahoo', 'sub-1'));
		expect(found.accountId).toBe(registered.accountId);
		expect(found.state).toBe('deleted');
		expect(found.deletedAt).not.toBeNull();
	});

	it('returns the same account when the same identity is registered twice', async () => {
		const first = await registerAccount('sub-2');
		const second = await registerAccount('sub-2');
		expect(second.accountId).toBe(first.accountId);
	});

	it('returns account_not_found for an unknown account', async () => {
		expectFailure(await blog.getByIdentity('yahoo', 'nobody'), 'account_not_found');
		expectFailure(await blog.updateDisplayName('missing-id', 'Alice'), 'account_not_found');
		expectFailure(await blog.delete('missing-id'), 'account_not_found');
	});

	it('refuses to rename a deleted account', async () => {
		const account = await registerAccount('sub-3');
		unwrap(await blog.delete(account.accountId));
		expectFailure(await blog.updateDisplayName(account.accountId, 'Alice'), 'account_unavailable');
	});

	it('records the login time for a usable account only', async () => {
		const account = await registerAccount('sub-4');
		expect(account.lastLoginAt).toBeNull();

		unwrap(await sessionAuthority.recordLogin(account.accountId));
		expect(unwrap(await blog.getByIdentity('yahoo', 'sub-4')).lastLoginAt).not.toBeNull();

		expectFailure(await sessionAuthority.recordLogin('missing-id'), 'account_not_found');
		unwrap(await blog.delete(account.accountId));
		expectFailure(await sessionAuthority.recordLogin(account.accountId), 'account_unavailable');
	});

	it('checkUsable accepts active accounts and refuses deleted and suspended ones', async () => {
		const active = await registerAccount('sub-5');
		unwrap(await blog.updateDisplayName(active.accountId, 'Bob'));
		unwrap(await sessionAuthority.checkUsable(active.accountId));

		const deleted = await registerAccount('sub-6');
		unwrap(await blog.delete(deleted.accountId));
		expectFailure(await sessionAuthority.checkUsable(deleted.accountId), 'account_unavailable');

		// Suspending has no RPC yet, so set the state directly.
		const suspended = await registerAccount('sub-7');
		await env.ACCOUNTS_DB.prepare(`UPDATE users SET state = 'suspended' WHERE public_id = ?`).bind(suspended.accountId).run();
		expectFailure(await sessionAuthority.checkUsable(suspended.accountId), 'account_unavailable');
	});

	it('allows each method only for its callers', async () => {
		expectFailure(await blog.recordLogin('any'), 'caller_not_allowed');
		expectFailure(await sessionAuthority.register('yahoo', 'sub-8'), 'caller_not_allowed');
		expectFailure(await env.RPC_AS_OTHER.getByIdentity('yahoo', 'sub-8'), 'caller_not_allowed');
		expectFailure(await env.RPC_NO_PROPS.getByIdentity('yahoo', 'sub-8'), 'caller_not_allowed');
	});

	it('returns invalid_argument for blank or non-string arguments', async () => {
		expectFailure(await blog.register('yahoo', '   '), 'invalid_argument');
		expectFailure(await blog.register('yahoo', 123 as unknown as string), 'invalid_argument');
	});
});

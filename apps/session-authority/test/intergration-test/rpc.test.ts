import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RpcResult } from '../../src/rpc';
import type { Account } from '../../src/types';
import { resetAccountsDb } from './test-utils';

type SessionsRpc = {
	create(userId: string, ttlSec: number): Promise<RpcResult<{ sessionId: string; exp: number }>>;
	validate(sessionId: string): Promise<RpcResult<{ userId: string; exp: number }>>;
	logout(sessionId: string): Promise<RpcResult<Record<string, never>>>;
};
type AccountsRpc = {
	getByIdentity(provider: string, providerUserId: string): Promise<RpcResult<{ account: Account }>>;
	register(provider: string, providerUserId: string): Promise<RpcResult<{ account: Account }>>;
	updateDisplayName(accountId: string, displayName: string): Promise<RpcResult<{ account: Account }>>;
	delete(accountId: string): Promise<RpcResult<Record<string, never>>>;
};
type RpcBindings = {
	RPC_SESSIONS_AS_BLOG: SessionsRpc;
	RPC_ACCOUNTS_AS_BLOG: AccountsRpc;
	RPC_SESSIONS_AS_OTHER: SessionsRpc;
	RPC_ACCOUNTS_AS_OTHER: AccountsRpc;
	RPC_SESSIONS_NO_PROPS: SessionsRpc;
};

const rpc = env as unknown as RpcBindings;

const unwrap = <T>(result: RpcResult<T>) => {
	if (!result.ok) {
		throw new Error(`expected ok, got ${result.error.status} ${result.error.errorType}`);
	}
	return result.data;
};

const expectFailure = (result: RpcResult<unknown>, status: number, errorType: string) => {
	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.error.status).toBe(status);
		expect(result.error.errorType).toBe(errorType);
		expect(result.error.message).toEqual(expect.any(String));
	}
};

describe('RPC entrypoints', () => {
	beforeEach(async () => {
		await resetAccountsDb();
	});

	describe('Accounts', () => {
		it('registers, looks up, updates and deletes an account', async () => {
			const registered = unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.register('yahoo', 'rpc-sub'));
			expect(registered.account.accountId).toEqual(expect.any(String));
			expect(registered.account.state).toBe('onboarding');

			const found = unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity('yahoo', 'rpc-sub'));
			expect(found.account.accountId).toBe(registered.account.accountId);

			const updated = unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.updateDisplayName(registered.account.accountId, 'Alice'));
			expect(updated.account.displayName).toBe('Alice');
			expect(updated.account.state).toBe('active');

			expect(unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.delete(registered.account.accountId))).toEqual({});
			const afterDelete = unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity('yahoo', 'rpc-sub'));
			expect(afterDelete.account.state).toBe('deleted');
		});

		it('returns 404 account_not_found for an unknown identity, id and delete', async () => {
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity('yahoo', 'nobody'), 404, 'account_not_found');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.updateDisplayName('missing', 'Bob'), 404, 'account_not_found');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.delete('missing'), 404, 'account_not_found');
		});

		it('returns 400 for missing arguments', async () => {
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity(' ', 'x'), 400, 'provider_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity('yahoo', ' '), 400, 'provider_user_id_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.register(' ', 'x'), 400, 'provider_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.register('yahoo', ' '), 400, 'provider_user_id_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.updateDisplayName(' ', 'x'), 400, 'account_id_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.updateDisplayName('id', ' '), 400, 'display_name_required');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.delete(' '), 400, 'account_id_required');
		});
	});

	describe('non-string arguments', () => {
		it('returns 400 instead of a 500 for arguments of the wrong type', async () => {
			const accounts = rpc.RPC_ACCOUNTS_AS_BLOG as unknown as Record<string, (...args: unknown[]) => Promise<RpcResult<unknown>>>;
			expectFailure(await accounts.getByIdentity(1, 'x'), 400, 'provider_required');
			expectFailure(await accounts.getByIdentity('yahoo', { a: 1 }), 400, 'provider_user_id_required');
			expectFailure(await accounts.updateDisplayName(123, 'x'), 400, 'account_id_required');
			expectFailure(await accounts.updateDisplayName('id', 123), 400, 'display_name_required');
			expectFailure(await accounts.delete(null), 400, 'account_id_required');
			expectFailure(await accounts.delete(undefined), 400, 'account_id_required');
		});
	});

	describe('Sessions', () => {
		it('creates, validates and logs out a session', async () => {
			const { account } = unwrap(await rpc.RPC_ACCOUNTS_AS_BLOG.register('yahoo', 'rpc-session-sub'));
			const created = unwrap(await rpc.RPC_SESSIONS_AS_BLOG.create(account.accountId, 60));
			expect(created.sessionId).toEqual(expect.any(String));

			const validated = unwrap(await rpc.RPC_SESSIONS_AS_BLOG.validate(created.sessionId));
			expect(validated.userId).toBe(account.accountId);
			expect(validated.exp).toBe(created.exp);

			expect(unwrap(await rpc.RPC_SESSIONS_AS_BLOG.logout(created.sessionId))).toEqual({});
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.validate(created.sessionId), 401, 'session_revoked');
		});

		it('returns 404 for an unknown account and 401 for an unknown session', async () => {
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.create('missing-account', 60), 404, 'account_not_found');
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.validate(crypto.randomUUID()), 401, 'session_not_found');
		});

		it('returns 400 for invalid arguments', async () => {
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.create('', 60), 400, 'user_id_required');
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.create('user-1', 0), 400, 'ttl_sec_invalid');
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.validate(' '), 400, 'session_id_required');
			expectFailure(await rpc.RPC_SESSIONS_AS_BLOG.logout(' '), 400, 'session_id_required');
		});
	});

	describe('caller check', () => {
		it('rejects a caller that is not in the allow-list with 403 on every method', async () => {
			const forbidden = (result: RpcResult<unknown>) => expectFailure(result, 403, 'auth_client_not_allowed');
			forbidden(await rpc.RPC_SESSIONS_AS_OTHER.create('user-1', 60));
			forbidden(await rpc.RPC_SESSIONS_AS_OTHER.validate('s'));
			forbidden(await rpc.RPC_SESSIONS_AS_OTHER.logout('s'));
			forbidden(await rpc.RPC_ACCOUNTS_AS_OTHER.getByIdentity('yahoo', 'x'));
			forbidden(await rpc.RPC_ACCOUNTS_AS_OTHER.register('yahoo', 'x'));
			forbidden(await rpc.RPC_ACCOUNTS_AS_OTHER.updateDisplayName('id', 'x'));
			forbidden(await rpc.RPC_ACCOUNTS_AS_OTHER.delete('id'));
		});

		it('rejects a binding without props.caller', async () => {
			expectFailure(await rpc.RPC_SESSIONS_NO_PROPS.validate(crypto.randomUUID()), 403, 'auth_client_not_allowed');
		});

		it('does not run the handler for a rejected caller', async () => {
			await rpc.RPC_ACCOUNTS_AS_OTHER.register('yahoo', 'rejected-sub');
			expectFailure(await rpc.RPC_ACCOUNTS_AS_BLOG.getByIdentity('yahoo', 'rejected-sub'), 404, 'account_not_found');
		});
	});
});

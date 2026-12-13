import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { RpcResult } from '../../src/rpc';

type SessionsRpc = {
	create(userId: string, ttlSec: number): Promise<RpcResult<{ sessionId: string; exp: number }>>;
	validate(sessionId: string): Promise<RpcResult<{ userId: string; exp: number }>>;
	logout(sessionId: string): Promise<RpcResult<Record<string, never>>>;
};
type RpcBindings = {
	RPC_SESSIONS_AS_BLOG: SessionsRpc;
	RPC_SESSIONS_AS_OTHER: SessionsRpc;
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
	describe('Sessions', () => {
		it('creates, validates and logs out a session', async () => {
			const created = unwrap(await rpc.RPC_SESSIONS_AS_BLOG.create('rpc-account', 60));
			expect(created.sessionId).toEqual(expect.any(String));

			const validated = unwrap(await rpc.RPC_SESSIONS_AS_BLOG.validate(created.sessionId));
			expect(validated.userId).toBe('rpc-account');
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
		});

		it('rejects a binding without props.caller', async () => {
			expectFailure(await rpc.RPC_SESSIONS_NO_PROPS.validate(crypto.randomUUID()), 403, 'auth_client_not_allowed');
		});
	});
});

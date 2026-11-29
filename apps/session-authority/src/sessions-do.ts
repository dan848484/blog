import { DurableObject } from 'cloudflare:workers';

import {
	createSession,
	deleteSession,
	expireSessionIfNeeded,
	getDebugSession,
	revokeSession,
	type SessionStorage,
	type SessionStorageTransaction,
	validateSession,
} from './domain/session.service';
import { HttpError, NotFoundError } from './errors';
import { jsonHeaders } from './handlers/shared';
import type { CreateSessionInput, Env, SessionRecord } from './types';
import { SESSION_STORAGE_KEY, parseJson, validatePostMethod } from './utils';

const createSessionStorage = (storage: DurableObjectState['storage']): SessionStorage => ({
	get: async () => {
		return await storage.get<SessionRecord>(SESSION_STORAGE_KEY);
	},
	put: async (record: SessionRecord) => {
		await storage.put(SESSION_STORAGE_KEY, record);
	},
	delete: async () => {
		await storage.delete(SESSION_STORAGE_KEY);
	},
	deleteAlarm: async () => {
		await storage.deleteAlarm();
	},
	transaction: async <T>(callback: (txn: SessionStorageTransaction) => Promise<T>) => {
		return await storage.transaction(async (txn) => {
			const transactionStorage: SessionStorageTransaction = {
				put: async (record: SessionRecord) => {
					await txn.put(SESSION_STORAGE_KEY, record);
				},
				setAlarm: async (scheduledTimeMs: number) => {
					await txn.setAlarm(scheduledTimeMs);
				},
			};

			return await callback(transactionStorage);
		});
	},
});

export class SessionsDO extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
	}

	async alarm(): Promise<void> {
		await expireSessionIfNeeded(createSessionStorage(this.ctx.storage));
	}

	async fetch(request: Request): Promise<Response> {
		try {
			const methodError = validatePostMethod(request);
			if (methodError) {
				throw methodError;
			}

			const url = new URL(request.url);

			switch (url.pathname) {
				case '/create':
					return await this.handleCreate(request);
				case '/validate':
					return await this.handleValidate();
				case '/revoke':
					return await this.handleRevoke();
				case '/delete':
					return await this.handleDelete();
				case '/debug':
					return await this.handleDebug();
				default:
					throw new NotFoundError('Unknown endpoint');
			}
		} catch (error) {
			return this.handleError(error);
		}
	}

	private async handleCreate(request: Request) {
		const body = await parseJson<CreateSessionInput>(request);
		const result = await createSession(createSessionStorage(this.ctx.storage), body?.userId, body?.ttlSec);

		const response = new Response(JSON.stringify({ data: { userId: result.userId, exp: result.exp } }, null, 2), {
			status: 201,
			headers: jsonHeaders,
		});
		return response;
	}

	private async handleValidate() {
		const result = await validateSession(createSessionStorage(this.ctx.storage));

		const response = new Response(JSON.stringify({ data: { userId: result.userId, exp: result.exp } }, null, 2), {
			headers: jsonHeaders,
		});
		return response;
	}

	private async handleRevoke() {
		await revokeSession(createSessionStorage(this.ctx.storage));

		const response = new Response(JSON.stringify({ data: {} }, null, 2), {
			headers: jsonHeaders,
		});
		return response;
	}

	private async handleDelete() {
		await deleteSession(createSessionStorage(this.ctx.storage));
		const response = new Response(JSON.stringify({ data: {} }, null, 2), {
			headers: jsonHeaders,
		});
		return response;
	}

	private handleError(error: unknown) {
		if (error instanceof HttpError) {
			const response = new Response(
				JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2),
				{
				status: error.status,
				headers: jsonHeaders,
				}
			);
			return response;
		}
		const response = new Response(
			JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2),
			{
			status: 500,
			headers: jsonHeaders,
			}
		);
		return response;
	}

	private async handleDebug() {
		const record = await getDebugSession(createSessionStorage(this.ctx.storage));
		const response = new Response(JSON.stringify({ data: { session: record } }, null, 2), {
			headers: jsonHeaders,
		});
		return response;
	}
}

import { DurableObject } from 'cloudflare:workers';

import { BadRequestError, HttpError, NotFoundError, UnauthorizedError } from './errors';
import type { CreateSessionInput, Env, SessionRecord } from './types';
import { SESSION_STORAGE_KEY, nowSec, parseJson, validatePostMethod } from './utils';

export class SessionsDO extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
	}

	async alarm(): Promise<void> {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			return;
		}
		if (record.exp > nowSec()) {
			return;
		}

		await this.ctx.storage.delete(SESSION_STORAGE_KEY);
		await this.ctx.storage.deleteAlarm();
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
		if (!body?.userId || typeof body.userId !== 'string') {
			throw new BadRequestError('userId is required', 'user_id_required');
		}
		if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
			throw new BadRequestError('ttlSec must be a positive number', 'ttl_sec_invalid');
		}

		const createdAt = nowSec();
		const exp = createdAt + Math.floor(body.ttlSec);
		const record: SessionRecord = {
			userId: body.userId,
			exp,
			revoked: false,
			createdAt,
		};

		await this.ctx.storage.transaction(async (txn) => {
			await txn.put(SESSION_STORAGE_KEY, record);
			await txn.setAlarm(exp * 1000);
		});

		const response = new Response(JSON.stringify({ data: { userId: record.userId, exp: record.exp } }, null, 2), {
			status: 201,
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleValidate() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new UnauthorizedError('Session not found', 'session_not_found');
		}
		if (record.revoked) {
			throw new UnauthorizedError('Session revoked', 'session_revoked');
		}
		if (record.exp <= nowSec()) {
			throw new UnauthorizedError('Session expired', 'session_expired');
		}

		const updated: SessionRecord = { ...record, lastValidatedAt: nowSec() };
		await this.ctx.storage.put(SESSION_STORAGE_KEY, updated);

		const response = new Response(JSON.stringify({ data: { userId: record.userId, exp: record.exp } }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleRevoke() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new NotFoundError('Session not found', 'session_not_found');
		}

		const updated: SessionRecord = {
			...record,
			revoked: true,
			revokedAt: nowSec(),
		};
		await this.ctx.storage.put(SESSION_STORAGE_KEY, updated);

		const response = new Response(JSON.stringify({ data: {} }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleDelete() {
		await this.ctx.storage.delete(SESSION_STORAGE_KEY);
		await this.ctx.storage.deleteAlarm();
		const response = new Response(JSON.stringify({ data: {} }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private handleError(error: unknown) {
		if (error instanceof HttpError) {
			const response = new Response(
				JSON.stringify({ error: { errorType: error.errorType, message: error.message } }, null, 2),
				{
				status: error.status,
				headers: { 'content-type': 'application/json; charset=utf-8' },
				}
			);
			return response;
		}
		const response = new Response(
			JSON.stringify({ error: { errorType: 'internal_server_error', message: 'Internal server error' } }, null, 2),
			{
			status: 500,
			headers: { 'content-type': 'application/json; charset=utf-8' },
			}
		);
		return response;
	}

	private async handleDebug() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new NotFoundError('Session not found', 'session_not_found');
		}
		const response = new Response(JSON.stringify({ data: { session: record } }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}
}

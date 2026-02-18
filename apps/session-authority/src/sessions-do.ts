import { DurableObject } from 'cloudflare:workers';

import { BadRequestError, HttpError, NotFoundError, UnauthorizedError } from './errors';
import type { CreateSessionInput, Env, ErrorCode, SessionRecord } from './types';
import { SESSION_STORAGE_KEY, assertPost, nowSec, parseJson } from './utils';

const statusToErrorCode = (status: number): ErrorCode => {
	switch (status) {
		case 400:
			return 'BadRequestError';
		case 401:
			return 'UnauthorizedError';
		case 404:
			return 'NotFoundError';
		case 405:
			return 'MethodNotAllowedError';
		case 500:
			return 'InternalServerError';
		default:
			return 'InternalServerError';
	}
};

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
			assertPost(request);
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
			throw new BadRequestError('userId is required');
		}
		if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
			throw new BadRequestError('ttlSec must be a positive number');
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

		const response = new Response(JSON.stringify({ ok: true, data: { userId: record.userId, exp: record.exp } }, null, 2), {
			status: 201,
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleValidate() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new UnauthorizedError('Session not found');
		}
		if (record.revoked) {
			throw new UnauthorizedError('Session revoked');
		}
		if (record.exp <= nowSec()) {
			throw new UnauthorizedError('Session expired');
		}

		const updated: SessionRecord = { ...record, lastValidatedAt: nowSec() };
		await this.ctx.storage.put(SESSION_STORAGE_KEY, updated);

		const response = new Response(JSON.stringify({ ok: true, data: { userId: record.userId, exp: record.exp } }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleRevoke() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new NotFoundError('Session not found');
		}

		const updated: SessionRecord = {
			...record,
			revoked: true,
			revokedAt: nowSec(),
		};
		await this.ctx.storage.put(SESSION_STORAGE_KEY, updated);

		const response = new Response(JSON.stringify({ ok: true, data: {} }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleDelete() {
		await this.ctx.storage.delete(SESSION_STORAGE_KEY);
		await this.ctx.storage.deleteAlarm();
		const response = new Response(JSON.stringify({ ok: true, data: {} }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private handleError(error: unknown) {
		if (error instanceof HttpError) {
			const code = statusToErrorCode(error.status);
			const response = new Response(JSON.stringify({ ok: false, error: { code } }, null, 2), {
				status: error.status,
				headers: { 'content-type': 'application/json; charset=utf-8' },
			});
			return response;
		}
		const response = new Response(JSON.stringify({ ok: false, error: { code: 'InternalServerError' } }, null, 2), {
			status: 500,
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}

	private async handleDebug() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			throw new NotFoundError('Session not found');
		}
		const response = new Response(JSON.stringify({ ok: true, data: { session: record } }, null, 2), {
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
		return response;
	}
}

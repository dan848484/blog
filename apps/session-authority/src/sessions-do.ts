import { DurableObject } from 'cloudflare:workers';

import { BadRequestError, HttpError, NotFoundError, UnauthorizedError } from './errors';
import type { CreateSessionInput, Env, SessionRecord } from './types';
import { SESSION_STORAGE_KEY, assertPost, json, nowSec, parseJson } from './utils';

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

		return json({ ok: true, userId: record.userId, exp: record.exp }, { status: 201 });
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

		return json({ ok: true, userId: record.userId, exp: record.exp });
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

		return json({ ok: true });
	}

	private async handleDelete() {
		await this.ctx.storage.delete(SESSION_STORAGE_KEY);
		await this.ctx.storage.deleteAlarm();
		return json({ ok: true });
	}

	private handleError(error: unknown) {
		if (error instanceof HttpError) {
			return json({ ok: false, reason: error.name }, { status: error.status });
		}
		return json({ ok: false, reason: 'InternalServerError' }, { status: 500 });
	}

	private async handleDebug() {
		const record = await this.ctx.storage.get<SessionRecord>(SESSION_STORAGE_KEY);
		if (!record) {
			return json({ ok: false, reason: 'Session not found' }, { status: 404 });
		}
		return json({ ok: true, session: record });
	}
}

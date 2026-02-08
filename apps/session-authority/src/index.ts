import { DurableObject } from 'cloudflare:workers';

// ---- Types ---------------------------------------------------------------

interface SessionRecord {
	userId: string;
	exp: number; // unix seconds
	revoked: boolean;
	createdAt: number;
	lastValidatedAt?: number; // unix seconds
	revokedAt?: number; // unix seconds
}

interface CreateSessionInput {
	userId: string;
	ttlSec: number;
}

interface Env {
	SESSIONS: DurableObjectNamespace<SessionsDO>;
}

// ---- Error helpers -------------------------------------------------------

class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
		this.name = new.target.name;
	}
}

class BadRequestError extends HttpError {
	constructor(message = 'Bad request') {
		super(400, message);
	}
}

class UnauthorizedError extends HttpError {
	constructor(message = 'Unauthorized') {
		super(401, message);
	}
}

class NotFoundError extends HttpError {
	constructor(message = 'Not found') {
		super(404, message);
	}
}

class MethodNotAllowedError extends HttpError {
	constructor(message = 'Method not allowed') {
		super(405, message);
	}
}

// ---- Utilities -----------------------------------------------------------

const SESSION_STORAGE_KEY = 'session';
const SESSION_COOKIE_NAME = 'session_id';

const json = (data: unknown, init?: ResponseInit) =>
	new Response(JSON.stringify(data, null, 2), {
		headers: { 'content-type': 'application/json; charset=utf-8' },
		...init,
	});

const nowSec = () => Math.floor(Date.now() / 1000);

const assertPost = (request: Request) => {
	if (request.method !== 'POST') {
		throw new MethodNotAllowedError('Only POST is supported');
	}
};

const parseJson = async <T>(request: Request): Promise<T> => {
	try {
		return (await request.json()) as T;
	} catch {
		throw new BadRequestError('Invalid JSON body');
	}
};

const parseCookies = (headerValue: string | null) => {
	const map = new Map<string, string>();
	if (!headerValue) return map;
	for (const part of headerValue.split(';')) {
		const [rawKey, ...rest] = part.trim().split('=');
		if (!rawKey) continue;
		map.set(rawKey, rest.join('='));
	}
	return map;
};

const buildSessionCookie = (sessionId: string, ttlSec: number) => {
	// Cookie is HttpOnly / Secure / SameSite=Lax per requirements.
	return [
		`${SESSION_COOKIE_NAME}=${sessionId}`,
		'HttpOnly',
		'Secure',
		'SameSite=Lax',
		'Path=/',
		`Max-Age=${Math.max(0, Math.floor(ttlSec))}`,
	].join('; ');
};

const clearSessionCookie = () => [`${SESSION_COOKIE_NAME}=`, 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=0'].join('; ');

const getSessionStub = (sessionId: string, env: Env) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

// ---- Durable Object ------------------------------------------------------

export class SessionsDO extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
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
		const record: SessionRecord = {
			userId: body.userId,
			exp: createdAt + Math.floor(body.ttlSec),
			revoked: false,
			createdAt,
		};

		await this.ctx.storage.put(SESSION_STORAGE_KEY, record);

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
		return json({ ok: true });
	}

	private handleError(error: unknown) {
		if (error instanceof HttpError) {
			return json({ ok: false, reason: error.name }, { status: error.status });
		}
		return json({ ok: false, reason: 'InternalServerError' }, { status: 500 });
	}
}

// ---- Worker entrypoint ---------------------------------------------------

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		try {
			const url = new URL(request.url);

			if (url.pathname === '/session/create') {
				assertPost(request);
				const body = await parseJson<CreateSessionInput>(request);
				if (!body?.userId || typeof body.userId !== 'string') {
					throw new BadRequestError('userId is required');
				}
				if (!Number.isFinite(body.ttlSec) || body.ttlSec <= 0) {
					throw new BadRequestError('ttlSec must be a positive number');
				}

				// 1 session = 1 Durable Object instance
				const sessionId = crypto.randomUUID();
				const stub = getSessionStub(sessionId, env);

				const createRes = await stub.fetch('https://sessions/create', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body),
				});
				if (!createRes.ok) {
					throw new HttpError(createRes.status, 'Failed to create session');
				}

				const payload = await createRes.json<{ ok: boolean; exp: number }>();
				const cookie = buildSessionCookie(sessionId, body.ttlSec);

				return json({ ok: true, sessionId, exp: payload.exp }, { status: 201, headers: { 'set-cookie': cookie } });
			}

			if (url.pathname === '/session/validate') {
				assertPost(request);
				const cookies = parseCookies(request.headers.get('cookie'));
				const sessionId = cookies.get(SESSION_COOKIE_NAME);
				if (!sessionId) {
					throw new UnauthorizedError('Missing session cookie');
				}

				const stub = getSessionStub(sessionId, env);
				const validateRes = await stub.fetch('https://sessions/validate', { method: 'POST' });
				if (!validateRes.ok) {
					throw new UnauthorizedError('Invalid session');
				}

				const payload = await validateRes.json<{ ok: boolean; userId: string; exp: number }>();
				return json({ ok: true, userId: payload.userId, exp: payload.exp });
			}

			if (url.pathname === '/session/logout') {
				assertPost(request);
				const cookies = parseCookies(request.headers.get('cookie'));
				const sessionId = cookies.get(SESSION_COOKIE_NAME);
				if (!sessionId) {
					throw new UnauthorizedError('Missing session cookie');
				}

				const stub = getSessionStub(sessionId, env);
				await stub.fetch('https://sessions/revoke', { method: 'POST' });

				return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } });
			}

			throw new NotFoundError('Unknown route');
		} catch (error) {
			if (error instanceof HttpError) {
				return json({ ok: false, reason: error.name }, { status: error.status });
			}
			return json({ ok: false, reason: 'InternalServerError' }, { status: 500 });
		}
	},
} satisfies ExportedHandler<Env>;

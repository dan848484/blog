import { BadRequestError, MethodNotAllowedError } from './errors';
import type { Env } from './types';

export const SESSION_STORAGE_KEY = 'session';
export const SESSION_COOKIE_NAME = 'session_id';

export const json = (data: unknown, init?: ResponseInit) =>
	new Response(JSON.stringify(data, null, 2), {
		headers: { 'content-type': 'application/json; charset=utf-8' },
		...init,
	});

export const nowSec = () => Math.floor(Date.now() / 1000);

export const assertPost = (request: Request) => {
	if (request.method !== 'POST') {
		throw new MethodNotAllowedError('Only POST is supported');
	}
};

export const parseJson = async <T>(request: Request): Promise<T> => {
	try {
		return (await request.json()) as T;
	} catch {
		throw new BadRequestError('Invalid JSON body');
	}
};

export const parseCookies = (headerValue: string | null) => {
	const map = new Map<string, string>();
	if (!headerValue) return map;
	for (const part of headerValue.split(';')) {
		const [rawKey, ...rest] = part.trim().split('=');
		if (!rawKey) continue;
		map.set(rawKey, rest.join('='));
	}
	return map;
};

export const buildSessionCookie = (sessionId: string, ttlSec: number) => {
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

export const clearSessionCookie = () => [`${SESSION_COOKIE_NAME}=`, 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=0'].join('; ');

export const getSessionStub = (sessionId: string, env: Env) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

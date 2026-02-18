import { MethodNotAllowedError } from './errors';
import type { Env, ErrorCode } from './types';

export const SESSION_STORAGE_KEY = 'session';

export const nowSec = () => Math.floor(Date.now() / 1000);

export const assertPost = (request: Request) => {
	if (request.method !== 'POST') {
		throw new MethodNotAllowedError('Only POST is supported');
	}
};

export const parseJson = async <T>(request: Request): Promise<T> => {
	return (await request.json()) as T;
};

export const statusToErrorCode = (status: number): ErrorCode => {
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

export const getSessionStub = (sessionId: string, env: Env) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

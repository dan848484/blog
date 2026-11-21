import { MethodNotAllowedError } from './errors';
import type { Env } from './types';

export const SESSION_STORAGE_KEY = 'session';

export const nowSec = () => Math.floor(Date.now() / 1000);

export const validateMethod = (request: Request, expectedMethod: string) => {
	if (request.method !== expectedMethod) {
		return new MethodNotAllowedError(`Only ${expectedMethod} is supported`, 'method_not_allowed');
	}

	return null;
};

export const validatePostMethod = (request: Request) => {
	return validateMethod(request, 'POST');
};

export const parseJson = async <T>(request: Request): Promise<T> => {
	return (await request.json()) as T;
};

export const parseJsonString = <T>(rawBody: string): T => {
	return JSON.parse(rawBody) as T;
};

export const getSessionStub = (sessionId: string, env: Env) => {
	const id = env.SESSIONS.idFromName(sessionId);
	return env.SESSIONS.get(id);
};

export const getReplayGuardStub = (key: string, env: Env) => {
	const id = env.REPLAY_GUARD.idFromName(key);
	return env.REPLAY_GUARD.get(id);
};

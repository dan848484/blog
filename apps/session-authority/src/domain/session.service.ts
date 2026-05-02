import { BadRequestError, NotFoundError, UnauthorizedError } from '../errors';
import type { SessionRecord } from '../types';
import { nowSec } from '../utils';

export interface SessionStorageTransaction {
	put(record: SessionRecord): Promise<void>;
	setAlarm(scheduledTimeMs: number): Promise<void>;
}

export interface SessionStorage {
	get(): Promise<SessionRecord | undefined>;
	put(record: SessionRecord): Promise<void>;
	delete(): Promise<void>;
	deleteAlarm(): Promise<void>;
	transaction<T>(callback: (txn: SessionStorageTransaction) => Promise<T>): Promise<T>;
}

export const createSession = async (storage: SessionStorage, userId: string, ttlSec: number) => {
	if (!userId || typeof userId !== 'string') {
		throw new BadRequestError('userId is required', 'user_id_required');
	}
	if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
		throw new BadRequestError('ttlSec must be a positive number', 'ttl_sec_invalid');
	}

	const createdAt = nowSec();
	const exp = createdAt + Math.floor(ttlSec);
	const record: SessionRecord = {
		userId,
		exp,
		revoked: false,
		createdAt,
	};

	await storage.transaction(async (txn) => {
		await txn.put(record);
		await txn.setAlarm(exp * 1000);
	});

	return {
		userId: record.userId,
		exp: record.exp,
	};
};

export const validateSession = async (storage: SessionStorage) => {
	const record = await storage.get();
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
	await storage.put(updated);

	return {
		userId: record.userId,
		exp: record.exp,
	};
};

export const revokeSession = async (storage: SessionStorage) => {
	const record = await storage.get();
	if (!record) {
		throw new NotFoundError('Session not found', 'session_not_found');
	}

	const updated: SessionRecord = {
		...record,
		revoked: true,
		revokedAt: nowSec(),
	};
	await storage.put(updated);
};

export const deleteSession = async (storage: SessionStorage) => {
	await storage.delete();
	await storage.deleteAlarm();
};

export const getDebugSession = async (storage: SessionStorage) => {
	const record = await storage.get();
	if (!record) {
		throw new NotFoundError('Session not found', 'session_not_found');
	}

	return record;
};

export const expireSessionIfNeeded = async (storage: SessionStorage) => {
	const record = await storage.get();
	if (!record) {
		return;
	}
	if (record.exp > nowSec()) {
		return;
	}

	await storage.delete();
	await storage.deleteAlarm();
};

import { DurableObject } from 'cloudflare:workers';

import { jsonHeaders } from './handlers/shared';
import type { Env } from './types';

// One instance guards exactly one (clientId + nonce) pair. It records that the
// nonce has been used and rejects any further attempt until the request's own
// timestamp tolerance window would have made it invalid anyway, at which point the
// alarm clears the record so storage doesn't grow unbounded.
const CLAIMED_AT_STORAGE_KEY = 'claimedAt';

interface ClaimNonceInput {
	// Unix ms after which a request with this nonce could no longer pass the timestamp
	// tolerance check anyway, so the record is safe to forget.
	expMs: number;
}

export class ReplayGuardDO extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
	}

	async alarm(): Promise<void> {
		await this.ctx.storage.deleteAll();
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (request.method !== 'POST' || url.pathname !== '/claim') {
			return new Response(null, { status: 404 });
		}

		const body = await request.json<ClaimNonceInput>();

		const alreadyClaimed = await this.ctx.storage.get<number>(CLAIMED_AT_STORAGE_KEY);
		if (alreadyClaimed !== undefined) {
			return new Response(
				JSON.stringify({ error: { errorType: 'auth_replayed_request', message: 'Nonce already used' } }, null, 2),
				{ status: 409, headers: jsonHeaders },
			);
		}

		await this.ctx.storage.put(CLAIMED_AT_STORAGE_KEY, Date.now());
		// Alarms scheduled in the past run as soon as possible, so this is safe even
		// if expMs has already elapsed by the time this request is processed.
		await this.ctx.storage.setAlarm(body.expMs);

		return new Response(JSON.stringify({ data: { claimed: true } }, null, 2), {
			status: 201,
			headers: jsonHeaders,
		});
	}
}

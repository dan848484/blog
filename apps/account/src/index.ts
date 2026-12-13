import type { AccountResult, AccountRpc } from '@blog/contracts/account';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { fail } from './accounts/account';
import {
	checkUsable,
	getAccountByIdentity,
	getAccountSummaries,
	recordLogin,
	registerAccount,
	softDeleteAccount,
	updateAccountDisplayName,
} from './accounts/account.service';

// The caller name comes from `props` in the caller's Service Binding.
export type CallerProps = { caller?: string };

// Per-method allow-list.
const ALLOWED_CALLERS: Record<keyof AccountRpc, readonly string[]> = {
	getByIdentity: ['blog'],
	register: ['blog'],
	updateDisplayName: ['blog'],
	delete: ['blog'],
	recordLogin: ['session-authority'],
	checkUsable: ['session-authority'],
	getAccountSummaries: ['reactions'],
};

const MAX_SUMMARY_IDS = 100;

const isNonBlank = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

// An invalid list is reduced to one invalid argument, so `guarded` rejects it.
const summaryArgs = (accountIds: unknown): unknown[] =>
	Array.isArray(accountIds) && accountIds.length <= MAX_SUMMARY_IDS ? accountIds : [null];

// Checks the caller and the arguments, then runs the call. Expected failures come back as values.
// An unexpected error is logged here (never with the arguments) and rethrown, so the caller sees a rejected promise.
const guarded = async <T>(
	props: CallerProps | undefined,
	method: keyof AccountRpc,
	args: unknown[],
	run: () => Promise<AccountResult<T>>,
): Promise<AccountResult<T>> => {
	const caller = props?.caller ?? 'unknown';
	if (!ALLOWED_CALLERS[method].includes(caller)) {
		console.warn('Account RPC rejected', { caller, method, code: 'caller_not_allowed' });
		return fail('caller_not_allowed', 'Caller is not allowed');
	}
	if (!args.every(isNonBlank)) {
		return fail('invalid_argument', 'Arguments must be non-empty strings');
	}
	try {
		return await run();
	} catch (error) {
		console.error({ caller, method }, error);
		throw error;
	}
};

export class Accounts extends WorkerEntrypoint<Env, CallerProps> implements AccountRpc {
	getByIdentity(provider: string, providerUserId: string) {
		return guarded(this.ctx.props, 'getByIdentity', [provider, providerUserId], () => getAccountByIdentity(this.env.ACCOUNTS_DB, provider, providerUserId));
	}

	register(provider: string, providerUserId: string) {
		return guarded(this.ctx.props, 'register', [provider, providerUserId], () =>
			registerAccount(this.env.ACCOUNTS_DB, provider.trim(), providerUserId.trim()),
		);
	}

	updateDisplayName(accountId: string, displayName: string) {
		return guarded(this.ctx.props, 'updateDisplayName', [accountId, displayName], () =>
			updateAccountDisplayName(this.env.ACCOUNTS_DB, accountId, displayName),
		);
	}

	delete(accountId: string) {
		return guarded(this.ctx.props, 'delete', [accountId], () => softDeleteAccount(this.env.ACCOUNTS_DB, accountId));
	}

	recordLogin(accountId: string) {
		return guarded(this.ctx.props, 'recordLogin', [accountId], () => recordLogin(this.env.ACCOUNTS_DB, accountId));
	}

	checkUsable(accountId: string) {
		return guarded(this.ctx.props, 'checkUsable', [accountId], () => checkUsable(this.env.ACCOUNTS_DB, accountId));
	}

	getAccountSummaries(accountIds: string[]) {
		return guarded(this.ctx.props, 'getAccountSummaries', summaryArgs(accountIds), () => getAccountSummaries(this.env.ACCOUNTS_DB, accountIds));
	}
}

// No public HTTP API: the Worker is reached only through Service Bindings.
export default {
	fetch() {
		return new Response('Not Found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;

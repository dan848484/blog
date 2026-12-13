import { WorkerEntrypoint } from 'cloudflare:workers';

// Stand-in for the account Worker in the integration tests (auxiliary Workers must be plain JavaScript).
// It keeps no state and answers `getAccountSummaries` by the prefix of the accountId. The real behavior is tested in apps/account.
//   active-      state active, displayName "Name of <accountId>"
//   onboarding-  state onboarding, no name
//   suspended-   state suspended, displayName "Name of <accountId>"
//   deleted-     state deleted, no name
//   missing-     omitted from the answer (unknown account)
//   throw-       the call throws
//   fail-        the call returns { ok: false }
const STATES = ['active', 'onboarding', 'suspended', 'deleted'];

const summaryOf = (accountId) => {
	const state = STATES.find((candidate) => accountId.startsWith(`${candidate}-`));
	if (!state) {
		return null;
	}
	const hasName = state === 'active' || state === 'suspended';
	return { accountId, state, displayName: hasName ? `Name of ${accountId}` : null };
};

export class Accounts extends WorkerEntrypoint {
	async getAccountSummaries(accountIds) {
		if (accountIds.length > 100) {
			return { ok: false, error: { code: 'invalid_argument', message: 'too many ids' } };
		}
		if (accountIds.some((accountId) => accountId.startsWith('throw-'))) {
			throw new Error('forced account Worker failure');
		}
		if (accountIds.some((accountId) => accountId.startsWith('fail-'))) {
			return { ok: false, error: { code: 'caller_not_allowed', message: 'forced failure' } };
		}
		return { ok: true, value: { accounts: accountIds.map(summaryOf).filter(Boolean) } };
	}
}

export default {
	fetch() {
		return new Response('Not Found', { status: 404 });
	},
};

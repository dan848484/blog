import { WorkerEntrypoint } from 'cloudflare:workers';

// Stand-in for the account Worker in the integration tests (auxiliary Workers must be plain JavaScript).
// It keeps no state and answers by the prefix of the accountId. The real behavior is tested in apps/account.
//   missing-     recordLogin / checkUsable: account_not_found
//   deleted-     recordLogin / checkUsable: account_unavailable
//   gone-later-  recordLogin: ok, checkUsable: account_unavailable (the account was deleted after login)
//   throw-       both throw
//   anything else: ok
const ok = { ok: true, value: null };
const fail = (code) => ({ ok: false, error: { code, message: code } });

const answer = (accountId, method) => {
	if (accountId.startsWith('throw-')) {
		throw new Error('forced account Worker failure');
	}
	if (accountId.startsWith('missing-')) {
		return fail('account_not_found');
	}
	if (accountId.startsWith('deleted-')) {
		return fail('account_unavailable');
	}
	if (accountId.startsWith('gone-later-') && method === 'checkUsable') {
		return fail('account_unavailable');
	}
	return ok;
};

export class Accounts extends WorkerEntrypoint {
	async recordLogin(accountId) {
		return answer(accountId, 'recordLogin');
	}

	async checkUsable(accountId) {
		return answer(accountId, 'checkUsable');
	}
}

export default {
	fetch() {
		return new Response('Not Found', { status: 404 });
	},
};

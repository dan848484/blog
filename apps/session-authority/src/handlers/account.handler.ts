import {
	hardDeleteAccount,
	getAccountByIdentity,
	listAccounts,
	registerAccount,
	softDeleteAccount,
	updateAccountDisplayName,
	type ListAccountsFilters,
} from '../domain/accounts.service';
import { BadRequestError } from '../errors';
import {
	type AccountListSort,
	type AccountState,
	type DeleteAccountResponse,
	type Env,
	type GetAccountResponse,
	type HardDeleteAccountResponse,
	type ListAccountsResponse,
	type RegisterAccountInput,
	type RegisterAccountResponse,
	type RouteParams,
	type UpdateAccountInput,
	type UpdateAccountResponse,
} from '../types';
import { parseJsonString } from '../utils';
import { jsonHeaders } from './shared';

const accountStates = new Set<AccountState>(['onboarding', 'active', 'suspended', 'deleted']);
const accountListSorts = new Set<AccountListSort>(['created_desc', 'created_asc', 'last_login_desc', 'last_login_asc']);
const defaultAccountListLimit = 50;
const maxAccountListLimit = 200;

const getRequiredAccountId = (params: RouteParams) => {
	if (!params.accountId || params.accountId.trim().length === 0) {
		throw new BadRequestError('accountId is required', 'account_id_required');
	}

	return params.accountId;
};

const parseAccountListLimit = (rawLimit: string | null) => {
	if (rawLimit === null) {
		return defaultAccountListLimit;
	}

	if (!/^\d+$/.test(rawLimit)) {
		throw new BadRequestError('Invalid account list query', 'account_list_query_invalid');
	}

	const limit = Number(rawLimit);
	if (!Number.isSafeInteger(limit) || limit <= 0 || limit > maxAccountListLimit) {
		throw new BadRequestError('Invalid account list query', 'account_list_query_invalid');
	}

	return limit;
};

const parseAccountListSort = (rawSort: string | null) => {
	if (rawSort === null) {
		return 'created_desc' satisfies AccountListSort;
	}

	if (!accountListSorts.has(rawSort as AccountListSort)) {
		throw new BadRequestError('Invalid account list query', 'account_list_query_invalid');
	}

	return rawSort as AccountListSort;
};

const parseAccountListState = (rawState: string | null) => {
	if (rawState === null || rawState.trim().length === 0) {
		return undefined;
	}

	if (!accountStates.has(rawState as AccountState)) {
		throw new BadRequestError('Invalid account list query', 'account_list_query_invalid');
	}

	return rawState as AccountState;
};

const parseAccountListFilters = (searchParams: URLSearchParams): ListAccountsFilters => {
	const provider = searchParams.get('provider')?.trim();
	const q = searchParams.get('q')?.trim();

	return {
		provider: provider && provider.length > 0 ? provider : undefined,
		state: parseAccountListState(searchParams.get('state')),
		q: q && q.length > 0 ? q : undefined,
	};
};

export const getAccountHandler = async (_request: Request, env: Env, _rawBody: string, params: RouteParams) => {
	if (!params.provider || params.provider.trim().length === 0) {
		throw new BadRequestError('provider is required', 'provider_required');
	}
	if (!params.providerUserId || params.providerUserId.trim().length === 0) {
		throw new BadRequestError('provider_user_id is required', 'provider_user_id_required');
	}

	const account = await getAccountByIdentity(env, params.provider, params.providerUserId);
	return new Response(JSON.stringify({ data: { account } } satisfies GetAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

export const createAccountHandler = async (_request: Request, env: Env, rawBody: string, _params: RouteParams) => {
	const body = parseJsonString<RegisterAccountInput>(rawBody);
	if (!body?.provider || typeof body.provider !== 'string' || body.provider.trim().length === 0) {
		throw new BadRequestError('provider is required', 'provider_required');
	}
	if (!body?.provider_user_id || typeof body.provider_user_id !== 'string' || body.provider_user_id.trim().length === 0) {
		throw new BadRequestError('provider_user_id is required', 'provider_user_id_required');
	}

	const account = await registerAccount(env, body.provider.trim(), body.provider_user_id.trim());
	return new Response(JSON.stringify({ data: { account } } satisfies RegisterAccountResponse, null, 2), {
		status: 201,
		headers: jsonHeaders,
	});
};

export const updateAccountHandler = async (_request: Request, env: Env, rawBody: string, params: RouteParams) => {
	const accountId = getRequiredAccountId(params);

	const body = parseJsonString<UpdateAccountInput>(rawBody);
	if (!body?.display_name || typeof body.display_name !== 'string' || body.display_name.trim().length === 0) {
		throw new BadRequestError('display_name is required', 'display_name_required');
	}

	const account = await updateAccountDisplayName(env, accountId, body.display_name);
	return new Response(JSON.stringify({ data: { account } } satisfies UpdateAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

export const deleteAccountHandler = async (_request: Request, env: Env, _rawBody: string, params: RouteParams) => {
	const accountId = getRequiredAccountId(params);

	await softDeleteAccount(env, accountId);
	return new Response(JSON.stringify({ data: {} } satisfies DeleteAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

export const listAccountsHandler = async (request: Request, env: Env, _rawBody: string, _params: RouteParams) => {
	const url = new URL(request.url);
	const filters = parseAccountListFilters(url.searchParams);
	const limit = parseAccountListLimit(url.searchParams.get('n'));
	const sort = parseAccountListSort(url.searchParams.get('sort'));

	const accounts = await listAccounts(env, filters, limit, sort);
	return new Response(JSON.stringify({ data: { accounts } } satisfies ListAccountsResponse, null, 2), {
		headers: jsonHeaders,
	});
};

export const hardDeleteAccountHandler = async (_request: Request, env: Env, _rawBody: string, params: RouteParams) => {
	const accountId = getRequiredAccountId(params);

	await hardDeleteAccount(env, accountId);
	return new Response(JSON.stringify({ data: {} } satisfies HardDeleteAccountResponse, null, 2), {
		headers: jsonHeaders,
	});
};

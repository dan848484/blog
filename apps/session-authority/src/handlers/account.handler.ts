import { getAccountByIdentity, registerAccount, softDeleteAccount, updateAccountDisplayName } from '../domain/accounts.service';
import { BadRequestError } from '../errors';
import {
	type DeleteAccountResponse,
	type Env,
	type GetAccountResponse,
	type RegisterAccountInput,
	type RegisterAccountResponse,
	type RouteParams,
	type UpdateAccountInput,
	type UpdateAccountResponse,
} from '../types';
import { parseJsonString } from '../utils';
import { jsonHeaders } from './shared';

const getRequiredAccountId = (params: RouteParams) => {
	if (!params.accountId || params.accountId.trim().length === 0) {
		throw new BadRequestError('accountId is required', 'account_id_required');
	}

	return params.accountId;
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

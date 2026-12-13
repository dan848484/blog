import type { AccountRpc, AccountSummary } from '@blog/contracts/account';
import type { BlockReactions, Participant, ReactionsErrorCode, ReactionsResult, ViewerState } from '@blog/contracts/reactions';
import { findLatestManifest } from '../blocks/blocks.repo';
import { canReact, groupReactions, isValidEmoji, MAX_EMOJI_PER_ACCOUNT_PER_BLOCK, type GroupedReaction, type ReactionRow } from './reactions';
import {
	deleteReaction,
	findActiveBlockByKey,
	findArticleReactions,
	findBlockReactions,
	insertReactionUnderLimit,
	reactionExists,
} from './reactions.repo';

export type ReactionsDeps = {
	db: D1Database;
	accounts: Pick<AccountRpc, 'getAccountSummaries'>;
	// Absent when the Workers Rate Limiting binding is not configured: writes are then not rate limited.
	writeLimiter?: { limit(options: { key: string }): Promise<{ success: boolean }> };
	now: () => string;
};

// `getAccountSummaries` takes at most 100 IDs per call.
const SUMMARIES_PER_CALL = 100;

const fail = (code: ReactionsErrorCode): ReactionsResult<never> => ({ ok: false, error: { code } });

type Summaries = Map<string, AccountSummary> | null;

// Looks the accounts up, or returns null when the account service cannot answer (counts are still shown without names).
const lookupAccounts = async (accounts: ReactionsDeps['accounts'], accountIds: string[]): Promise<Summaries> => {
	const summaries = new Map<string, AccountSummary>();
	try {
		for (let start = 0; start < accountIds.length; start += SUMMARIES_PER_CALL) {
			const result = await accounts.getAccountSummaries(accountIds.slice(start, start + SUMMARIES_PER_CALL));
			if (!result.ok) {
				console.error('getAccountSummaries failed', { code: result.error.code });
				return null;
			}
			for (const account of result.value.accounts) {
				summaries.set(account.accountId, account);
			}
		}
	} catch (error) {
		console.error('getAccountSummaries threw', error);
		return null;
	}
	return summaries;
};

// An account that is unknown, hard-deleted or soft-deleted is shown the same way.
const toParticipant = (accountId: string, summaries: Summaries): Participant => {
	if (!summaries) {
		return { accountId, displayName: null, status: 'unavailable' };
	}
	const summary = summaries.get(accountId);
	if (!summary || summary.state === 'deleted') {
		return { accountId, displayName: null, status: 'deleted' };
	}
	return { accountId, displayName: summary.displayName, status: 'active' };
};

const toViewerState = (viewerAccountId: string | null, summaries: Summaries): ViewerState => {
	if (viewerAccountId === null) {
		return 'anonymous';
	}
	if (!summaries) {
		return 'unknown';
	}
	// An unknown account cannot react either, so it is treated like a deleted one.
	return summaries.get(viewerAccountId)?.state ?? 'deleted';
};

type GroupedBlock = { blockKey: string; groups: GroupedReaction[] };

// Adds names and states to grouped blocks. One account lookup covers the participants that are shown and the viewer.
const present = async (deps: ReactionsDeps, grouped: GroupedBlock[], viewerAccountId: string | null) => {
	const wantedAccountIds = new Set(grouped.flatMap((block) => block.groups.flatMap((group) => group.participantAccountIds)));
	if (viewerAccountId !== null) {
		wantedAccountIds.add(viewerAccountId);
	}
	const summaries = wantedAccountIds.size > 0 ? await lookupAccounts(deps.accounts, [...wantedAccountIds]) : new Map<string, AccountSummary>();

	const blocks: BlockReactions[] = grouped.map((block) => ({
		blockKey: block.blockKey,
		groups: block.groups.map(({ participantAccountIds, ...group }) => ({
			...group,
			participants: participantAccountIds.map((accountId) => toParticipant(accountId, summaries)),
		})),
	}));
	return { blocks, viewerState: toViewerState(viewerAccountId, summaries) };
};

export const getArticleReactions = async (
	deps: ReactionsDeps,
	articleId: string,
	manifestHash: string,
	viewerAccountId: string | null,
): Promise<ReactionsResult<{ blocks: BlockReactions[]; viewer: { state: ViewerState } }>> => {
	const manifest = await findLatestManifest(deps.db, articleId);
	if (manifest?.manifest_hash !== manifestHash) {
		return fail('manifest_required');
	}

	// Rows come in article order, so the blocks keep it.
	const rowsByBlock = new Map<string, { blockKey: string; rows: ReactionRow[] }>();
	for (const row of await findArticleReactions(deps.db, articleId)) {
		let block = rowsByBlock.get(row.block_id);
		if (!block) {
			block = { blockKey: row.current_key, rows: [] };
			rowsByBlock.set(row.block_id, block);
		}
		block.rows.push({ accountId: row.account_id, emoji: row.emoji, createdAt: row.created_at });
	}
	const grouped = [...rowsByBlock.values()].map((block) => ({ blockKey: block.blockKey, groups: groupReactions(block.rows, viewerAccountId) }));

	const { blocks, viewerState } = await present(deps, grouped, viewerAccountId);
	return { ok: true, value: { blocks, viewer: { state: viewerState } } };
};

type WriteTarget = { blockId: string; blockKey: string };

// The checks every write goes through, in order: the emoji, the rate limit, the account, the block.
const checkWrite = async (
	deps: ReactionsDeps,
	articleId: string,
	blockKey: string,
	accountId: string,
	emoji: string,
): Promise<ReactionsResult<WriteTarget>> => {
	if (!isValidEmoji(emoji)) {
		return fail('invalid_emoji');
	}
	if (deps.writeLimiter && !(await deps.writeLimiter.limit({ key: accountId })).success) {
		return fail('rate_limited');
	}

	// Fail closed: when the account service cannot answer, nobody writes.
	const summaries = await lookupAccounts(deps.accounts, [accountId]);
	if (!summaries) {
		return fail('accounts_unavailable');
	}
	const account = summaries.get(accountId);
	if (!account || !canReact(account.state)) {
		return fail('account_not_active');
	}

	const block = await findActiveBlockByKey(deps.db, articleId, blockKey);
	if (!block) {
		return fail('block_not_found');
	}
	return { ok: true, value: { blockId: block.block_id, blockKey: block.current_key } };
};

// The block as it is after a write, so that the browser can reconcile.
const blockAfterWrite = async (deps: ReactionsDeps, target: WriteTarget, accountId: string): Promise<ReactionsResult<BlockReactions>> => {
	const rows = (await findBlockReactions(deps.db, target.blockId)).map((row) => ({ accountId: row.account_id, emoji: row.emoji, createdAt: row.created_at }));
	const { blocks } = await present(deps, [{ blockKey: target.blockKey, groups: groupReactions(rows, accountId) }], accountId);
	return { ok: true, value: blocks[0] };
};

// Adding an emoji the account already put on the block succeeds and changes nothing.
export const addReaction = async (
	deps: ReactionsDeps,
	articleId: string,
	blockKey: string,
	accountId: string,
	emoji: string,
): Promise<ReactionsResult<BlockReactions>> => {
	const checked = await checkWrite(deps, articleId, blockKey, accountId, emoji);
	if (!checked.ok) {
		return checked;
	}
	const target = checked.value;

	const inserted = await insertReactionUnderLimit(deps.db, target.blockId, accountId, emoji, deps.now(), MAX_EMOJI_PER_ACCOUNT_PER_BLOCK);
	if (!inserted && !(await reactionExists(deps.db, target.blockId, accountId, emoji))) {
		return fail('emoji_limit_reached');
	}
	return await blockAfterWrite(deps, target, accountId);
};

// Removing an emoji the account did not put on the block succeeds and changes nothing.
export const removeReaction = async (
	deps: ReactionsDeps,
	articleId: string,
	blockKey: string,
	accountId: string,
	emoji: string,
): Promise<ReactionsResult<BlockReactions>> => {
	const checked = await checkWrite(deps, articleId, blockKey, accountId, emoji);
	if (!checked.ok) {
		return checked;
	}
	await deleteReaction(deps.db, checked.value.blockId, accountId, emoji);
	return await blockAfterWrite(deps, checked.value, accountId);
};

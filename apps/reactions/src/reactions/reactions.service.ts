import type { AccountRpc, AccountSummary } from '@blog/contracts/account';
import type { BlockReactions, Participant, ReactionsResult, ViewerState } from '@blog/contracts/reactions';
import { findLatestManifest } from '../blocks/blocks.repo';
import { groupReactions } from './reactions';
import { findArticleReactions } from './reactions.repo';

export type ReactionsDeps = {
	db: D1Database;
	accounts: Pick<AccountRpc, 'getAccountSummaries'>;
};

// `getAccountSummaries` takes at most 100 IDs per call.
const SUMMARIES_PER_CALL = 100;

// Looks the accounts up, or returns null when the account service cannot answer (counts are still shown without names).
const lookupAccounts = async (accounts: ReactionsDeps['accounts'], accountIds: string[]): Promise<Map<string, AccountSummary> | null> => {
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
const toParticipant = (accountId: string, summaries: Map<string, AccountSummary> | null): Participant => {
	if (!summaries) {
		return { accountId, displayName: null, status: 'unavailable' };
	}
	const summary = summaries.get(accountId);
	if (!summary || summary.state === 'deleted') {
		return { accountId, displayName: null, status: 'deleted' };
	}
	return { accountId, displayName: summary.displayName, status: 'active' };
};

const toViewerState = (viewerAccountId: string | null, summaries: Map<string, AccountSummary> | null): ViewerState => {
	if (viewerAccountId === null) {
		return 'anonymous';
	}
	if (!summaries) {
		return 'unknown';
	}
	// An unknown account cannot react either, so it is treated like a deleted one.
	return summaries.get(viewerAccountId)?.state ?? 'deleted';
};

export const getArticleReactions = async (
	deps: ReactionsDeps,
	articleId: string,
	manifestHash: string,
	viewerAccountId: string | null,
): Promise<ReactionsResult<{ blocks: BlockReactions[]; viewer: { state: ViewerState } }>> => {
	const manifest = await findLatestManifest(deps.db, articleId);
	if (manifest?.manifest_hash !== manifestHash) {
		return { ok: false, error: { code: 'manifest_required' } };
	}

	// Rows come in article order, so the blocks keep it.
	const rowsByBlock = new Map<string, { blockKey: string; rows: { accountId: string; emoji: string; createdAt: string }[] }>();
	for (const row of await findArticleReactions(deps.db, articleId)) {
		let block = rowsByBlock.get(row.block_id);
		if (!block) {
			block = { blockKey: row.current_key, rows: [] };
			rowsByBlock.set(row.block_id, block);
		}
		block.rows.push({ accountId: row.account_id, emoji: row.emoji, createdAt: row.created_at });
	}
	const grouped = [...rowsByBlock.values()].map((block) => ({ blockKey: block.blockKey, groups: groupReactions(block.rows, viewerAccountId) }));

	// One lookup for the participants that are shown and the viewer.
	const wantedAccountIds = new Set(grouped.flatMap((block) => block.groups.flatMap((group) => group.participantAccountIds)));
	if (viewerAccountId !== null) {
		wantedAccountIds.add(viewerAccountId);
	}
	const summaries = wantedAccountIds.size > 0 ? await lookupAccounts(deps.accounts, [...wantedAccountIds]) : new Map<string, AccountSummary>();

	const blocks = grouped.map((block) => ({
		blockKey: block.blockKey,
		groups: block.groups.map(({ participantAccountIds, ...group }) => ({
			...group,
			participants: participantAccountIds.map((accountId) => toParticipant(accountId, summaries)),
		})),
	}));
	return { ok: true, value: { blocks, viewer: { state: toViewerState(viewerAccountId, summaries) } } };
};

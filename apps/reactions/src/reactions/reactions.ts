import type { AccountState } from '@blog/contracts/account';

export const MAX_EMOJI_PER_ACCOUNT_PER_BLOCK = 5;
export const MAX_PARTICIPANTS_PER_GROUP = 3;

// Exactly one emoji sequence (flags, skin tones and ZWJ sequences included). Values starting with ':' are
// reserved for custom emoji and never match.
const SINGLE_EMOJI = /^\p{RGI_Emoji}$/v;

export const isValidEmoji = (value: unknown): value is string => typeof value === 'string' && value.length <= 32 && SINGLE_EMOJI.test(value);

// Only active accounts may react: onboarding (no display name yet), suspended and deleted accounts may not.
export const canReact = (state: AccountState) => state === 'active';

export type ReactionRow = { accountId: string; emoji: string; createdAt: string };

export type GroupedReaction = {
	emoji: string;
	count: number;
	reactedByViewer: boolean;
	// The first accounts to use this emoji, oldest first.
	participantAccountIds: string[];
};

// Groups one block's reactions by emoji. Groups are ordered by the time of their first reaction.
export const groupReactions = (rows: ReactionRow[], viewerAccountId: string | null): GroupedReaction[] => {
	const sorted = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.accountId.localeCompare(b.accountId));
	const groups = new Map<string, GroupedReaction>();
	for (const row of sorted) {
		let group = groups.get(row.emoji);
		if (!group) {
			group = { emoji: row.emoji, count: 0, reactedByViewer: false, participantAccountIds: [] };
			groups.set(row.emoji, group);
		}
		group.count++;
		if (row.accountId === viewerAccountId) {
			group.reactedByViewer = true;
		}
		if (group.participantAccountIds.length < MAX_PARTICIPANTS_PER_GROUP) {
			group.participantAccountIds.push(row.accountId);
		}
	}
	return [...groups.values()];
};

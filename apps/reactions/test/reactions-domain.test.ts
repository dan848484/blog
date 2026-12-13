import { describe, expect, it } from 'vitest';
import { canReact, groupReactions, isValidEmoji } from '../src/reactions/reactions';

describe('isValidEmoji', () => {
	it.each([
		['a simple emoji', '👍'],
		['an emoji with a variation selector', '❤️'],
		['a ZWJ sequence', '👨‍👩‍👧'],
		['a flag', '🇯🇵'],
		['a skin tone', '👍🏽'],
	])('accepts %s', (_name, value) => {
		expect(isValidEmoji(value)).toBe(true);
	});

	it.each([
		['two emoji', '👍👍'],
		['plain text', 'a'],
		['an empty string', ''],
		['a custom emoji name', ':dan-wave:'],
		['an emoji with text', '👍a'],
	])('rejects %s', (_name, value) => {
		expect(isValidEmoji(value)).toBe(false);
	});

	it('rejects a value that is not a string', () => {
		expect(isValidEmoji(1)).toBe(false);
		expect(isValidEmoji(null)).toBe(false);
	});
});

describe('canReact', () => {
	it('allows only active accounts', () => {
		expect(canReact('active')).toBe(true);
		expect(canReact('onboarding')).toBe(false);
		expect(canReact('suspended')).toBe(false);
		expect(canReact('deleted')).toBe(false);
	});
});

describe('groupReactions', () => {
	const rows = [
		{ accountId: 'a1', emoji: '👍', createdAt: '2026-12-14T00:00:01Z' },
		{ accountId: 'a2', emoji: '🎉', createdAt: '2026-12-14T00:00:02Z' },
		{ accountId: 'a3', emoji: '👍', createdAt: '2026-12-14T00:00:03Z' },
		{ accountId: 'a4', emoji: '👍', createdAt: '2026-12-14T00:00:04Z' },
		{ accountId: 'a5', emoji: '👍', createdAt: '2026-12-14T00:00:05Z' },
	];

	it('counts per emoji, keeps the first three participants and flags the viewer', () => {
		const groups = groupReactions(rows, 'a5');
		expect(groups.map((group) => [group.emoji, group.count])).toEqual([
			['👍', 4],
			['🎉', 1],
		]);
		expect(groups[0].participantAccountIds).toEqual(['a1', 'a3', 'a4']);
		// The viewer reacted, even though they are not among the first three.
		expect(groups[0].reactedByViewer).toBe(true);
		expect(groups[1].reactedByViewer).toBe(false);
	});

	it('marks nothing as the viewer\'s when nobody is signed in', () => {
		expect(groupReactions(rows, null).every((group) => !group.reactedByViewer)).toBe(true);
		expect(groupReactions([], null)).toEqual([]);
	});
});

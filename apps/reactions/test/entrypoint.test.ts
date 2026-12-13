import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('Reactions Worker', () => {
	it('has no public HTTP surface', async () => {
		const response = await SELF.fetch('https://reactions.invalid/anything');
		expect(response.status).toBe(404);
	});
});

import { describe, expect, it } from 'vitest';
import { alignManifest, type BlockKind, type ManifestBlock, type StoredBlock } from '../src/blocks/blocks';

const stored = (...entries: [string, BlockKind?][]): StoredBlock[] =>
	entries.map(([key, kind = 'paragraph']) => ({ key, kind, blockId: `id-${key}` }));
const manifest = (...entries: [string, BlockKind?][]): ManifestBlock[] => entries.map(([key, kind = 'paragraph']) => ({ key, kind }));

const counter = () => {
	let next = 0;
	return () => `new-${++next}`;
};

describe('alignManifest', () => {
	it('keeps every block_id when the manifest is unchanged', () => {
		const result = alignManifest(stored(['a'], ['b'], ['c']), manifest(['a'], ['b'], ['c']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'id-b', 'id-c']);
		expect(result.blocks.map((block) => block.position)).toEqual([0, 1, 2]);
		expect(result.createdBlockIds).toEqual([]);
		expect(result.orphanedBlockIds).toEqual([]);
	});

	it('keeps the block_id of an edited block (same kind, same place)', () => {
		const result = alignManifest(stored(['a'], ['b'], ['c']), manifest(['a'], ['b2'], ['c']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'id-b', 'id-c']);
		expect(result.blocks[1].key).toBe('b2');
		expect(result.orphanedBlockIds).toEqual([]);
	});

	it('gives an inserted block a new block_id and keeps the others', () => {
		const result = alignManifest(stored(['a'], ['c']), manifest(['a'], ['b', 'heading'], ['c']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'new-1', 'id-c']);
		expect(result.createdBlockIds).toEqual(['new-1']);
		expect(result.orphanedBlockIds).toEqual([]);
	});

	it('orphans a removed block', () => {
		const result = alignManifest(stored(['a'], ['b'], ['c']), manifest(['a'], ['c']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'id-c']);
		expect(result.orphanedBlockIds).toEqual(['id-b']);
	});

	it('does not pair an edited block with a block of another kind', () => {
		const result = alignManifest(stored(['a'], ['img', 'image'], ['c']), manifest(['a'], ['text'], ['c']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'new-1', 'id-c']);
		expect(result.orphanedBlockIds).toEqual(['id-img']);
	});

	it('pairs edited blocks in order inside one gap', () => {
		const result = alignManifest(stored(['a'], ['b'], ['c'], ['d']), manifest(['a'], ['b2'], ['c2'], ['d']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['id-a', 'id-b', 'id-c', 'id-d']);
	});

	it('creates every block when there are no old blocks', () => {
		const result = alignManifest([], manifest(['a'], ['b']), counter());
		expect(result.blocks.map((block) => block.blockId)).toEqual(['new-1', 'new-2']);
		expect(result.orphanedBlockIds).toEqual([]);
	});
});

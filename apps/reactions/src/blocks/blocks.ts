export type BlockKind = 'paragraph' | 'heading' | 'list_item' | 'image' | 'carousel';

// A block as the blog's build lists it.
export type ManifestBlock = { key: string; kind: BlockKind };

// A block that is active in the article's current manifest.
export type StoredBlock = ManifestBlock & { blockId: string };

export type AlignedBlock = ManifestBlock & { blockId: string; position: number };

export type Alignment = {
	// The new manifest in order. Matched and paired blocks keep their block_id; the rest get a new one.
	blocks: AlignedBlock[];
	// Blocks of the new manifest that got a new block_id.
	createdBlockIds: string[];
	// Old blocks that no longer appear: their reactions stay stored but are not shown.
	orphanedBlockIds: string[];
};

// Longest common subsequence of the two key lists, as pairs of indexes (the technique `git diff` uses).
const commonKeyPairs = (oldBlocks: StoredBlock[], newBlocks: ManifestBlock[]): [number, number][] => {
	const n = oldBlocks.length;
	const m = newBlocks.length;
	// lengths[i][j] = LCS length of oldBlocks[i..] and newBlocks[j..].
	const lengths = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			lengths[i][j] = oldBlocks[i].key === newBlocks[j].key ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
		}
	}

	const pairs: [number, number][] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (oldBlocks[i].key === newBlocks[j].key) {
			pairs.push([i, j]);
			i++;
			j++;
		} else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
			i++;
		} else {
			j++;
		}
	}
	return pairs;
};

// Aligns the new manifest with the article's current blocks so that reactions follow the content:
// - blocks with the same key keep their block_id;
// - in each gap between matches, old and new blocks are paired in order, only when they have the same kind,
//   and a paired new block (an edit) inherits the old block_id;
// - the remaining new blocks get a new block_id and the remaining old blocks are orphaned.
export const alignManifest = (oldBlocks: StoredBlock[], newBlocks: ManifestBlock[], newBlockId: () => string): Alignment => {
	const blockIdByNewIndex = new Map<number, string>();
	const pairedOldIndexes = new Set<number>();

	// Sentinels close the last gap.
	const matches = [...commonKeyPairs(oldBlocks, newBlocks), [oldBlocks.length, newBlocks.length] as [number, number]];
	let oldStart = 0;
	let newStart = 0;
	for (const [oldMatch, newMatch] of matches) {
		let nextOld = oldStart;
		for (let newIndex = newStart; newIndex < newMatch; newIndex++) {
			let candidate = nextOld;
			while (candidate < oldMatch && oldBlocks[candidate].kind !== newBlocks[newIndex].kind) {
				candidate++;
			}
			if (candidate < oldMatch) {
				blockIdByNewIndex.set(newIndex, oldBlocks[candidate].blockId);
				pairedOldIndexes.add(candidate);
				nextOld = candidate + 1;
			}
		}
		if (oldMatch < oldBlocks.length) {
			blockIdByNewIndex.set(newMatch, oldBlocks[oldMatch].blockId);
			pairedOldIndexes.add(oldMatch);
		}
		oldStart = oldMatch + 1;
		newStart = newMatch + 1;
	}

	const createdBlockIds: string[] = [];
	const blocks = newBlocks.map((block, position) => {
		let blockId = blockIdByNewIndex.get(position);
		if (blockId === undefined) {
			blockId = newBlockId();
			createdBlockIds.push(blockId);
		}
		return { ...block, blockId, position };
	});
	const orphanedBlockIds = oldBlocks.filter((_, index) => !pairedOldIndexes.has(index)).map((block) => block.blockId);

	return { blocks, createdBlockIds, orphanedBlockIds };
};

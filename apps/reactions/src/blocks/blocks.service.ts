import { alignManifest, type ManifestBlock, type StoredBlock } from './blocks';
import {
	findActiveBlocks,
	findLatestManifest,
	findOrphanedBlockAliases,
	insertBlock,
	insertManifestVersion,
	updateBlockActive,
	updateBlockOrphaned,
	upsertBlockKey,
} from './blocks.repo';

export type BlocksDeps = {
	db: D1Database;
	newId: () => string;
	now: () => string;
};

// Registers an article's manifest and returns its version. Registering the current hash again is a no-op.
export const registerManifest = async (deps: BlocksDeps, articleId: string, manifestHash: string, blocks: ManifestBlock[]): Promise<number> => {
	const { db } = deps;
	const latest = await findLatestManifest(db, articleId);
	if (latest?.manifest_hash === manifestHash) {
		return latest.version;
	}
	const version = (latest?.version ?? 0) + 1;

	const storedBlocks: StoredBlock[] = (await findActiveBlocks(db, articleId)).map((row) => ({
		blockId: row.block_id,
		kind: row.kind,
		key: row.current_key,
	}));
	const alignment = alignManifest(storedBlocks, blocks, deps.newId);

	// A block that was removed earlier and comes back under a key it used to have gets its old block_id (and reactions) back.
	const orphanedBlockIdByKey = new Map((await findOrphanedBlockAliases(db, articleId)).map((alias) => [alias.block_key, alias.block_id]));
	const revivedBlockIds = new Set<string>();
	const created = new Set(alignment.createdBlockIds);
	const finalBlocks = alignment.blocks.map((block) => {
		const revivable = created.has(block.blockId) ? orphanedBlockIdByKey.get(block.key) : undefined;
		if (revivable === undefined || revivedBlockIds.has(revivable)) {
			return block;
		}
		revivedBlockIds.add(revivable);
		created.delete(block.blockId);
		return { ...block, blockId: revivable };
	});

	const now = deps.now();
	const statements = [
		// The first statement is the lock: a concurrent registration of the same version fails the whole batch.
		insertManifestVersion(db, articleId, version, manifestHash, now),
		...alignment.orphanedBlockIds.map((blockId) => updateBlockOrphaned(db, blockId, now)),
		...finalBlocks.map((block) =>
			created.has(block.blockId)
				? insertBlock(db, articleId, block.blockId, block.kind, block.position, block.key, now)
				: updateBlockActive(db, block.blockId, block.kind, block.position, block.key, now),
		),
		...finalBlocks.map((block) => upsertBlockKey(db, articleId, block.key, block.blockId)),
	];

	try {
		await db.batch(statements);
	} catch (error) {
		// Another reader registered the same version first. If that was this manifest, there is nothing left to do.
		const winner = await findLatestManifest(db, articleId);
		if (winner?.manifest_hash === manifestHash) {
			return winner.version;
		}
		throw error;
	}
	return version;
};

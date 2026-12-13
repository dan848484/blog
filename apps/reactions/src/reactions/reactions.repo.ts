export type ArticleReactionRow = {
	block_id: string;
	current_key: string;
	account_id: string;
	emoji: string;
	created_at: string;
};

// The reactions of the blocks that are in the article's current manifest, in article order.
export const findArticleReactions = async (db: D1Database, articleId: string) => {
	const result = await db
		.prepare(
			`SELECT reactable_blocks.block_id, reactable_blocks.current_key, reactions.account_id, reactions.emoji, reactions.created_at
			FROM reactable_blocks
			INNER JOIN reactions ON reactions.block_id = reactable_blocks.block_id
			WHERE reactable_blocks.article_id = ?
				AND reactable_blocks.status = 'active'
			ORDER BY reactable_blocks.position`,
		)
		.bind(articleId)
		.all<ArticleReactionRow>();
	return result.results;
};

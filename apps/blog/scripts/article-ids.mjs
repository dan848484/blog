// Every post has a permanent `id` (UUID v4) in its frontmatter. Reactions are stored under it, so it is written once
// and never changed; slugs can be renamed. The build fails when an id is missing, malformed or used twice.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Keep in sync with parseFrontmatter in app/blog/utils.ts.
const frontmatterRegex = /---\s*([\s\S]*?)\s*---/;

export const readArticleId = (raw) => {
  const block = frontmatterRegex.exec(raw)?.[1] ?? "";
  for (const line of block.trim().split("\n")) {
    const [key, ...valueParts] = line.split(": ");
    if (key.trim() === "id") {
      return valueParts.join(": ").trim().replace(/^['"](.*)['"]$/, "$1");
    }
  }
  return undefined;
};

// posts: { slug, raw }[]. Returns a map from slug to id, or throws listing every problem.
export const collectArticleIds = (posts) => {
  const problems = [];
  const slugById = new Map();
  const idBySlug = new Map();
  for (const { slug, raw } of posts) {
    const id = readArticleId(raw);
    if (id === undefined || id === "") {
      problems.push(`${slug}: frontmatter has no "id"`);
    } else if (!UUID_V4.test(id)) {
      problems.push(`${slug}: id "${id}" is not a UUID v4 (lower case)`);
    } else if (slugById.has(id)) {
      problems.push(`${slug}: id "${id}" is already used by ${slugById.get(id)}`);
    } else {
      slugById.set(id, slug);
      idBySlug.set(slug, id);
    }
  }
  if (problems.length > 0) {
    throw new Error(`Invalid article ids:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  }
  return idBySlug;
};

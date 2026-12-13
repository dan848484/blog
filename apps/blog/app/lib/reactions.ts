import "server-only";
import type { ManifestBlock, ReactionsErrorCode, ReactionsResult, ReactionsRpc } from "@blog/contracts/reactions";

// What the reaction routes need from an article's build-time manifest (app/blog/reaction-manifests.generated.ts).
export type ArticleManifest = { manifestHash: string; blocks: ManifestBlock[] };

// A response for a route: the HTTP status and a JSON body that never holds email, provider IDs, session IDs or internal IDs.
export type ReactionsApiResult = { status: number; body: unknown };

const isCloudflareWorkers = () => globalThis.navigator?.userAgent === "Cloudflare-Workers";

// `cloudflare:workers` only exists on Workers, so it is imported lazily and hidden from the bundler's static analysis.
// There is no HTTP fallback: outside Workers, or with the binding missing, the call fails loudly.
const getReactionsBinding = async (): Promise<ReactionsRpc> => {
  if (!isCloudflareWorkers()) {
    throw new Error("The reactions Worker is only reachable through a Service Binding on Cloudflare Workers");
  }

  const { env } = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "cloudflare:workers")) as {
    env: { REACTIONS?: ReactionsRpc };
  };
  if (!env.REACTIONS) {
    throw new Error("Missing Service Binding (REACTIONS) on Cloudflare Workers");
  }
  return env.REACTIONS;
};

const ERROR_STATUS: Record<ReactionsErrorCode, number> = {
  invalid_argument: 400,
  invalid_emoji: 400,
  block_not_found: 404,
  emoji_limit_reached: 409,
  account_not_active: 403,
  rate_limited: 429,
  accounts_unavailable: 503,
  // These two are our own bugs or misconfiguration, not the browser's mistake.
  caller_not_allowed: 503,
  manifest_required: 503,
};

const failure = (code: string, status: number): ReactionsApiResult => ({ status, body: { error: code } });

const failureOf = (code: ReactionsErrorCode) => failure(code, ERROR_STATUS[code]);

// Outages and bugs are thrown by the Worker: log them (never with account IDs) and answer 503.
const unavailable = (error: unknown): ReactionsApiResult => {
  console.error("Reactions call failed", error);
  return failure("reactions_unavailable", 503);
};

const NOT_SIGNED_IN = failure("not_signed_in", 401);
const ARTICLE_NOT_FOUND = failure("article_not_found", 404);

// Reactions of every block of the article. If the Worker does not know this build's manifest yet, the blog registers
// it and reads once more: the first reader after a deploy that changed the article pays for the registration.
export const getReactions = async (
  manifest: ArticleManifest | undefined,
  articleId: string,
  viewerAccountId: string | null,
): Promise<ReactionsApiResult> => {
  if (!manifest) {
    return ARTICLE_NOT_FOUND;
  }
  try {
    const reactions = await getReactionsBinding();
    let result = await reactions.getArticleReactions(articleId, manifest.manifestHash, viewerAccountId);
    if (!result.ok && result.error.code === "manifest_required") {
      const registered = await reactions.registerManifest(articleId, manifest.manifestHash, manifest.blocks);
      if (!registered.ok) {
        return failureOf(registered.error.code);
      }
      result = await reactions.getArticleReactions(articleId, manifest.manifestHash, viewerAccountId);
    }
    return result.ok ? { status: 200, body: result.value } : failureOf(result.error.code);
  } catch (error) {
    return unavailable(error);
  }
};

const writeReaction = async (
  write: "addReaction" | "removeReaction",
  manifest: ArticleManifest | undefined,
  articleId: string,
  blockKey: string,
  accountId: string | null,
  emoji: unknown,
): Promise<ReactionsApiResult> => {
  if (!manifest) {
    return ARTICLE_NOT_FOUND;
  }
  if (accountId === null) {
    return NOT_SIGNED_IN;
  }
  if (typeof emoji !== "string") {
    return failureOf("invalid_argument");
  }
  try {
    const reactions = await getReactionsBinding();
    const result: ReactionsResult<unknown> = await reactions[write](articleId, blockKey, accountId, emoji);
    return result.ok ? { status: 200, body: { block: result.value } } : failureOf(result.error.code);
  } catch (error) {
    return unavailable(error);
  }
};

// The account ID comes from the session the caller validated, never from the browser.
export const putReaction = (
  manifest: ArticleManifest | undefined,
  articleId: string,
  blockKey: string,
  accountId: string | null,
  emoji: unknown,
) => writeReaction("addReaction", manifest, articleId, blockKey, accountId, emoji);

export const deleteReaction = (
  manifest: ArticleManifest | undefined,
  articleId: string,
  blockKey: string,
  accountId: string | null,
  emoji: unknown,
) => writeReaction("removeReaction", manifest, articleId, blockKey, accountId, emoji);

// A second line of defense next to the SameSite=Lax session cookie: a write whose Origin is present and differs
// from the site's origin, or whose Sec-Fetch-Site is present and not same-origin, is refused.
export const isSameOriginWrite = (requestUrl: string, origin: string | null, secFetchSite: string | null) => {
  if (origin !== null && origin !== new URL(requestUrl).origin) {
    return false;
  }
  return secFetchSite === null || secFetchSite === "same-origin";
};

// The block key from the URL path segment, or null when it is not valid percent-encoding.
export const decodeBlockKey = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

export const INVALID_ARGUMENT = failure("invalid_argument", 400);

export const CROSS_ORIGIN_WRITE = failure("cross_origin_write", 403);

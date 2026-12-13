import { reactionManifests } from "app/blog/reaction-manifests.generated";
import { getCurrentSession } from "app/lib/auth-session";
import {
  CROSS_ORIGIN_WRITE,
  decodeBlockKey,
  deleteReaction,
  INVALID_ARGUMENT,
  isSameOriginWrite,
  putReaction,
  type ReactionsApiResult,
} from "app/lib/reactions";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ articleId: string; blockKey: string }> };

const respond = ({ status, body }: ReactionsApiResult) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

const handle = async (request: Request, { params }: RouteContext, write: typeof putReaction) => {
  if (!isSameOriginWrite(request.url, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    return respond(CROSS_ORIGIN_WRITE);
  }

  const { articleId, blockKey } = await params;
  const manifest = Object.hasOwn(reactionManifests, articleId) ? reactionManifests[articleId] : undefined;
  const session = manifest ? await getCurrentSession() : null;

  // An unreadable body is passed on as no emoji, which the library answers with 400.
  const body = (await request.json().catch(() => null)) as { emoji?: unknown } | null;
  const decodedBlockKey = decodeBlockKey(blockKey);
  if (decodedBlockKey === null) {
    return respond(INVALID_ARGUMENT);
  }
  return respond(await write(manifest, articleId, decodedBlockKey, session?.userId ?? null, body?.emoji));
};

// Adds the viewer's emoji to the block (idempotent). Signing in is required.
export const PUT = (request: Request, context: RouteContext) => handle(request, context, putReaction);

// Removes it (idempotent).
export const DELETE = (request: Request, context: RouteContext) => handle(request, context, deleteReaction);

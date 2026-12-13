import { reactionManifests } from "app/blog/reaction-manifests.generated";
import { getCurrentSession } from "app/lib/auth-session";
import { getReactions } from "app/lib/reactions";
import { NextResponse } from "next/server";

// Reactions for every block of the article, plus the viewer's state. Signing in is optional.
export async function GET(_request: Request, { params }: { params: Promise<{ articleId: string }> }) {
  const { articleId } = await params;
  const manifest = Object.hasOwn(reactionManifests, articleId) ? reactionManifests[articleId] : undefined;
  // An unknown article is answered before any session or Worker call.
  const session = manifest ? await getCurrentSession() : null;

  const { status, body } = await getReactions(manifest, articleId, session?.userId ?? null);
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

import { getCurrentSession } from "app/lib/auth-session";
import { SessionAuthorityError, updateAccountDisplayName } from "app/lib/session-authority";
import { NextResponse } from "next/server";

export async function PUT(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { displayName?: unknown };
    if (typeof body.displayName !== "string" || body.displayName.trim().length === 0) {
      return NextResponse.json({ error: "displayName is required" }, { status: 400 });
    }

    const result = await updateAccountDisplayName(session.userId, body.displayName);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    if (error instanceof SessionAuthorityError) {
      return NextResponse.json({ error: error.errorType, message: error.message }, { status: error.status });
    }

    console.error("Failed to update display name", error);
    return NextResponse.json({ error: "Failed to update display name" }, { status: 500 });
  }
}

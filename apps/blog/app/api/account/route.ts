import { getCurrentSession, getDeleteSessionCookieOptions, sessionCookieName } from "app/lib/auth-session";
import { deleteAccount, logoutSession, SessionAuthorityError } from "app/lib/session-authority";
import { NextResponse } from "next/server";

export async function DELETE() {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await deleteAccount(session.userId);
    await logoutSession(session.sessionId);

    const response = NextResponse.json({ ok: true });
    response.cookies.set(sessionCookieName, "", getDeleteSessionCookieOptions());
    return response;
  } catch (error) {
    if (error instanceof SessionAuthorityError) {
      return NextResponse.json({ error: error.errorType, message: error.message }, { status: error.status });
    }

    console.error("Failed to delete account", error);
    return NextResponse.json({ error: "Failed to delete account" }, { status: 500 });
  }
}

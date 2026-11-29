import { getCurrentSession, getDeleteSessionCookieOptions, sessionCookieName } from "app/lib/auth-session";
import { logoutSession, SessionAuthorityError } from "app/lib/session-authority";
import { NextResponse } from "next/server";

export async function POST() {
  const session = await getCurrentSession();

  try {
    if (session) {
      await logoutSession(session.sessionId);
    }

    const response = NextResponse.json({ ok: true });
    response.cookies.set(sessionCookieName, "", getDeleteSessionCookieOptions());
    return response;
  } catch (error) {
    const response =
      error instanceof SessionAuthorityError
        ? NextResponse.json({ error: error.errorType, message: error.message }, { status: error.status })
        : NextResponse.json({ error: "Failed to log out" }, { status: 500 });

    response.cookies.set(sessionCookieName, "", getDeleteSessionCookieOptions());

    if (!(error instanceof SessionAuthorityError)) {
      console.error("Failed to log out", error);
    }

    return response;
  }
}

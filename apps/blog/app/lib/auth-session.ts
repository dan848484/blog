import "server-only";

import { cookies } from "next/headers";
import { validateSession } from "./session-authority";

export const sessionCookieName = "session_id";

export const getDeleteSessionCookieOptions = () => ({
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  maxAge: 0,
  path: "/",
});

export const getCurrentSession = async () => {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(sessionCookieName)?.value;
  if (!sessionId) return null;

  try {
    const session = await validateSession(sessionId);
    return { sessionId, ...session };
  } catch (error) {
    console.error("Failed to validate session", error);
    return null;
  }
};

import { decodeBase64Url } from "app/api/utils";
import { providerIdYahoo } from "app/constant";
import { sessionCookieName } from "app/lib/auth-session";
import { decideCallbackAction } from "app/lib/preview-login-relay";
import { createAccount, createSession, getAccountByIdentity, getSessionTtlSec } from "app/lib/session-authority";
import { createPublicKey, createVerify } from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

type YahooDiscovery = {
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  issuer?: string;
};

type JwkSet = {
  keys?: Array<{ kid?: string; alg?: string; kty?: string } & Record<string, string>>;
};

type TokenExchangeResponse = {
  access_token?: string;
  id_token?: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
};

const yahooDiscoveryUrl =
  process.env.YAHOO_DISCOVERY_URL ?? "https://auth.login.yahoo.co.jp/yconnect/v2/.well-known/openid-configuration";
const yahooClientId = process.env.YAHOO_CLIENT_ID;
const yahooClientSecret = process.env.YAHOO_CLIENT_SECRET;
const yahooRedirectUri = process.env.YAHOO_REDIRECT_URI;
let cachedDiscovery: YahooDiscovery | null = null;

async function fetchDiscovery(): Promise<YahooDiscovery | null> {
  if (cachedDiscovery) return cachedDiscovery;

  try {
    const res = await fetch(yahooDiscoveryUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`Discovery fetch failed: ${res.status}`);
    const json = (await res.json()) as YahooDiscovery;
    cachedDiscovery = json;
    return cachedDiscovery;
  } catch (error) {
    console.error("Failed to fetch discovery document", error);
    return null;
  }
}

async function exchangeCode({
  code,
  codeVerifier,
  tokenEndpoint,
}: {
  code: string;
  codeVerifier: string | undefined;
  tokenEndpoint: string;
}): Promise<TokenExchangeResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: yahooRedirectUri ?? "",
    client_id: yahooClientId ?? "",
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };

  if (codeVerifier) {
    body.set("code_verifier", codeVerifier);
  }

  if (yahooClientSecret) {
    //Prepare Basic Auth header
    const basic = Buffer.from(`${yahooClientId}:${yahooClientSecret}`).toString("base64");
    headers.Authorization = `Basic ${basic}`;
  } else {
    /**
     * Fallback to body-based secret if needed (not recommended).
     * In RFC 6749(OAuth 2.0), it's recommended to use Basic Auth for client authentication.
     * However, some Identity Providers may still require client_secret in the request body.
     */
    if (process.env.YAHOO_CLIENT_SECRET) {
      body.set("client_secret", process.env.YAHOO_CLIENT_SECRET);
    }
  }

  const res = await fetch(tokenEndpoint, {
    method: "POST",
    headers,
    body,
  });

  if (!res.ok) {
    const errorBody = await res.text();
    throw new Error(`Token exchange failed: ${res.status} ${errorBody}`);
  }

  return res.json();
}

async function fetchJwks(jwksUri: string) {
  const res = await fetch(jwksUri, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed: ${res.status}`);
  }
  return res.json() as Promise<JwkSet>;
}

function verifyJwtSignature(token: string, jwk: Record<string, unknown>) {
  const [headerB64, payloadB64, signatureB64] = token.split(".");
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new Error("Malformed JWT");
  }

  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = decodeBase64Url(signatureB64);
  const typedSignature = new Uint8Array(signature); //verify() accepts ArrayBufferView. Uint8Array is one of them.
  if (!verifier.verify(publicKey, typedSignature)) {
    throw new Error("Invalid JWT signature");
  }

  const headerJson = JSON.parse(decodeBase64Url(headerB64).toString("utf8"));
  const payloadJson = JSON.parse(decodeBase64Url(payloadB64).toString("utf8"));

  return { header: headerJson as Record<string, unknown>, payload: payloadJson as Record<string, unknown> };
}

function validateClaims(payload: Record<string, unknown>, issuer?: string, nonce?: string) {
  const aud = payload.aud;
  const exp = payload.exp;
  const iss = payload.iss;
  const now = Math.floor(Date.now() / 1000);

  if (typeof iss !== "string" || iss !== issuer) {
    throw new Error("Invalid issuer");
  }

  if (typeof exp !== "number" || exp < now) {
    throw new Error("Token expired");
  }

  if (
    !((typeof aud === "string" && aud === yahooClientId) || (Array.isArray(aud) && aud.includes(yahooClientId ?? "")))
  ) {
    throw new Error("Invalid audience");
  }

  if (nonce && payload.nonce !== nonce) {
    throw new Error("Invalid nonce");
  }
}

export async function GET(request: Request) {
  if (!yahooClientId || !yahooRedirectUri) {
    return NextResponse.json({ error: "Missing Yahoo OAuth configuration" }, { status: 500 });
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (!code || !state) {
    return NextResponse.json({ error: "Missing code or state" }, { status: 400 });
  }

  const decision = decideCallbackAction(
    state,
    url.host,
    new URL(yahooRedirectUri).host,
    process.env.PREVIEW_LOGIN_RELAY_ENABLED,
    code,
  );
  if (decision.action === "reject") {
    return NextResponse.json({ error: "Invalid state" }, { status: 400 });
  }
  if (decision.action === "forward") {
    // Relay only: no cookies are read or written here. The preview verifies state and finishes the login.
    const forward = NextResponse.redirect(decision.location, 302);
    forward.headers.set("Cache-Control", "no-store");
    return forward;
  }

  const cookieStore = await cookies();
  const storedState = cookieStore.get("yahoo_oauth_state")?.value;
  const storedNonce = cookieStore.get("yahoo_oauth_nonce")?.value;
  const codeVerifier = cookieStore.get("yahoo_oauth_code_verifier")?.value;

  if (!storedState || state !== storedState) {
    return NextResponse.json({ error: "Invalid state" }, { status: 400 });
  }

  const discovery = await fetchDiscovery();
  if (!discovery?.token_endpoint || !discovery.jwks_uri) {
    return NextResponse.json({ error: "Failed to resolve discovery endpoints" }, { status: 500 });
  }

  try {
    const tokenResponse = await exchangeCode({
      code,
      codeVerifier,
      tokenEndpoint: discovery.token_endpoint,
    });

    if (!tokenResponse.id_token) {
      throw new Error("id_token not returned");
    }

    const jwks = await fetchJwks(discovery.jwks_uri);
    const headerPart = tokenResponse.id_token.split(".")[0];
    const header = JSON.parse(decodeBase64Url(headerPart).toString("utf8")) as { kid?: string; alg?: string };

    // Find the matching JWK based on the token's header
    // Check kty and alg to ensure it's an RSA key with expected algorithm.
    // it prevents using an unexpected key type/algorithm (e.g., RS→HS swap or mixed key sets)
    const matchingJwk =
      jwks.keys?.find((key) => key.kid === header.kid && key.kty === "RSA" && key.alg?.startsWith("RS")) ?? null;

    if (!matchingJwk) {
      throw new Error("Matching JWK not found for token");
    }

    if (header.alg && !header.alg.startsWith("RS")) {
      throw new Error(`Unexpected JWT alg: ${header.alg}`);
    }

    const { payload } = verifyJwtSignature(tokenResponse.id_token, matchingJwk);
    validateClaims(payload, discovery.issuer, storedNonce);

    if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
      throw new Error("ID token subject is missing");
    }

    const providerUserId = payload.sub.trim();
    const existingAccountResult = await getAccountByIdentity(providerIdYahoo, providerUserId);
    const account = existingAccountResult?.account ?? (await createAccount(providerIdYahoo, providerUserId)).account;
    const session = await createSession(account.accountId);
    const redirectPath = account.state === "active" ? "/membership" : "/membership/settings";
    const response = NextResponse.redirect(new URL(redirectPath, request.url), 302);

    response.cookies.set(sessionCookieName, session.sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: getSessionTtlSec(),
      path: "/",
    });

    const deleteCookieOptions = {
      httpOnly: true,
      secure: true,
      sameSite: "lax" as const,
      maxAge: 0, // Expire immediately.
      path: "/api/auth",
    };
    response.cookies.set("yahoo_oauth_state", "", deleteCookieOptions);
    response.cookies.set("yahoo_oauth_nonce", "", deleteCookieOptions);
    response.cookies.set("yahoo_oauth_code_verifier", "", deleteCookieOptions);

    return response;
  } catch (error) {
    console.error("Callback handling failed", error);
    return NextResponse.json({ error: "Authorization callback failed" }, { status: 401 });
  }
}

import { encodeBase64Url as base64UrlEncode } from "app/api/utils";
import { buildRelayState, isPreviewHost, isRelayEnabled } from "app/lib/preview-login-relay";
import { createHash, randomBytes } from "crypto";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const yahooDiscoveryUrl =
  process.env.YAHOO_DISCOVERY_URL ?? "https://auth.login.yahoo.co.jp/yconnect/v2/.well-known/openid-configuration";
const yahooClientId = process.env.YAHOO_CLIENT_ID;
const yahooRedirectUri = process.env.YAHOO_REDIRECT_URI;
const yahooScope = process.env.YAHOO_SCOPE ?? "openid profile email";
let cachedYahooAuthEndpoint: string | null = null;

function createCodeChallenge(verifier: string) {
  return base64UrlEncode(createHash("sha256").update(verifier).digest());
}

async function resolveYahooAuthEndpoint() {
  if (process.env.YAHOO_AUTHORIZATION_ENDPOINT) {
    return process.env.YAHOO_AUTHORIZATION_ENDPOINT;
  }

  if (cachedYahooAuthEndpoint) {
    return cachedYahooAuthEndpoint;
  }

  try {
    const discovery = await fetch(yahooDiscoveryUrl, { cache: "no-store" });
    if (!discovery.ok) {
      throw new Error(`Discovery fetch failed: ${discovery.status}`);
    }
    const json = await discovery.json();
    if (typeof json.authorization_endpoint === "string") {
      cachedYahooAuthEndpoint = json.authorization_endpoint;
      return cachedYahooAuthEndpoint;
    }
  } catch (error) {
    console.error("Failed to resolve Yahoo authorization endpoint", error);
  }
  return null;
}

export async function GET(request: Request) {
  if (!yahooClientId || !yahooRedirectUri) {
    return NextResponse.json({ error: "Missing Yahoo OAuth configuration" }, { status: 500 });
  }

  const authorizationEndpoint = await resolveYahooAuthEndpoint();
  if (!authorizationEndpoint) {
    return NextResponse.json({ error: "Failed to resolve IdP's authorization endpoint" }, { status: 500 });
  }
  const random = base64UrlEncode(randomBytes(32));
  const requestHost = new URL(request.url).host;
  // On a PR preview, remember the preview host in `state` so the dev callback can relay back to it.
  const state =
    isRelayEnabled(process.env.PREVIEW_LOGIN_RELAY_ENABLED) && isPreviewHost(requestHost)
      ? buildRelayState(random, requestHost)
      : random;
  const nonce = base64UrlEncode(randomBytes(32));
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = createCodeChallenge(codeVerifier);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: yahooClientId,
    redirect_uri: yahooRedirectUri,
    scope: yahooScope,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });

  const authorizationUrl = `${authorizationEndpoint}?${params.toString()}`;
  const response = NextResponse.redirect(authorizationUrl, 302);
  response.headers.set("Cache-Control", "no-store");

  const cookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    maxAge: 60 * 10,
    path: "/api/auth",
  };

  response.cookies.set("yahoo_oauth_state", state, cookieOptions);
  response.cookies.set("yahoo_oauth_nonce", nonce, cookieOptions);
  response.cookies.set("yahoo_oauth_code_verifier", codeVerifier, cookieOptions);

  return response;
}

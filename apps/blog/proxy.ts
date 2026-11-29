import { NextResponse, type NextRequest } from "next/server";

const WWW_HOST = "www.dan-dev.me";
const APEX_HOST = "dan-dev.me";

// Redirects www.dan-dev.me to the apex with 301, keeping path and query.
export function proxy(request: NextRequest) {
  if (request.nextUrl.hostname !== WWW_HOST) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.protocol = "https:";
  url.hostname = APEX_HOST;
  url.port = "";
  return NextResponse.redirect(url, 301);
}

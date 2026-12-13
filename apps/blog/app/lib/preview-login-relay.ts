// Login relay for PR previews. Yahoo! only knows the dev callback, so a preview starts the login
// with `state = <random>.<preview host>` and dev forwards `code` and `state` back to that host.
// Only enabled where PREVIEW_LOGIN_RELAY_ENABLED is "true" (env.dev.vars); undefined means off.

const previewHostPattern = /^pr-\d+-blog-dev\.fujidan8464\.workers\.dev$/;

export function isRelayEnabled(enabledFlag: string | undefined): boolean {
  return enabledFlag === "true";
}

export function isPreviewHost(host: string): boolean {
  return previewHostPattern.test(host);
}

// `random` is base64url (no "."), so the first "." separates it from the host.
export function buildRelayState(random: string, previewHost: string): string {
  return `${random}.${previewHost}`;
}

export type StateTarget = { kind: "plain" } | { kind: "preview"; host: string } | { kind: "invalid" };

export function parseStateTarget(state: string): StateTarget {
  const separator = state.indexOf(".");
  if (separator === -1) {
    return { kind: "plain" };
  }
  const host = state.slice(separator + 1);
  return isPreviewHost(host) ? { kind: "preview", host } : { kind: "invalid" };
}

export type CallbackAction =
  | { action: "complete" }
  | { action: "forward"; location: string }
  | { action: "reject" };

// Decides what this callback does with the state. Forwarding happens only on the host that Yahoo! is
// registered with (`registeredHost`), never on a preview, so a state cannot hop between previews.
export function decideCallbackAction(
  state: string,
  requestHost: string,
  registeredHost: string,
  enabledFlag: string | undefined,
  code: string,
): CallbackAction {
  const target = parseStateTarget(state);
  if (target.kind === "plain") {
    return { action: "complete" };
  }
  if (target.kind === "invalid" || !isRelayEnabled(enabledFlag)) {
    return { action: "reject" };
  }
  if (target.host === requestHost) {
    return { action: "complete" };
  }
  if (requestHost !== registeredHost) {
    return { action: "reject" };
  }
  const location = new URL(`https://${target.host}/api/auth/callback`);
  location.searchParams.set("code", code);
  location.searchParams.set("state", state);
  return { action: "forward", location: location.toString() };
}

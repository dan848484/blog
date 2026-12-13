import { describe, expect, it } from "vitest";
import { buildRelayState, decideCallbackAction, isPreviewHost, parseStateTarget } from "./preview-login-relay";

const dev = "blog-dev.fujidan8464.workers.dev";
const preview = "pr-12-blog-dev.fujidan8464.workers.dev";
const state = buildRelayState("abc_-123", preview);

describe("isPreviewHost", () => {
  it("accepts only the exact preview host shape", () => {
    expect(isPreviewHost(preview)).toBe(true);
    expect(isPreviewHost(dev)).toBe(false);
    expect(isPreviewHost(`${preview}.evil.com`)).toBe(false);
    expect(isPreviewHost(`evil.com/${preview}`)).toBe(false);
    expect(isPreviewHost(`x${preview}`)).toBe(false);
  });
});

describe("parseStateTarget", () => {
  it("treats a state without a host as plain", () => {
    expect(parseStateTarget("abc_-123")).toEqual({ kind: "plain" });
  });

  it("extracts an allowed preview host and rejects others", () => {
    expect(parseStateTarget(state)).toEqual({ kind: "preview", host: preview });
    expect(parseStateTarget("abc.evil.com")).toEqual({ kind: "invalid" });
  });
});

describe("decideCallbackAction", () => {
  it("forwards from dev to the preview with code and state", () => {
    const result = decideCallbackAction(state, dev, dev, "true", "c o/de");
    expect(result).toEqual({
      action: "forward",
      location: `https://${preview}/api/auth/callback?code=c+o%2Fde&state=${encodeURIComponent(state)}`,
    });
  });

  it("completes a plain state on dev as before", () => {
    expect(decideCallbackAction("abc", dev, dev, "true", "code")).toEqual({ action: "complete" });
    expect(decideCallbackAction("abc", dev, dev, undefined, "code")).toEqual({ action: "complete" });
  });

  it("completes on the preview named in the state", () => {
    expect(decideCallbackAction(state, preview, dev, "true", "code")).toEqual({ action: "complete" });
  });

  it("rejects a disallowed target and never forwards", () => {
    expect(decideCallbackAction("abc.evil.com", dev, dev, "true", "code")).toEqual({ action: "reject" });
  });

  it("rejects a host state when the relay is not enabled", () => {
    expect(decideCallbackAction(state, dev, dev, undefined, "code")).toEqual({ action: "reject" });
    expect(decideCallbackAction(state, dev, dev, "false", "code")).toEqual({ action: "reject" });
  });

  it("does not forward from a preview to another preview", () => {
    expect(decideCallbackAction(state, "pr-99-blog-dev.fujidan8464.workers.dev", dev, "true", "code")).toEqual({
      action: "reject",
    });
  });
});

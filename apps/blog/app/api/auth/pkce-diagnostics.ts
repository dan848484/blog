// Temporary diagnostics: remove the raw verifier after investigating the OAuth failure.
export function logPkceDiagnostics(phase: "login" | "callback", verifier: string | undefined) {
  console.info("[Yahoo OAuth PKCE]", {
    phase,
    codeVerifier: verifier ?? null,
  });
}

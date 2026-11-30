// Minimal declaration: `cloudflare:workers` exists only on Workers, and `next build` type-checks without workers-types.
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}

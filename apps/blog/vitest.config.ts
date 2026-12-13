import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["app/**/*.test.ts", "scripts/**/*.test.ts"],
    alias: {
      // `server-only` throws outside the RSC bundler.
      "server-only": new URL("./test/server-only-stub.ts", import.meta.url).pathname,
    },
  },
});

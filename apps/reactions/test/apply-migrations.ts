import { applyD1Migrations, env } from 'cloudflare:test';

// The schema comes from the real migration files, not from a hand-written copy.
await applyD1Migrations(env.REACTIONS_DB, env.TEST_MIGRATIONS);

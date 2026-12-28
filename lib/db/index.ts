import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { databaseUrl } from '@/lib/env';

import * as schema from './schema';

/**
 * A single pg Pool per process, created lazily.
 *
 * Lazily, because throwing at import time would break `next build` on any host
 * that builds without DATABASE_URL set.
 *
 * A connection pool is not application state — it holds no draft, queue, or
 * match data, so this does not conflict with the stateless rule in SPEC.md
 * §10.2. All actual state lives in Postgres.
 *
 * In dev the pool is parked on globalThis so Next's hot reload does not leak a
 * new pool on every edit.
 */
declare global {
  var __kflessPool: Pool | undefined;
}

let pool: Pool | undefined;

/*
 * The Cloudflare Workers branch — SPEC.md §16.3, rules 1 and 2. Both branches
 * of getDb() are permanent: Workers is the host, the container is the local
 * run and the fallback, and application code has to work on both.
 *
 * Workers gives every request its own I/O context, and a socket opened for one
 * request may not be used by the next — a module-level pool that survives
 * between requests throws "Cannot perform I/O on behalf of a different
 * request". So on Workers each getDb() builds its own single-connection pool
 * and lets pg open the socket lazily on the first query.
 *
 * That means connection reuse has to happen on the Postgres side instead:
 * DATABASE_URL must point at a pooling endpoint (for Neon, the `-pooler` host).
 * Transaction-mode pooling is fine here — the two row locks this app takes
 * (app/draft/actions.ts, lib/engine/submit.ts) are both inside a transaction,
 * so they stay on one server connection for their whole life. Any new
 * `select … for update` has to be inside a transaction for the same reason.
 */
function onWorkers(): boolean {
  return process.env.WORKERS_RUNTIME === '1';
}

/*
 * Every handle is a connection on Workers, and they are not free there twice
 * over: each one is a TCP and TLS handshake to the pooler before its first
 * query, and an invocation may hold only six connections open at once — a
 * seventh waits, and if the six are idle the runtime cancels one to make room.
 * A pool keeps its socket open after the query, so "idle" is the normal state
 * of every handle a request has finished with.
 *
 * So a request should open as few handles as it can: take one with getDb()
 * and pass it to the loaders it calls (they all accept one) rather than
 * letting each open its own. Never pass a handle into something awaited
 * INSIDE that handle's own transaction callback — with one connection the
 * inner query waits for the transaction, which is waiting for it.
 */
function workersDb() {
  return drizzle(watch(new Pool({ connectionString: databaseUrl(), max: 1 })), { schema });
}

/**
 * An idle client can still fail — the database restarts, the network drops, a
 * Worker has its connection cancelled — and pg reports that on the pool. With
 * nobody listening, Node treats an 'error' event as an uncaught exception,
 * which on the container host takes the whole process down over a connection
 * nothing was using. The pool has already discarded the client; all that is
 * left to do is say so.
 */
function watch(created: Pool): Pool {
  created.on('error', (error) => {
    console.error('an idle database connection was dropped', error.message);
  });
  return created;
}

function getPool(): Pool {
  if (process.env.NODE_ENV === 'production') {
    pool ??= watch(new Pool({ connectionString: databaseUrl() }));
    return pool;
  }
  globalThis.__kflessPool ??= watch(new Pool({ connectionString: databaseUrl() }));
  return globalThis.__kflessPool;
}

export function getDb() {
  if (onWorkers()) return workersDb();
  return drizzle(getPool(), { schema });
}

/** A database handle, for functions that take one rather than opening their own. */
export type Db = ReturnType<typeof getDb>;

export { schema };

/*
 * Backoff arithmetic for credential submission, SPEC.md §3.4.
 *
 * Pure, so it can be unit tested without a database or a clock. lib/auth.ts
 * owns the Postgres query that supplies the failure timestamps — the counters
 * live in Postgres, never in a module-level map, because SPEC.md §10.2 forbids
 * in-memory state across requests and an in-process limiter silently stops
 * limiting the moment there is a second container.
 */

/** SPEC.md §3.4: "5 attempts per IP, then exponential backoff." */
export const FREE_ATTEMPTS = 5;

export const ATTEMPT_WINDOW_MINUTES = 60;
export const ATTEMPT_RETENTION_HOURS = 24;

/*
 * SPEC.md §3.4 mandates the backoff but does not fix the ceiling. It is capped
 * at a minute rather than something longer because of how this event actually
 * works: all 17 guests are on one home wifi and therefore share one public IP.
 * A long ceiling means one person fumbling their code locks the whole party
 * out. A minute still makes grinding a 6-digit code hopeless — 17 valid codes
 * in a space of a million.
 */
export const MAX_BACKOFF_SECONDS = 60;

export type RateLimitVerdict = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** 2s, 4s, 8s, 16s, 32s, then pinned at MAX_BACKOFF_SECONDS. */
export function backoffSecondsFor(failureCount: number): number {
  if (failureCount < FREE_ATTEMPTS) return 0;
  return Math.min(2 ** (failureCount - FREE_ATTEMPTS + 1), MAX_BACKOFF_SECONDS);
}

/**
 * @param failureCount  failures from this IP inside the window
 * @param lastFailureMs epoch ms of the most recent failure, null if none
 */
export function evaluateRateLimit(
  failureCount: number,
  lastFailureMs: number | null,
  nowMs: number,
): RateLimitVerdict {
  if (failureCount < FREE_ATTEMPTS || lastFailureMs === null) return { allowed: true };

  const waitMs = lastFailureMs + backoffSecondsFor(failureCount) * 1000 - nowMs;
  if (waitMs <= 0) return { allowed: true };

  return { allowed: false, retryAfterSeconds: Math.ceil(waitMs / 1000) };
}

/** Reads one request header by its lower-case name. */
export type HeaderReader = (name: string) => string | null | undefined;

/**
 * Whose attempt this is: the key failures are counted against.
 *
 * On Cloudflare — the host, SPEC.md §16 — that is `CF-Connecting-IP`, the
 * address Cloudflare itself saw the visitor on. A visitor cannot set it.
 *
 * `X-Forwarded-For` they can. Cloudflare appends the real address to whatever
 * the request already carried, so its first entry is the visitor's own claim,
 * and counting against that let anyone start a fresh count with every guess by
 * sending a new made-up address each time. It is read only when Cloudflare is
 * not in front — the container path — where it is as trustworthy as whatever
 * proxy sits there, and a host that appends rather than replaces has the same
 * hole.
 *
 * An IPv6 address is counted as its /64. One connection is handed all of a
 * /64 to choose addresses from, so counted one at a time each would be five
 * more free guesses; a home network or a phone is one /64, which is the same
 * "everyone here shares an address" the backoff ceiling already assumes.
 */
export function attemptAddress(header: HeaderReader): string {
  const candidates = [
    header('cf-connecting-ip'),
    header('x-forwarded-for')?.split(',')[0],
    header('x-real-ip'),
  ];

  for (const candidate of candidates) {
    const address = candidate?.trim();
    if (address) return networkOf(address);
  }
  return 'unknown';
}

const IPV6_GROUP = /^[0-9a-f]{1,4}$/;

function networkOf(address: string): string {
  if (!address.includes(':')) return address;

  const lower = address.toLowerCase();

  // An IPv4 address in IPv6 clothing is still one host, not a network.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped) return mapped[1];

  const halves = lower.split('::');
  if (halves.length > 2) return address;

  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (missing < 0) return address;

  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail];
  if (groups.length !== 8 || !groups.every((group) => IPV6_GROUP.test(group))) return address;

  const network = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, ''));
  return `${network.join(':')}::/64`;
}

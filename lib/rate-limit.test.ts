import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  attemptAddress,
  backoffSecondsFor,
  evaluateRateLimit,
  FREE_ATTEMPTS,
  MAX_BACKOFF_SECONDS,
} from './rate-limit';

const NOW = 1_700_000_000_000;

describe('backoffSecondsFor', () => {
  // SPEC.md §3.4: "5 attempts per IP, then exponential backoff."
  it('is free up to and including the fifth failure', () => {
    for (let failures = 0; failures < FREE_ATTEMPTS; failures += 1) {
      assert.equal(backoffSecondsFor(failures), 0, `${failures} failures should be free`);
    }
  });

  it('doubles from the sixth failure onward', () => {
    assert.equal(backoffSecondsFor(5), 2);
    assert.equal(backoffSecondsFor(6), 4);
    assert.equal(backoffSecondsFor(7), 8);
    assert.equal(backoffSecondsFor(8), 16);
    assert.equal(backoffSecondsFor(9), 32);
  });

  // Everyone at the event shares one NAT IP, so an unbounded backoff would let
  // one person lock out the whole party.
  it('never exceeds the ceiling, however many failures', () => {
    for (const failures of [10, 20, 100, 10_000]) {
      assert.equal(backoffSecondsFor(failures), MAX_BACKOFF_SECONDS);
    }
  });

  it('keeps the ceiling short enough to not ruin the party', () => {
    assert.ok(MAX_BACKOFF_SECONDS <= 60, 'a lockout longer than a minute is a party-stopper');
  });
});

describe('evaluateRateLimit', () => {
  it('allows the first five failures', () => {
    for (let failures = 0; failures < FREE_ATTEMPTS; failures += 1) {
      assert.deepEqual(evaluateRateLimit(failures, NOW, NOW), { allowed: true });
    }
  });

  it('blocks the sixth attempt and reports the wait', () => {
    assert.deepEqual(evaluateRateLimit(5, NOW, NOW), {
      allowed: false,
      retryAfterSeconds: 2,
    });
  });

  it('allows again once the backoff has elapsed', () => {
    assert.deepEqual(evaluateRateLimit(5, NOW, NOW + 2000), { allowed: true });
    assert.deepEqual(evaluateRateLimit(5, NOW, NOW + 5000), { allowed: true });
  });

  it('counts the wait down as time passes', () => {
    const first = evaluateRateLimit(9, NOW, NOW + 1000);
    const later = evaluateRateLimit(9, NOW, NOW + 20_000);
    assert.equal(first.allowed, false);
    assert.equal(later.allowed, false);
    assert.ok(
      !first.allowed && !later.allowed && later.retryAfterSeconds < first.retryAfterSeconds,
      'the reported wait should shrink',
    );
  });

  it('rounds a part-second wait up rather than down to zero', () => {
    const verdict = evaluateRateLimit(5, NOW, NOW + 1500);
    assert.deepEqual(verdict, { allowed: false, retryAfterSeconds: 1 });
  });

  // A success wipes the IP's failure rows, which is what unblocks everyone
  // else on the same wifi.
  it('allows when there are no failures on record', () => {
    assert.deepEqual(evaluateRateLimit(0, null, NOW), { allowed: true });
    assert.deepEqual(evaluateRateLimit(99, null, NOW), { allowed: true });
  });
});

describe('attemptAddress', () => {
  const from = (headers: Record<string, string>) =>
    attemptAddress((name) => headers[name] ?? null);

  /*
   * The bug this was written for. Cloudflare APPENDS the address it saw to
   * whatever X-Forwarded-For the client sent, so the first entry is the
   * client's own claim. Counting failures against it let anyone reset their
   * count by sending a new made-up address with every guess — which is the
   * whole defence of a 6-digit code (SPEC.md §3.4) gone.
   */
  it('counts a visitor by the address Cloudflare saw, whatever X-Forwarded-For claims', () => {
    const honest = from({ 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '198.51.100.7' });
    const firstLie = from({
      'cf-connecting-ip': '198.51.100.7',
      'x-forwarded-for': '203.0.113.1, 198.51.100.7',
    });
    const secondLie = from({
      'cf-connecting-ip': '198.51.100.7',
      'x-forwarded-for': '203.0.113.2, 198.51.100.7',
    });

    assert.equal(honest, '198.51.100.7');
    assert.equal(firstLie, honest, 'a made-up first hop must not change who is counted');
    assert.equal(secondLie, honest);
  });

  it('tells two real visitors apart', () => {
    assert.notEqual(
      from({ 'cf-connecting-ip': '198.51.100.7' }),
      from({ 'cf-connecting-ip': '198.51.100.8' }),
    );
  });

  // The container path: no Cloudflare in front, so no CF-Connecting-IP.
  it('falls back to the forwarded address when Cloudflare is not in front', () => {
    assert.equal(from({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), '203.0.113.9');
    assert.equal(from({ 'x-real-ip': '203.0.113.9' }), '203.0.113.9');
  });

  it('is "unknown" with nothing to go on, and never an empty string', () => {
    assert.equal(from({}), 'unknown');
    assert.equal(from({ 'cf-connecting-ip': '   ', 'x-forwarded-for': ' , ' }), 'unknown');
    assert.equal(from({ 'cf-connecting-ip': '', 'x-forwarded-for': '203.0.113.9' }), '203.0.113.9');
  });

  /*
   * One IPv6 connection is handed a whole /64 — 18 quintillion addresses the
   * visitor may choose between at will. Counted one by one, each is a fresh
   * five free guesses.
   */
  it('counts every address in one IPv6 /64 as the same visitor', () => {
    const one = from({ 'cf-connecting-ip': '2001:db8:abcd:12:1111:2222:3333:4444' });
    const another = from({ 'cf-connecting-ip': '2001:db8:abcd:12::1' });
    const shouted = from({ 'cf-connecting-ip': '2001:0DB8:ABCD:0012:FFFF:FFFF:FFFF:FFFF' });

    assert.equal(one, '2001:db8:abcd:12::/64');
    assert.equal(another, one);
    assert.equal(shouted, one);
  });

  it('keeps different IPv6 networks apart', () => {
    assert.notEqual(
      from({ 'cf-connecting-ip': '2001:db8:abcd:12::1' }),
      from({ 'cf-connecting-ip': '2001:db8:abcd:13::1' }),
    );
  });

  it('expands :: wherever it falls', () => {
    assert.equal(from({ 'cf-connecting-ip': '2001:db8::' }), '2001:db8:0:0::/64');
    assert.equal(from({ 'cf-connecting-ip': '::1' }), '0:0:0:0::/64');
    assert.equal(from({ 'cf-connecting-ip': '2001:db8:1::2:3' }), '2001:db8:1:0::/64');
  });

  it('treats an IPv4 address written the IPv6 way as that IPv4 address', () => {
    assert.equal(from({ 'cf-connecting-ip': '::ffff:203.0.113.7' }), '203.0.113.7');
    assert.equal(from({ 'cf-connecting-ip': '::FFFF:203.0.113.7' }), '203.0.113.7');
  });

  it('leaves alone what it cannot read as an address', () => {
    assert.equal(from({ 'cf-connecting-ip': 'unknown' }), 'unknown');
    assert.equal(from({ 'cf-connecting-ip': '1:2:3' }), '1:2:3');
    assert.equal(from({ 'cf-connecting-ip': '2001:db8:zzzz:12::1' }), '2001:db8:zzzz:12::1');
    assert.equal(from({ 'cf-connecting-ip': '1::2::3' }), '1::2::3');
  });
});

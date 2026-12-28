'use client';

import { useCallback, useSyncExternalStore } from 'react';

import {
  isRetryable,
  isStillQueued,
  markSentAttempted,
  nextDue,
  parsePending,
  type PendingResult,
  retryDelayMs,
  serializePending,
  settleSent,
  upsertPending,
} from '@/lib/pending-results';

import { submitResult } from './actions';

/*
 * Score entry that survives a dropped request. SPEC.md §8.
 *
 * The submission is written to localStorage before it is sent, retried while the
 * page is open, and a "not saved yet" badge stays up until it lands. Reloading
 * the page picks up where it left off, because the queue is in storage rather
 * than in component state.
 *
 * Deliberately not a service worker or background sync: SPEC.md §12 rejects
 * those, partly because Safari has never implemented Background Sync and most
 * guests will be on iPhones. This covers the realistic failure — one request
 * dropped on bad wifi while somebody is looking at the screen.
 *
 * ONE store for the whole page, not one per component. A bracket page renders
 * fifteen match cards; giving each its own copy of the queue and its own retry
 * timer would have fifteen timers racing to send the same entries.
 */

const STORAGE_KEY = 'kfless.pending-results.v1';
const TICK_MS = 1_000;

/** Stable empty values, so a snapshot with nothing in it keeps its identity. */
const EMPTY: PendingResult[] = [];
const NO_MESSAGES: ReadonlyMap<string, string> = new Map();

let cache: PendingResult[] = EMPTY;
let loaded = false;
let sending = false;
let timer: ReturnType<typeof setInterval> | null = null;

const listeners = new Set<() => void>();

/*
 * What the server last said about a match, keyed by match: a refusal, or the
 * outcome of an edit or an undo. Not persisted — it is about a request this
 * page made, and retrying cannot change it.
 *
 * Held here rather than in the card's own state because the card does not
 * survive the thing it is reporting. An undo moves a match from "results" to
 * "play now", which unmounts one card and mounts another, and "undone, along
 * with 3 matches that depended on it" went with the old one before anyone saw
 * it. Replaced rather than mutated, so the snapshot's identity changes and
 * React notices.
 */
let messages: ReadonlyMap<string, string> = NO_MESSAGES;

function setMessage(matchId: string, text: string | null): void {
  if ((messages.get(matchId) ?? null) === text) return;
  const next = new Map(messages);
  if (text === null) next.delete(matchId);
  else next.set(matchId, text);
  messages = next.size === 0 ? NO_MESSAGES : next;
  emit();
}

/** localStorage throws in real situations, e.g. Safari with site data blocked. */
function readStorage(): PendingResult[] {
  try {
    const parsed = parsePending(window.localStorage.getItem(STORAGE_KEY));
    return parsed.length === 0 ? EMPTY : parsed;
  } catch {
    return EMPTY;
  }
}

function writeStorage(list: PendingResult[]): void {
  try {
    if (list.length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, serializePending(list));
  } catch {
    // Storage unavailable. The in-memory queue still retries for this page view.
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function setList(next: PendingResult[]): void {
  cache = next.length === 0 ? EMPTY : next;
  writeStorage(cache);
  emit();
}

function setSending(value: boolean): void {
  sending = value;
  emit();
}

function getSnapshot(): PendingResult[] {
  if (!loaded) {
    cache = readStorage();
    loaded = true;
  }
  return cache;
}

/** Nothing is pending on the server, so the first paint shows no badge. */
function getServerSnapshot(): PendingResult[] {
  return EMPTY;
}

async function attempt(entry: PendingResult): Promise<void> {
  if (sending) return;
  setSending(true);

  try {
    const formData = new FormData();
    formData.set('matchId', entry.matchId);
    formData.set('winnerEntryId', entry.winnerEntryId);
    for (const [entryId, score] of Object.entries(entry.scores)) {
      formData.set(`score-${entryId}`, String(score));
    }
    // Empty string is "no result yet"; the field being absent is "not checked".
    if (entry.basedOnWinnerEntryId !== undefined) {
      formData.set('basedOnWinnerEntryId', entry.basedOnWinnerEntryId ?? '');
    }

    const result = await submitResult({ error: null, notice: null }, formData);

    /*
     * The answer is only worth showing if it answers what is being asked now.
     * If the person saved again while this was in flight, the queue holds a
     * newer entry for this match; that one is sent next and its answer is the
     * one that counts.
     */
    if (isStillQueued(cache, entry)) {
      /*
       * A refusal — not your match, already decided — will never succeed on a
       * retry, so it stops here and says why rather than leaving a badge up
       * for ever. A notice is the server describing an edit: scores changed,
       * or which later matches a change of winner cleared.
       */
      setMessage(entry.matchId, result.error ?? result.notice);
    }
    // Only the entry that was sent. See settleSent.
    setList(settleSent(cache, entry));
  } catch (error) {
    if (isRetryable(error)) {
      setList(markSentAttempted(cache, entry, 'No connection', Date.now()));
    } else {
      if (isStillQueued(cache, entry)) {
        setMessage(entry.matchId, error instanceof Error ? error.message : 'Could not save');
      }
      setList(settleSent(cache, entry));
    }
  } finally {
    setSending(false);
  }
}

function pump(): void {
  const due = nextDue(cache, Date.now());
  if (due) void attempt(due);
  else emit(); // keeps the "retrying in Ns" text counting down
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  if (timer === null) {
    timer = setInterval(() => {
      if (cache.length > 0) pump();
    }, TICK_MS);
    window.addEventListener('online', pump);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
      window.removeEventListener('online', pump);
    }
  };
}

export type SubmitPayload = {
  matchId: string;
  winnerEntryId: string;
  scores: Record<string, number>;
  /** The winner showing on the card when the form was opened; null for none. */
  basedOnWinnerEntryId: string | null;
};

export function usePendingSubmit(matchId: string) {
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  /*
   * Read through the store as well. As a plain module variable it was read at
   * render time and never caused a render, so "Saving…" and the disabled
   * button only appeared if something else happened to redraw the card.
   */
  const saving = useSyncExternalStore(
    subscribe,
    () => sending,
    () => false,
  );
  const allMessages = useSyncExternalStore(
    subscribe,
    () => messages,
    () => NO_MESSAGES,
  );

  const submit = useCallback((payload: SubmitPayload) => {
    setMessage(payload.matchId, null);
    const entry: PendingResult = { ...payload, queuedAt: Date.now(), attempts: 0 };
    setList(upsertPending(cache, entry));
    void attempt(entry);
  }, []);

  const retryNow = useCallback(() => {
    const entry = cache.find((item) => item.matchId === matchId);
    if (entry) void attempt(entry);
  }, [matchId]);

  /** Shows what the server said about this match — for actions sent outside the queue. */
  const showMessage = useCallback((text: string | null) => setMessage(matchId, text), [matchId]);

  const pending = list.find((item) => item.matchId === matchId) ?? null;

  return {
    pending,
    message: allMessages.get(matchId) ?? null,
    showMessage,
    saving,
    submit,
    retryNow,
    /** Everything still unsent, so a page can warn about other matches too. */
    allPending: list,
    nextRetryInMs: pending ? retryDelayMs(pending.attempts) : 0,
  };
}

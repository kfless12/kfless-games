export type SaveState = {
  error: string | null;
  notice: string | null;
  /**
   * Set on every successful save, and different each time. The forms keep what
   * was typed across a save (app/keep-form.ts), so this is how the one thing
   * that should not be kept — the chosen file — knows to let go.
   */
  savedAt?: number;
};

export const emptySaveState: SaveState = { error: null, notice: null };

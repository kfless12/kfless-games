export type GameActionState = {
  error: string | null;
  notice: string | null;
  /**
   * Set when a new game has just been added, and different each time. The
   * "add a game" form keeps what was typed when a save is refused
   * (app/keep-form.ts); this is what tells it to start clean after one that
   * went through.
   */
  savedAt?: number;
};

export const emptyGameState: GameActionState = { error: null, notice: null };

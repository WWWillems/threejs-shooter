/**
 * A clock that can be frozen. Passed as `GameRoomOptions.clock` for an
 * offline room so that pausing the game really halts the round timer and
 * every cooldown: `phaseEndsAt`, fire-rate windows and throw cooldowns are all
 * compared against this clock, so while it is paused nothing expires.
 *
 * Reads as the source clock minus the total time spent paused, so it keeps
 * ticking forward smoothly across resumes.
 */
export class PausableClock {
  private pausedAt: number | null = null;
  private pausedTotal = 0;

  constructor(private readonly source: () => number = Date.now) {}

  now(): number {
    if (this.pausedAt !== null) return this.pausedAt - this.pausedTotal;
    return this.source() - this.pausedTotal;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  pause(): void {
    if (this.pausedAt !== null) return;
    this.pausedAt = this.source();
  }

  resume(): void {
    if (this.pausedAt === null) return;
    this.pausedTotal += this.source() - this.pausedAt;
    this.pausedAt = null;
  }
}

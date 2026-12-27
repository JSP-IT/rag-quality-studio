/** Counts failed sign-ins of one address or account. After too many it refuses for a while. Kept in memory. */
export class AttemptLimiter {
  private readonly failures = new Map<string, { count: number; until: number }>();
  private readonly max: number;
  private readonly windowMs: number;

  constructor(max = 10, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }

  blocked(key: string, now: Date): boolean {
    const f = this.failures.get(key);
    if (f && f.until <= now.getTime()) this.failures.delete(key);
    return !!f && f.until > now.getTime() && f.count >= this.max;
  }

  fail(key: string, now: Date): void {
    if (this.failures.size > 10_000) this.failures.clear();
    const f = this.failures.get(key);
    this.failures.set(key, { count: f && f.until > now.getTime() ? f.count + 1 : 1, until: now.getTime() + this.windowMs });
  }

  succeed(key: string): void {
    this.failures.delete(key);
  }
}

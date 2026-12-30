/**
 * On-call turns and holiday cover. No database access.
 *
 * Turns are counted in local days and change at a local time, so "Mondays at
 * 09:00" stays 09:00 when the clocks change.
 */
import { LocalDate, addDays, localDateOf, localToUtc, parseMinutes } from '../sla/business-calendar';

export interface Rota {
  timezone: string;
  /** Local time at which the next person takes over, "HH:mm". */
  handover: string;
  shiftDays: number;
  /** Local date of the first turn, "YYYY-MM-DD". */
  startsOn: string;
  /** User ids, in turn order. */
  members: string[];
}

export interface Override { id: string; userId: string; startsAt: Date; endsAt: Date; createdAt: Date }
export interface Absence { userId: string; delegateId: string | null }

const parseDate = (iso: string): LocalDate => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};
const dayNumber = (d: LocalDate) => Date.UTC(d.y, d.m - 1, d.d) / 86_400_000;

/** The instant turn `n` begins (0 = the first). */
export const turnStart = (r: Rota, n: number): number => localToUtc(r.timezone, addDays(parseDate(r.startsOn), n * r.shiftDays), parseMinutes(r.handover));

/** Which turn is running at `at`; negative before the rota starts. */
export function turnAt(r: Rota, at: number): number {
  let n = Math.floor((dayNumber(localDateOf(r.timezone, at)) - dayNumber(parseDate(r.startsOn))) / r.shiftDays);
  // Before today's handover the previous turn is still running.
  while (turnStart(r, n) > at) n--;
  while (turnStart(r, n + 1) <= at) n++;
  return n;
}

/**
 * Who should be asked, best first: whoever took over this period, then the
 * person whose turn it is, then the following ones as backup.
 */
export function onCallOrder(r: Rota, at: number, overrides: Override[]): Array<{ userId: string; override: boolean; backup: boolean }> {
  const taken = overrides
    .filter((o) => o.startsAt.getTime() <= at && at < o.endsAt.getTime())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((o) => ({ userId: o.userId, override: true, backup: false }));
  const n = turnAt(r, at);
  const turns = n < 0 ? [] : r.members.map((_, i) => ({ userId: r.members[(n + i) % r.members.length], override: false, backup: i > 0 }));
  return [...taken.slice(0, 1), ...turns];
}

/** The next turns, for display. Overrides are listed separately. */
export function upcomingTurns(r: Rota, from: number, count: number): Array<{ userId: string; startsAt: Date; endsAt: Date }> {
  const first = Math.max(0, turnAt(r, from));
  return Array.from({ length: count }, (_, i) => first + i).map((n) => ({
    userId: r.members[n % r.members.length],
    startsAt: new Date(turnStart(r, n)),
    endsAt: new Date(turnStart(r, n + 1)),
  }));
}

/**
 * Who stands in for `userId` right now: themselves if present, else their
 * delegate, following the chain if the delegate is away too. Null if nobody.
 */
export function standIn(userId: string, away: Map<string, Absence>, isActive: (id: string) => boolean): string | null {
  const seen = new Set<string>();
  let id: string | null = userId;
  while (id && !seen.has(id)) {
    if (!away.has(id)) return isActive(id) ? id : null;
    seen.add(id);
    id = away.get(id)!.delegateId;
  }
  return null;
}

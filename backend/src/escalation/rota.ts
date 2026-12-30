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
  /** Several shifts a day instead of whole turns. When set, handover, shiftDays and members are not used. */
  shifts?: Shift[] | null;
}

export interface Shift {
  name: string;
  /** Weekdays on which it starts, 0 = Sunday. */
  days: number[];
  /** Local times, "HH:mm". An end at or before the start means the next day. */
  starts: string;
  ends: string;
  /** The next person takes over every this many days, counted from the rota's start date. */
  rotateDays: number;
  members: string[];
}

export interface Turn { userId: string; startsAt: Date; endsAt: Date; shift: string | null }

export interface Override { id: string; userId: string; startsAt: Date; endsAt: Date; createdAt: Date }
export interface Absence { userId: string; delegateId: string | null }

const parseDate = (iso: string): LocalDate => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};
const dayNumber = (d: LocalDate) => Date.UTC(d.y, d.m - 1, d.d) / 86_400_000;
const DAY = 86_400_000;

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

/** Times a shift runs that overlap [from, to), with the number of the turn (whose go it is). */
function occurrences(r: Rota, s: Shift, from: number, to: number): Array<{ start: number; end: number; turn: number }> {
  const first = dayNumber(parseDate(r.startsOn));
  const [starts, ends] = [parseMinutes(s.starts), parseMinutes(s.ends)];
  const found = [];
  // One day early: a night shift that began yesterday may still be running.
  for (let d = addDays(localDateOf(r.timezone, from), -1); dayNumber(d) <= dayNumber(localDateOf(r.timezone, to)); d = addDays(d, 1)) {
    if (dayNumber(d) < first || !s.days.includes(new Date(dayNumber(d) * DAY).getUTCDay())) continue;
    const start = localToUtc(r.timezone, d, starts);
    const end = localToUtc(r.timezone, ends > starts ? d : addDays(d, 1), ends);
    if (end > from && start < to) found.push({ start, end, turn: Math.floor((dayNumber(d) - first) / s.rotateDays) });
  }
  return found;
}

/** Hours of the week that no shift covers, in local time. Empty for whole-turn rotas. */
export function coverageGaps(r: Rota): Array<{ fromDay: number; from: string; toDay: number; to: string }> {
  if (!r.shifts?.length) return [];
  const WEEK = 7 * 1440;
  const covered = new Array<boolean>(WEEK).fill(false);
  for (const s of r.shifts) {
    const start = parseMinutes(s.starts);
    const length = (parseMinutes(s.ends) - start + 1440) % 1440 || 1440;
    for (const day of s.days) for (let m = 0; m < length; m++) covered[(day * 1440 + start + m) % WEEK] = true;
  }
  if (covered.every((c) => !c)) return [{ fromDay: 0, from: '00:00', toDay: 0, to: '00:00' }];
  const at = (m: number) => ({ day: Math.floor((m % WEEK) / 1440), time: `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` });
  const gaps = [];
  for (let m = 0; m < WEEK; m++) {
    // A gap starts where cover ends; following it past Saturday midnight joins the two halves.
    if (covered[m] || !covered[(m + WEEK - 1) % WEEK]) continue;
    let end = m;
    while (!covered[end % WEEK]) end++;
    gaps.push({ fromDay: at(m).day, from: at(m).time, toDay: at(end).day, to: at(end).time });
  }
  return gaps;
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
  if (r.shifts?.length) {
    // Every shift running now, in the order listed; within each, whose turn it is and then the others.
    const running = r.shifts.flatMap((s) => {
      const o = occurrences(r, s, at - DAY, at + 1).find((x) => x.start <= at && at < x.end);
      return o ? s.members.map((_, i) => ({ userId: s.members[(o.turn + i) % s.members.length], override: false, backup: i > 0 })) : [];
    });
    return [...taken.slice(0, 1), ...running.filter((p) => !p.backup), ...running.filter((p) => p.backup)];
  }
  const n = turnAt(r, at);
  const turns = n < 0 ? [] : r.members.map((_, i) => ({ userId: r.members[(n + i) % r.members.length], override: false, backup: i > 0 }));
  return [...taken.slice(0, 1), ...turns];
}

/** The next turns, for display. Overrides are listed separately. */
export function upcomingTurns(r: Rota, from: number, count: number): Turn[] {
  if (r.shifts?.length) {
    return r.shifts
      .flatMap((s) => occurrences(r, s, from, from + 8 * DAY).map((o) => ({ userId: s.members[o.turn % s.members.length], startsAt: new Date(o.start), endsAt: new Date(o.end), shift: s.name })))
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .slice(0, count);
  }
  const first = Math.max(0, turnAt(r, from));
  return Array.from({ length: count }, (_, i) => first + i).map((n) => ({
    userId: r.members[n % r.members.length],
    startsAt: new Date(turnStart(r, n)),
    endsAt: new Date(turnStart(r, n + 1)),
    shift: null,
  }));
}

/**
 * Who stands in for `userId` right now: themselves if present, else their
 * delegate, following the chain if the delegate is away too. Null if nobody.
 */
export function standIn(userId: string, away: ReadonlyMap<string, Absence>, isActive: (id: string) => boolean): string | null {
  const seen = new Set<string>();
  let id: string | null = userId;
  while (id && !seen.has(id)) {
    if (!away.has(id)) return isActive(id) ? id : null;
    seen.add(id);
    id = away.get(id)!.delegateId;
  }
  return null;
}

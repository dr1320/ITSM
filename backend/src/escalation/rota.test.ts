import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Absence, Override, Rota, Shift, coverageGaps, onCallOrder, standIn, turnAt, turnStart, upcomingTurns } from './rota';

const at = (iso: string) => Date.parse(iso);
const weekly: Rota = { timezone: 'Europe/London', handover: '09:00', shiftDays: 7, startsOn: '2026-03-16', members: ['a', 'b', 'c'] }; // a Monday
const who = (r: Rota, iso: string, o: Override[] = []) => onCallOrder(r, at(iso), o)[0]?.userId;

test('turns change at the local handover time, not at midnight', () => {
  assert.equal(who(weekly, '2026-03-16T09:00:00Z'), 'a');
  assert.equal(who(weekly, '2026-03-23T08:59:59Z'), 'a');
  assert.equal(who(weekly, '2026-03-23T09:00:00Z'), 'b');
  assert.equal(who(weekly, '2026-04-06T08:00:00Z'), 'a'); // wraps round
});

test('handover stays at 09:00 local time when the clocks change', () => {
  // UK clocks go forward on 29 March 2026, so 09:00 is 08:00 UTC from then on.
  assert.equal(new Date(turnStart(weekly, 2)).toISOString(), '2026-03-30T08:00:00.000Z');
  assert.equal(who(weekly, '2026-03-30T07:59:00Z'), 'b');
  assert.equal(who(weekly, '2026-03-30T08:00:00Z'), 'c');
});

test('turnAt agrees with turnStart in awkward time zones, for daily turns across a year', () => {
  for (const timezone of ['Asia/Kolkata', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Kiritimati']) {
    const r: Rota = { ...weekly, timezone, handover: '02:30', shiftDays: 1, startsOn: '2026-01-01' };
    for (let n = 0; n < 366; n++) {
      const s = turnStart(r, n);
      assert.equal(turnAt(r, s), n, `${timezone} turn ${n}`);
      assert.equal(turnAt(r, s - 1), n - 1, `${timezone} just before turn ${n}`);
    }
  }
});

test('nobody is on call before the rota starts', () => {
  assert.deepEqual(onCallOrder(weekly, at('2026-03-16T08:59:00Z'), []), []);
});

test('an override wins while it lasts, the newest first, and the others are backup', () => {
  const o = (id: string, userId: string, from: string, to: string, created: string): Override => ({ id, userId, startsAt: new Date(from), endsAt: new Date(to), createdAt: new Date(created) });
  const list = [
    o('1', 'x', '2026-03-17T00:00:00Z', '2026-03-18T00:00:00Z', '2026-03-01T00:00:00Z'),
    o('2', 'y', '2026-03-17T12:00:00Z', '2026-03-18T00:00:00Z', '2026-03-02T00:00:00Z'),
  ];
  assert.equal(who(weekly, '2026-03-17T01:00:00Z', list), 'x');
  assert.equal(who(weekly, '2026-03-17T13:00:00Z', list), 'y');
  assert.equal(who(weekly, '2026-03-18T00:00:00Z', list), 'a');
  assert.deepEqual(onCallOrder(weekly, at('2026-03-17T13:00:00Z'), list).map((p) => p.userId), ['y', 'a', 'b', 'c']);
});

test('upcoming turns join up without gaps', () => {
  const turns = upcomingTurns(weekly, at('2026-03-25T12:00:00Z'), 4);
  assert.deepEqual(turns.map((t) => t.userId), ['b', 'c', 'a', 'b']);
  for (let i = 1; i < turns.length; i++) assert.equal(turns[i].startsAt.getTime(), turns[i - 1].endsAt.getTime());
  assert.equal(upcomingTurns(weekly, at('2026-01-01T00:00:00Z'), 1)[0].userId, 'a'); // not started yet
});

test('cover follows the chain of delegates and survives loops', () => {
  const away = (pairs: Array<[string, string | null]>) => new Map<string, Absence>(pairs.map(([userId, delegateId]) => [userId, { userId, delegateId }]));
  const all = () => true;
  assert.equal(standIn('a', away([]), all), 'a');
  assert.equal(standIn('a', away([['a', 'b']]), all), 'b');
  assert.equal(standIn('a', away([['a', 'b'], ['b', 'c']]), all), 'c');
  assert.equal(standIn('a', away([['a', null]]), all), null);
  assert.equal(standIn('a', away([['a', 'b'], ['b', 'a']]), all), null);
  assert.equal(standIn('a', away([['a', 'b']]), (id) => id !== 'b'), null); // delegate has left
});

const all = [0, 1, 2, 3, 4, 5, 6];
const shift = (name: string, starts: string, ends: string, members: string[], days = all, rotateDays = 7): Shift => ({ name, starts, ends, members, days, rotateDays });
const threeShifts: Rota = {
  timezone: 'Asia/Kolkata', handover: '09:00', shiftDays: 7, startsOn: '2027-01-04', members: ['a'], // a Monday
  shifts: [shift('Morning', '06:00', '14:00', ['m1', 'm2']), shift('Evening', '14:00', '22:00', ['e1', 'e2']), shift('Night', '22:00', '06:00', ['n1', 'n2'])],
};

test('several shifts a day: the right one at each hour, and nights belong to the day they start', () => {
  assert.equal(who(threeShifts, '2027-01-04T06:00:00+05:30'), 'm1');
  assert.equal(who(threeShifts, '2027-01-04T13:59:59+05:30'), 'm1');
  assert.equal(who(threeShifts, '2027-01-04T14:00:00+05:30'), 'e1');
  assert.equal(who(threeShifts, '2027-01-05T03:00:00+05:30'), 'n1');
  // Week two begins on Monday the 11th, but the night that started on Sunday is still week one's.
  assert.equal(who(threeShifts, '2027-01-11T05:59:00+05:30'), 'n1');
  assert.equal(who(threeShifts, '2027-01-11T06:00:00+05:30'), 'm2');
  assert.equal(who(threeShifts, '2027-01-11T23:00:00+05:30'), 'n2');
  assert.equal(who(threeShifts, '2027-01-04T05:00:00+05:30'), undefined); // not started
});

test('backups come from the running shift only', () => {
  assert.deepEqual(onCallOrder(threeShifts, at('2027-01-04T15:00:00+05:30'), []).map((p) => [p.userId, p.backup]), [['e1', false], ['e2', true]]);
});

test('weekday and weekend patterns, and hours nobody covers', () => {
  const office: Rota = { ...threeShifts, shifts: [shift('Office', '09:00', '17:00', ['o'], [1, 2, 3, 4, 5]), shift('Weekend', '00:00', '00:00', ['w'], [0, 6])] };
  assert.equal(who(office, '2027-01-08T16:59:00+05:30'), 'o');
  assert.equal(who(office, '2027-01-08T17:00:00+05:30'), undefined);
  assert.equal(who(office, '2027-01-09T00:00:00+05:30'), 'w'); // equal times = a full day
  const gaps = coverageGaps(office);
  assert.deepEqual(gaps[0], { fromDay: 1, from: '00:00', toDay: 1, to: '09:00' });
  assert.deepEqual(gaps[gaps.length - 1], { fromDay: 5, from: '17:00', toDay: 6, to: '00:00' });
  assert.equal(gaps.length, 6);
  assert.deepEqual(coverageGaps(threeShifts), []);
  assert.deepEqual(coverageGaps(weekly), []);
});

test('a gap across the end of the week is reported once', () => {
  const r: Rota = { ...threeShifts, shifts: [shift('Days', '08:00', '20:00', ['d'])] };
  const gaps = coverageGaps(r);
  assert.equal(gaps.length, 7);
  assert.ok(gaps.some((g) => g.fromDay === 6 && g.from === '20:00' && g.toDay === 0 && g.to === '08:00'));
});

test('shifts keep their local times when the clocks change', () => {
  const uk: Rota = { ...threeShifts, timezone: 'Europe/London', startsOn: '2026-03-23', shifts: [shift('Night', '22:00', '06:00', ['n'])] };
  const night = upcomingTurns(uk, at('2026-03-28T23:00:00Z'), 1)[0]; // clocks go forward at 01:00
  assert.equal(night.startsAt.toISOString(), '2026-03-28T22:00:00.000Z');
  assert.equal(night.endsAt.toISOString(), '2026-03-29T05:00:00.000Z'); // 06:00 BST, one hour shorter
});

test('coming shifts are listed in time order, including the one running', () => {
  const turns = upcomingTurns(threeShifts, at('2027-01-04T15:00:00+05:30'), 5);
  assert.deepEqual(turns.map((t) => t.shift), ['Evening', 'Night', 'Morning', 'Evening', 'Night']);
});

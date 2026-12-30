import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Absence, Override, Rota, onCallOrder, standIn, turnAt, turnStart, upcomingTurns } from './rota';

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

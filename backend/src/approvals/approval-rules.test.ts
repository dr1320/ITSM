import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalRow, People, approvers, blocked, standing } from './approval-rules';

const people = (o: { roles?: Record<string, string[]>; gone?: string[]; away?: Record<string, string | null> } = {}): People => ({
  holders: (r) => (o.roles ?? { change_manager: ['cm1', 'cm2'], tenant_admin: ['adm'] })[r] ?? [],
  active: (id) => !(o.gone ?? []).includes(id),
  away: new Map(Object.entries(o.away ?? {}).map(([userId, delegateId]) => [userId, { userId, delegateId }])),
});
const role = { approver_role: 'change_manager', approver_id: null };
const named = { approver_role: 'manager', approver_id: 'boss' };

test('holders of the role are asked; administrators may also decide', () => {
  assert.deepEqual(approvers(role, 'x', people()), { ask: ['cm1', 'cm2'], may: ['cm1', 'cm2', 'adm'] });
});

test('nobody approves their own request', () => {
  assert.deepEqual(approvers(role, 'cm1', people()), { ask: ['cm2'], may: ['cm2', 'adm'] });
  assert.deepEqual(approvers({ ...named, approver_id: 'x' }, 'x', people()).may, ['adm']);
  assert.ok(!approvers(role, 'adm', people()).may.includes('adm'));
});

test('unless they are the only one who could', () => {
  assert.deepEqual(approvers(role, 'adm', people({ roles: { tenant_admin: ['adm'] } })), { ask: ['adm'], may: ['adm'] });
});

test('no manager, or one who left: administrators are asked', () => {
  assert.deepEqual(approvers({ ...named, approver_id: null }, 'x', people()).ask, ['adm']);
  assert.deepEqual(approvers(named, 'x', people({ gone: ['boss'] })).ask, ['adm']);
});

test('someone away: the stand-in is asked, but never the requester', () => {
  assert.deepEqual(approvers(named, 'x', people({ away: { boss: 'deputy' } })), { ask: ['deputy'], may: ['boss', 'deputy', 'adm'] });
  assert.deepEqual(approvers(named, 'x', people({ away: { boss: 'x' } })).ask, ['boss']);
  assert.deepEqual(approvers(role, 'x', people({ away: { cm1: null } })).ask, ['cm2']);
});

const row = (stage: number, decision: ApprovalRow['decision'], round = 1): ApprovalRow => ({ id: `${round}${stage}${decision}`, round, stage, decision, approver_role: 'manager', approver_id: null });

test('stages run in order, and everyone in a stage must agree', () => {
  assert.equal(standing([]).status, 'none');
  assert.deepEqual(standing([row(1, 'pending'), row(2, 'pending')]).active.map((r) => r.stage), [1]);
  assert.deepEqual(standing([row(1, 'approved'), row(1, 'pending'), row(2, 'pending')]).active.length, 1);
  assert.equal(standing([row(1, 'approved'), row(2, 'approved')]).status, 'approved');
  assert.equal(standing([row(1, 'approved'), row(2, 'rejected')]).status, 'rejected');
});

test('only the latest round counts', () => {
  assert.equal(standing([row(1, 'rejected', 1), row(1, 'pending', 2)]).status, 'pending');
  assert.equal(standing([row(1, 'rejected', 1), row(1, 'approved', 2)]).status, 'approved');
});

test('what waits for approval', () => {
  assert.ok(blocked('in_progress', 'pending', 'normal'));
  assert.ok(blocked('in_progress', 'pending', null)); // a request
  assert.ok(blocked('in_progress', 'rejected', 'emergency'));
  assert.equal(blocked('in_progress', 'pending', 'emergency'), null);
  assert.ok(blocked('closed', 'pending', 'emergency'));
  for (const to of ['in_progress', 'closed']) assert.equal(blocked(to, 'approved', 'normal') ?? blocked(to, 'none', null), null);
  assert.equal(blocked('cancelled', 'pending', 'normal'), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passwordProblem, temporaryPassword } from './password';

const who = { email: 'priya.sharma@acme.com', name: 'Priya Sharma' };

test('long, ordinary phrases are fine; no symbol rules', () => {
  assert.equal(passwordProblem('green river tablet', who), null);
  assert.equal(passwordProblem('हरी नदी का पुल', who), null);
});

test('short, repetitive, common, personal and over-long ones are refused', () => {
  for (const p of ['short1!', 'aaaaaaaaaaaa', 'MyPassword2027', 'xx-Sharma-2027-xx', 'a1b2c3d4e5'.repeat(8)]) assert.ok(passwordProblem(p, who), p);
});

test('temporary passwords are acceptable and differ', () => {
  const many = Array.from({ length: 50 }, temporaryPassword);
  assert.equal(new Set(many).size, 50);
  for (const p of many) assert.match(p, /^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
});

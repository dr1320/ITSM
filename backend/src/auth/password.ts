import { randomInt } from 'node:crypto';

export const BCRYPT_ROUNDS = 12;
const MIN = 10;
/** bcrypt ignores everything after 72 bytes, so longer passwords would be weaker than they look. */
const MAX_BYTES = 72;
const COMMON = ['password', 'qwerty', '12345678', 'welcome', 'letmein', 'iloveyou', 'abc123', 'changeme'];

/** Why a new password is not acceptable, or null. Length matters most; no rules about symbols. */
export function passwordProblem(password: string, about: { email: string; name: string }): string | null {
  if (password.length < MIN) return `Use at least ${MIN} characters. Several words in a row work well.`;
  if (Buffer.byteLength(password) > MAX_BYTES) return `Use at most ${MAX_BYTES} characters`;
  const lower = password.toLowerCase();
  if (new Set(lower).size < 5) return 'Use more different characters';
  if (COMMON.some((c) => lower.includes(c))) return 'That contains a very common password. Choose something else.';
  const own = [about.email.split('@')[0], ...about.name.split(/\s+/)].map((s) => s.toLowerCase()).filter((s) => s.length >= 4);
  if (own.some((s) => lower.includes(s))) return 'Do not use your name or email address in the password';
  return null;
}

/** For handing out once: easy to read aloud, about 77 bits of randomness. */
export function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i
  const block = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  return [block(), block(), block(), block()].join('-').slice(0, 19);
}

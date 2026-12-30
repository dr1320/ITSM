'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth-context';
import { ROLE_LABEL } from '@/lib/types';

export default function AccountPage() {
  const { user, isLoading, isAuthenticated, changePassword } = useAuth();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) router.replace('/auth/login');
  }, [isLoading, isAuthenticated, router]);
  if (!user) return null;
  const first = !!user.mustChangePassword;

  const submit = async () => {
    if (next !== again) return setError('The two new passwords are not the same');
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      if (first) return router.replace('/workspace');
      setDone(true);
      setCurrent('');
      setNext('');
      setAgain('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-lg space-y-6 p-6">
      <header>
        {!first && <Link href="/workspace" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Workspace</Link>}
        <h1 className="mt-2 text-2xl font-bold tracking-tight">{first ? 'Choose your own password' : 'My account'}</h1>
        <p className="text-sm text-muted-foreground">{first ? 'You signed in with a temporary password. Replace it to continue.' : `${user.name}, ${user.email}, ${user.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}`}</p>
      </header>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Password</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <input type="text" autoComplete="username" value={user.email} readOnly hidden />
            <label className="block space-y-1 text-sm">{first ? 'Temporary password' : 'Current password'}<Input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
            <label className="block space-y-1 text-sm">New password<Input type="password" autoComplete="new-password" required minLength={10} value={next} onChange={(e) => setNext(e.target.value)} /></label>
            <p className="text-xs text-muted-foreground">At least 10 characters. Several words in a row work well. Do not use your name.</p>
            <label className="block space-y-1 text-sm">New password again<Input type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} /></label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {done && <p role="status" className="text-sm text-green-700">Password changed. You were signed out everywhere else.</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

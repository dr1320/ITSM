'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { approvalsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { CHANGE_LABEL, MyApprovals } from '@/lib/types';

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function ApprovalsPage() {
  const { isLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<MyApprovals | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => approvalsApi.mine().then(setData).catch((e: Error) => setError(e.message)), []);
  useEffect(() => {
    if (!isLoading && !isAuthenticated) router.replace('/auth/login');
    if (isAuthenticated) void load();
  }, [isLoading, isAuthenticated, router, load]);
  if (!isAuthenticated) return null;

  const list = (items: MyApprovals['waiting']) => (
    <ul className="divide-y">
      {items.map((a) => (
        <li key={a.id}>
          <Link href={`/workspace?ticket=${a.ticketId}`} className="block space-y-1 rounded px-2 py-3 hover:bg-muted/50">
            <span className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono text-xs text-muted-foreground">{a.number}</span>
              <span className="font-medium">{a.title}</span>
              {a.changeType === 'emergency' && <Badge variant="destructive">Emergency</Badge>}
            </span>
            <span className="block text-xs text-muted-foreground">
              {a.changeType ? CHANGE_LABEL[a.changeType] : 'Request'} from {a.requester}, asked {time(a.since)}
              {a.plannedStart && `, planned ${time(a.plannedStart)}`}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
  const forMe = data?.waiting.filter((a) => a.forMe) ?? [];
  const others = data?.waiting.filter((a) => !a.forMe) ?? [];

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <Link href="/workspace" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Workspace</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Approvals</h1>
        <p className="text-sm text-muted-foreground">Open one to read the plan and decide.</p>
      </header>
      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Waiting for you</CardTitle></CardHeader>
        <CardContent>{!data ? <p className="text-sm text-muted-foreground">Loading…</p> : forMe.length ? list(forMe) : <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>}</CardContent>
      </Card>
      {others.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Waiting for others</CardTitle>
            <p className="text-sm text-muted-foreground">Someone else has been asked. You may decide if they cannot.</p>
          </CardHeader>
          <CardContent>{list(others)}</CardContent>
        </Card>
      )}
      {data && data.decided.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Decided by you</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {data.decided.map((d) => (
                <li key={d.id}>
                  <Link href={`/workspace?ticket=${d.ticketId}`} className="hover:underline"><span className="font-mono text-xs text-muted-foreground">{d.number}</span> {d.title}</Link>
                  <span className="text-muted-foreground">: {d.decision}, {time(d.decidedAt)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </main>
  );
}

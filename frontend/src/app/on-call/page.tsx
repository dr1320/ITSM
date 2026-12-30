'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, PhoneCall, Trash2 } from 'lucide-react';
import { RotaEditor } from '@/components/rota-editor';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { onCallApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { OnCallOverview } from '@/lib/types';

type Group = OnCallOverview['groups'][number];
type Run = (action: () => Promise<OnCallOverview>) => Promise<boolean>;

const field = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function gapText(gaps: Group['gaps']): string {
  const [g] = gaps;
  if (gaps.length === 7 && gaps.every((x) => x.from === g.from && x.to === g.to)) return `${g.from} to ${g.to} on any day`;
  return gaps.map((x) => `${DAY_NAMES[x.fromDay]} ${x.from} to ${DAY_NAMES[x.toDay]} ${x.to}`).join('; ');
}

function Period({ submit, busy, onSubmit, children }: { submit: string; busy: boolean; onSubmit: (p: { startsAt: string; endsAt: string }) => void; children?: React.ReactNode }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ startsAt: new Date(from).toISOString(), endsAt: new Date(to).toISOString() });
      }}
    >
      {children}
      <label className="space-y-1 text-xs text-muted-foreground">From<Input required type="datetime-local" className="text-foreground" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-muted-foreground">Until<Input required type="datetime-local" className="text-foreground" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      <Button type="submit" size="sm" disabled={busy || !from || !to}>{submit}</Button>
    </form>
  );
}

export default function OnCallPage() {
  const { user, isLoading, isAuthenticated } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<OnCallOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ group: string; form: 'rota' | 'cover' } | null>(null);
  const [cover, setCover] = useState('');
  const [away, setAway] = useState('');
  const [delegate, setDelegate] = useState('');

  const admin = !!user?.roles.includes('tenant_admin');
  const staff = !!user?.roles.some((r) => r !== 'end_user');

  useEffect(() => {
    if (!isLoading && (!isAuthenticated || (user && !staff))) router.replace(isAuthenticated ? '/workspace' : '/auth/login');
  }, [isLoading, isAuthenticated, user, staff, router]);

  const run = useCallback<Run>(async (action) => {
    setBusy(true);
    setError(null);
    try {
      setData(await action());
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (staff) void run(onCallApi.overview);
  }, [staff, run]);

  const names = useMemo(() => new Map(data?.staff.map((s) => [s.id, s.name])), [data]);
  const name = (id: string) => names.get(id) ?? 'Former colleague';
  if (!user || !staff) return null;

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <header>
        <Link href="/workspace" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Workspace</Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">On call</h1>
        <p className="text-sm text-muted-foreground">Who answers for each group, and who covers for people who are away. Times are shown in your time zone.</p>
      </header>
      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
      {!data && !error && <p className="text-sm text-muted-foreground">Loading…</p>}

      {data?.groups.map((g) => {
        const mine = g.members.some((m) => m.id === user.id);
        const form = open?.group === g.id ? open.form : null;
        return (
          <Card key={g.id}>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">{g.name}</CardTitle>
              <div className="flex gap-2">
                {g.rota && (mine || admin) && <Button size="sm" variant="outline" onClick={() => { setCover(user.id); setOpen(form === 'cover' ? null : { group: g.id, form: 'cover' }); }}>Take over a period</Button>}
                {admin && g.members.length > 0 && <Button size="sm" variant="outline" onClick={() => setOpen(form === 'rota' ? null : { group: g.id, form: 'rota' })}>{g.rota ? 'Edit rota' : 'Set up rota'}</Button>}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {form !== 'rota' && !g.rota && <p className="text-sm text-muted-foreground">{g.members.length ? `No rota. Alerts go to everyone in the group (${g.members.length} ${g.members.length === 1 ? 'person' : 'people'}).` : 'This group has no members.'}</p>}
              {g.rota && (
                <p className="flex items-center gap-2 text-sm">
                  <PhoneCall className="h-4 w-4 text-green-600" aria-hidden />
                  {g.now.length ? g.now.map((p) => `${p.name} (${p.why})`).join(', ') : 'Nobody can be reached'}
                </p>
              )}
              {g.gaps.length > 0 && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                  <p>No shift covers {gapText(g.gaps)} ({g.rota?.timezone}). The whole group is alerted then.</p>
                </div>
              )}
              {form === 'rota' && <RotaEditor key={g.id} group={g} run={run} onDone={() => setOpen(null)} />}
              {form === 'cover' && (
                <Period submit="Take over" busy={busy} onSubmit={async (p) => { if (await run(() => onCallApi.takeOver(g.id, { userId: cover, ...p }))) setOpen(null); }}>
                  {admin && (
                    <label className="space-y-1 text-xs text-muted-foreground">Who
                      <select className={`${field} block text-foreground`} value={cover} onChange={(e) => setCover(e.target.value)}>
                        {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </label>
                  )}
                </Period>
              )}
              {g.rota && (
                <div className="grid gap-4 text-sm md:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Coming turns</p>
                    <ul className="mt-1 space-y-0.5">{g.turns.map((t) => <li key={`${t.startsAt}-${t.shift}`}>{time(t.startsAt)}: {name(t.userId)}{t.shift && <span className="text-muted-foreground"> ({t.shift})</span>}</li>)}</ul>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Taken over</p>
                    {g.overrides.length === 0 && <p className="mt-1 text-muted-foreground">Nothing planned</p>}
                    <ul className="mt-1 space-y-0.5">
                      {g.overrides.map((o) => (
                        <li key={o.id} className="flex items-center gap-1">
                          <span>{name(o.userId)}: {time(o.startsAt)} to {time(o.endsAt)}</span>
                          {(admin || o.userId === user.id) && <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${name(o.userId)}'s takeover`} onClick={() => void run(() => onCallApi.removeOverride(o.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      {data && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Holidays and absences</CardTitle>
            <p className="text-sm text-muted-foreground">While someone is away, their escalations go to the person covering. No reason is asked or stored.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <Period submit="Add" busy={busy} onSubmit={(p) => void run(() => onCallApi.addAbsence({ userId: admin && away ? away : undefined, delegateId: delegate || undefined, ...p }))}>
              {admin && (
                <label className="space-y-1 text-xs text-muted-foreground">Who is away
                  <select className={`${field} block text-foreground`} value={away || user.id} onChange={(e) => setAway(e.target.value)}>
                    {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              )}
              <label className="space-y-1 text-xs text-muted-foreground">Covered by
                <select className={`${field} block text-foreground`} value={delegate} onChange={(e) => setDelegate(e.target.value)}>
                  <option value="">Nobody in particular</option>
                  {data.staff.filter((s) => s.id !== (admin && away ? away : user.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            </Period>
            <ul className="space-y-1 text-sm">
              {data.absences.length === 0 && <li className="text-muted-foreground">Nobody is away or planning to be.</li>}
              {data.absences.map((a) => (
                <li key={a.id} className="flex items-center gap-1">
                  <span><strong className="font-medium">{name(a.userId)}</strong> {time(a.startsAt)} to {time(a.endsAt)}, {a.delegateId ? `covered by ${name(a.delegateId)}` : 'no cover named'}</span>
                  {(admin || a.userId === user.id) && <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${name(a.userId)}'s absence`} onClick={() => void run(() => onCallApi.removeAbsence(a.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </main>
  );
}

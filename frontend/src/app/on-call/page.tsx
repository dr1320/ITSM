'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, PhoneCall, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { onCallApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { OnCallOverview, Rota } from '@/lib/types';

type Group = OnCallOverview['groups'][number];
type Run = (action: () => Promise<OnCallOverview>) => Promise<boolean>;

const field = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const zones: string[] = typeof Intl.supportedValuesOf === 'function' ? ['UTC', ...Intl.supportedValuesOf('timeZone')] : ['UTC'];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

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

function RotaEditor({ group, onDone, run }: { group: Group; onDone: () => void; run: Run }) {
  const [rota, setRota] = useState<Rota>(
    group.rota ?? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', handover: '09:00', shiftDays: 7, startsOn: today(), members: group.members.map((m) => m.id) },
  );
  const set = (change: Partial<Rota>) => setRota((r) => ({ ...r, ...change }));
  const name = (id: string) => group.members.find((m) => m.id === id)?.name;
  const move = (i: number, by: number) => {
    const members = [...rota.members];
    [members[i], members[i + by]] = [members[i + by], members[i]];
    set({ members });
  };
  const inRota = rota.members.filter((id) => name(id)); // people who left the group are dropped on save
  const others = group.members.filter((m) => !rota.members.includes(m.id));

  return (
    <form
      className="space-y-4 rounded-lg border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => onCallApi.setRota(group.id, { ...rota, members: inRota }))) onDone();
      }}
    >
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1 text-xs text-muted-foreground">Turn length
          <select className={`${field} block text-foreground`} value={rota.shiftDays} onChange={(e) => set({ shiftDays: Number(e.target.value) })}>
            {Array.from(new Set([1, 7, 14, 28, rota.shiftDays])).sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : d % 7 === 0 ? `${d / 7} week${d > 7 ? 's' : ''}` : `${d} days`}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">Starts on<Input required type="date" className="text-foreground" value={rota.startsOn} onChange={(e) => set({ startsOn: e.target.value })} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Handover at<Input required type="time" className="text-foreground" value={rota.handover} onChange={(e) => set({ handover: e.target.value })} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Time zone
          <select className={`${field} block max-w-56 text-foreground`} value={rota.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {Array.from(new Set([rota.timezone, ...zones])).map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Order of turns</p>
        <ol className="mt-1 space-y-1">
          {inRota.map((id, i) => (
            <li key={id} className="flex items-center gap-1 text-sm">
              <span className="w-6 text-muted-foreground">{i + 1}.</span>
              <span className="flex-1">{name(id)}</span>
              <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name(id)} up`} disabled={i === 0} onClick={() => move(rota.members.indexOf(id), -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name(id)} down`} disabled={i === inRota.length - 1} onClick={() => move(rota.members.indexOf(id), 1)}><ArrowDown className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name(id)}`} onClick={() => set({ members: rota.members.filter((m) => m !== id) })}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ol>
        {others.length > 0 && (
          <select aria-label="Add a person" className={`${field} mt-2`} value="" onChange={(e) => set({ members: [...rota.members, e.target.value] })}>
            <option value="" disabled>Add a person…</option>
            {others.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={inRota.length === 0}>Save rota</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
        {group.rota && (
          <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={async () => { if (window.confirm(`Remove the on-call rota of ${group.name}? The whole group is alerted instead.`) && (await run(() => onCallApi.removeRota(group.id)))) onDone(); }}>
            Remove rota
          </Button>
        )}
      </div>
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
                    <ul className="mt-1 space-y-0.5">{g.turns.map((t) => <li key={t.startsAt}>{time(t.startsAt)}: {name(t.userId)}</li>)}</ul>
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

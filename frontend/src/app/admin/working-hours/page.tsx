'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { workingHoursApi } from '@/lib/api';
import { localZone, zones } from '@/lib/time-zones';
import type { DeadlinePreview, WorkingCalendar, WorkingHours } from '@/lib/types';

type Draft = Omit<WorkingCalendar, 'id' | 'version' | 'openNow' | 'openClocks'>;

const field = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const DAYS: Array<[number, string]> = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
const OFFICE = { start: '09:00', end: '17:00' };
const when = (iso: string | null, timeZone: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'none';
const target = (minutes: number) => (minutes % 60 ? `${minutes} min` : `${minutes / 60} h`);
/** Time fields cannot show "24:00"; an end of "00:00" means the same. */
const shown = (end: string) => (end === '24:00' ? '00:00' : end);
const note = (start: string, end: string) => (start === '00:00' && shown(end) === '00:00' ? 'all day' : shown(end) <= start && shown(end) !== '00:00' ? 'ends next day' : '');

function Moves({ preview, timezone }: { preview: DeadlinePreview; timezone: string }) {
  if (preview.total === 0) return <p className="text-sm text-muted-foreground">No open ticket gets a different deadline.</p>;
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">{preview.total} {preview.total === 1 ? 'deadline moves' : 'deadlines move'}</p>
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {preview.changes.map((c) => (
          <li key={`${c.number}-${c.metric}`}>
            {c.number} <span className="text-muted-foreground">{c.metric}</span>: {when(c.from, timezone)} → <strong className="font-medium">{when(c.to, timezone)}</strong>
          </li>
        ))}
      </ul>
      {preview.total > preview.changes.length && <p className="text-xs text-muted-foreground">Showing the first {preview.changes.length}.</p>}
      <p className="text-xs text-muted-foreground">Times in {timezone}. Time already used is kept, and missed deadlines keep their date.</p>
    </div>
  );
}

function CalendarEditor({ calendar, onSaved, onCancel, onError }: { calendar: WorkingCalendar | null; onSaved: (w: WorkingHours, message: string) => void; onCancel: () => void; onError: (e: unknown) => void }) {
  const [draft, setDraft] = useState<Draft>(
    calendar ?? { name: '', timezone: localZone(), week: Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, [{ ...OFFICE }]])), holidays: [] },
  );
  const [preview, setPreview] = useState<DeadlinePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...change }));
    setPreview(null); // it no longer describes what would be saved
  };
  const day = (d: number) => draft.week[d] ?? [];
  const setDay = (d: number, list: Array<{ start: string; end: string }>) => set({ week: { ...draft.week, [d]: list } });
  const setPeriod = (d: number, i: number, change: Partial<{ start: string; end: string }>) => setDay(d, day(d).map((p, x) => (x === i ? { ...p, ...change } : p)));
  const setHoliday = (i: number, change: Partial<{ day: string; name: string }>) => set({ holidays: draft.holidays.map((h, x) => (x === i ? { ...h, ...change } : h)) });

  const submit = async () => {
    setBusy(true);
    try {
      const body = { name: draft.name, timezone: draft.timezone, week: draft.week, holidays: draft.holidays };
      if (!calendar) onSaved(await workingHoursApi.create(body), `${draft.name} added`);
      else {
        // Show which deadlines would move before anything is changed.
        const result = preview ?? (await workingHoursApi.preview(calendar.id, body));
        if (!preview && result.total > 0) setPreview(result);
        else {
          const saved = await workingHoursApi.update(calendar.id, { ...body, version: calendar.version });
          onSaved(saved, `${draft.name} saved${saved.moved ? `, ${saved.moved} ${saved.moved === 1 ? 'deadline' : 'deadlines'} moved` : ''}`);
        }
      }
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1 text-xs text-muted-foreground">Name<Input required maxLength={100} className="text-foreground" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Time zone
          <select className={`${field} block max-w-56 text-foreground`} value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {zones(draft.timezone).map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
      </div>

      <div className="divide-y rounded-lg border">
        {DAYS.map(([d, label]) => (
          <div key={d} className="flex flex-wrap items-start gap-x-4 gap-y-2 p-3 text-sm">
            <span className="w-24 pt-2 font-medium">{label}</span>
            <div className="flex-1 space-y-2">
              {day(d).length === 0 && <p className="pt-2 text-muted-foreground">Closed</p>}
              {day(d).map((p, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Input required type="time" className="w-32" aria-label={`${label} from`} value={p.start} onChange={(e) => setPeriod(d, i, { start: e.target.value })} />
                  <span>to</span>
                  <Input required type="time" className="w-32" aria-label={`${label} until`} value={shown(p.end)} onChange={(e) => setPeriod(d, i, { end: e.target.value })} />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${label} ${p.start}`} onClick={() => setDay(d, day(d).filter((_, x) => x !== i))}><Trash2 className="h-4 w-4" /></Button>
                  <span className="text-xs text-muted-foreground">{note(p.start, p.end)}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-1">
              <Button type="button" variant="ghost" size="sm" aria-label={`Add hours on ${label}`} onClick={() => setDay(d, [...day(d), { ...OFFICE }])}><Plus className="mr-1 h-4 w-4" />Add hours</Button>
            </div>
          </div>
        ))}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => set({ week: { ...draft.week, ...Object.fromEntries([2, 3, 4, 5].map((x) => [x, day(1).map((p) => ({ ...p }))])) } })}><Copy className="mr-1 h-4 w-4" />Copy Monday to Tuesday–Friday</Button>

      <div className="space-y-2">
        <p className="text-sm font-medium">Holidays</p>
        {draft.holidays.length === 0 && <p className="text-sm text-muted-foreground">None. Days added here count as closed.</p>}
        {draft.holidays.map((h, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input required type="date" className="w-40" aria-label="Holiday date" value={h.day} onChange={(e) => setHoliday(i, { day: e.target.value })} />
            <Input required maxLength={100} className="w-56" aria-label="Holiday name" placeholder="Name" value={h.name} onChange={(e) => setHoliday(i, { name: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove holiday ${h.name}`} onClick={() => set({ holidays: draft.holidays.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => set({ holidays: [...draft.holidays, { day: '', name: '' }] })}><Plus className="mr-1 h-4 w-4" />Add holiday</Button>
      </div>

      {preview && <Moves preview={preview} timezone={draft.timezone} />}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{preview ? 'Save and move deadlines' : 'Save'}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function summary(c: WorkingCalendar): string[] {
  const text = (d: number) => (c.week[d] ?? []).map((p) => (note(p.start, p.end) === 'all day' ? 'all day' : `${p.start}–${p.end}`)).join(', ') || 'closed';
  const groups: Array<{ from: string; to: string; hours: string }> = [];
  for (const [d, label] of DAYS) {
    const last = groups[groups.length - 1];
    if (last && last.hours === text(d)) last.to = label;
    else groups.push({ from: label, to: label, hours: text(d) });
  }
  return groups.map((g) => `${g.from === g.to ? g.from : `${g.from.slice(0, 3)}–${g.to.slice(0, 3)}`}: ${g.hours}`);
}

export default function WorkingHoursPage() {
  const [data, setData] = useState<WorkingHours | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ policy: string; calendar: string; preview: DeadlinePreview } | null>(null);

  const fail = useCallback((e: unknown) => { setMessage(null); setError(e instanceof Error ? e.message : 'That did not work'); }, []);
  const saved = (w: WorkingHours, text: string) => { setData(w); setError(null); setMessage(text); setEditing(null); setChoice(null); };
  useEffect(() => { workingHoursApi.overview().then(setData).catch(fail); }, [fail]);

  const choose = async (policy: string, calendar: string) => {
    try {
      setError(null);
      const preview = await workingHoursApi.previewPolicy(policy, calendar);
      if (preview.total > 0) setChoice({ policy, calendar, preview });
      else saved(await workingHoursApi.setPolicy(policy, calendar), 'SLA saved');
    } catch (e) { fail(e); }
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Working hours</h1>
        <p className="text-sm text-muted-foreground">SLA deadlines only count time inside these hours. When you change them, open tickets move to the new hours.</p>
      </header>
      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-green-600/30 bg-green-600/10 px-4 py-3 text-sm">{message}</div>}
      {!data && !error && <p className="text-sm text-muted-foreground">Loading…</p>}

      {data?.calendars.map((c) => (
        <Card key={c.id}>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">{c.name}<Badge variant={c.openNow ? 'default' : 'secondary'}>{c.openNow ? 'Open now' : 'Closed now'}</Badge></CardTitle>
            {editing !== c.id && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" aria-label={`Edit ${c.name}`} onClick={() => { setEditing(c.id); setMessage(null); setError(null); }}>Edit</Button>
                {!data.policies.some((p) => p.calendarId === c.id) && (
                  <Button size="sm" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => { if (window.confirm(`Delete the working hours "${c.name}"?`)) workingHoursApi.remove(c.id).then((w) => saved(w, `${c.name} deleted`)).catch(fail); }}>Delete</Button>
                )}
              </div>
            )}
          </CardHeader>
          <CardContent>
            {editing === c.id ? (
              <CalendarEditor key={`${c.id}-${c.version}`} calendar={c} onSaved={saved} onCancel={() => setEditing(null)} onError={fail} />
            ) : (
              <div className="space-y-1 text-sm">
                <p className="text-muted-foreground">{c.timezone}</p>
                {summary(c).map((line) => <p key={line}>{line}</p>)}
                <p className="text-muted-foreground">{c.holidays.length ? `Holidays: ${c.holidays.map((h) => `${h.name} (${h.day})`).join(', ')}` : 'No holidays'}</p>
              </div>
            )}
          </CardContent>
        </Card>
      ))}

      {data && (editing === 'new' ? (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">New working hours</CardTitle></CardHeader>
          <CardContent><CalendarEditor calendar={null} onSaved={saved} onCancel={() => setEditing(null)} onError={fail} /></CardContent>
        </Card>
      ) : (
        <Button variant="outline" size="sm" onClick={() => { setEditing('new'); setMessage(null); setError(null); }}><Plus className="mr-1 h-4 w-4" />Add working hours</Button>
      ))}

      {data && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Which SLA uses which hours</CardTitle>
          </CardHeader>
          <CardContent className="divide-y">
            {data.policies.map((p) => (
              <div key={p.id} className="space-y-2 py-2 text-sm">
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span>{p.name} <span className="text-xs text-muted-foreground">{p.ticketType}, {p.metric}, {target(p.targetMinutes)}</span></span>
                  <select className={field} aria-label={`Hours for ${p.name}`} value={choice?.policy === p.id ? choice.calendar : p.calendarId} onChange={(e) => void choose(p.id, e.target.value)}>
                    {data.calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                {choice?.policy === p.id && (
                  <>
                    <Moves preview={choice.preview} timezone={data.calendars.find((c) => c.id === choice.calendar)?.timezone ?? 'UTC'} />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => workingHoursApi.setPolicy(p.id, choice.calendar).then((w) => saved(w, `${p.name} saved, ${w.moved} ${w.moved === 1 ? 'deadline' : 'deadlines'} moved`)).catch(fail)}>Save and move deadlines</Button>
                      <Button size="sm" variant="ghost" onClick={() => setChoice(null)}>Cancel</Button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

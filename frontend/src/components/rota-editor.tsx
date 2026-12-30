'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { onCallApi } from '@/lib/api';
import { localZone, zones } from '@/lib/time-zones';
import type { OnCallOverview, Rota, Shift } from '@/lib/types';

type Group = OnCallOverview['groups'][number];
type Run = (action: () => Promise<OnCallOverview>) => Promise<boolean>;

const field = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const DAYS: Array<[number, string]> = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function Length({ label, value, onChange }: { label: string; value: number; onChange: (days: number) => void }) {
  return (
    <label className="space-y-1 text-xs text-muted-foreground">{label}
      <select className={`${field} block text-foreground`} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {Array.from(new Set([1, 7, 14, 28, value])).sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : d % 7 === 0 ? `${d / 7} week${d > 7 ? 's' : ''}` : `${d} days`}</option>)}
      </select>
    </label>
  );
}

/** People in the order they take turns. */
function Order({ people, value, onChange }: { people: Group['members']; value: string[]; onChange: (ids: string[]) => void }) {
  const name = (id: string) => people.find((m) => m.id === id)?.name;
  const move = (i: number, by: number) => {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const others = people.filter((m) => !value.includes(m.id));
  return (
    <div>
      <p className="text-xs text-muted-foreground">Order of turns</p>
      <ol className="mt-1 space-y-1">
        {value.map((id, i) => (
          <li key={id} className="flex items-center gap-1 text-sm">
            <span className="w-6 text-muted-foreground">{i + 1}.</span>
            <span className="flex-1">{name(id)}</span>
            <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name(id)} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name(id)} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name(id)}`} onClick={() => onChange(value.filter((m) => m !== id))}><Trash2 className="h-4 w-4" /></Button>
          </li>
        ))}
      </ol>
      {others.length > 0 && (
        <select aria-label="Add a person" className={`${field} mt-2`} value="" onChange={(e) => onChange([...value, e.target.value])}>
          <option value="" disabled>Add a person…</option>
          {others.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      )}
    </div>
  );
}

export function RotaEditor({ group, onDone, run }: { group: Group; onDone: () => void; run: Run }) {
  const everyone = group.members.map((m) => m.id);
  // People who left the group are dropped on save.
  const present = (ids: string[]) => ids.filter((id) => everyone.includes(id));
  const [rota, setRota] = useState<Rota>(() => {
    const r = group.rota ?? { timezone: localZone(), handover: '09:00', shiftDays: 7, startsOn: today(), members: everyone };
    return { ...r, members: present(r.members), shifts: r.shifts?.map((s) => ({ ...s, members: present(s.members) })) ?? null };
  });
  const set = (change: Partial<Rota>) => setRota((r) => ({ ...r, ...change }));
  /** Each shift starts with a different person, so nobody gets morning, evening and night at once. */
  const shift = (name: string, starts: string, ends: string, nth: number): Shift => {
    const first = nth % Math.max(1, everyone.length);
    return { name, starts, ends, days: [1, 2, 3, 4, 5, 6, 0], rotateDays: 7, members: [...everyone.slice(first), ...everyone.slice(0, first)] };
  };
  const shifts = rota.shifts;
  const setShift = (i: number, change: Partial<Shift>) => set({ shifts: shifts!.map((s, x) => (x === i ? { ...s, ...change } : s)) });
  const ready = shifts ? shifts.length > 0 && shifts.every((s) => s.members.length > 0 && s.days.length > 0) : rota.members.length > 0;

  return (
    <form className="space-y-4 rounded-lg border p-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => onCallApi.setRota(group.id, rota))) onDone(); }}>
      <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <legend className="mb-1 text-xs text-muted-foreground">Pattern</legend>
        <label className="flex items-center gap-1.5"><input type="radio" name="pattern" checked={!shifts} onChange={() => set({ shifts: null, members: rota.members.length ? rota.members : everyone })} />One person at a time</label>
        <label className="flex items-center gap-1.5"><input type="radio" name="pattern" checked={!!shifts} onChange={() => set({ shifts: [shift('Morning', '06:00', '14:00', 0), shift('Evening', '14:00', '22:00', 1), shift('Night', '22:00', '06:00', 2)] })} />Several shifts a day</label>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        {!shifts && <Length label="Turn length" value={rota.shiftDays} onChange={(shiftDays) => set({ shiftDays })} />}
        <label className="space-y-1 text-xs text-muted-foreground">Starts on<Input required type="date" className="text-foreground" value={rota.startsOn} onChange={(e) => set({ startsOn: e.target.value })} /></label>
        {!shifts && <label className="space-y-1 text-xs text-muted-foreground">Handover at<Input required type="time" className="text-foreground" value={rota.handover} onChange={(e) => set({ handover: e.target.value })} /></label>}
        <label className="space-y-1 text-xs text-muted-foreground">Time zone
          <select className={`${field} block max-w-56 text-foreground`} value={rota.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {zones(rota.timezone).map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
      </div>

      {!shifts && <Order people={group.members} value={rota.members} onChange={(members) => set({ members })} />}
      {shifts?.map((s, i) => (
        <fieldset key={i} className="space-y-3 rounded-lg border p-3">
          <legend className="sr-only">Shift {s.name}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs text-muted-foreground">Shift<Input required maxLength={40} className="w-36 text-foreground" value={s.name} onChange={(e) => setShift(i, { name: e.target.value })} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">From<Input required type="time" className="text-foreground" value={s.starts} onChange={(e) => setShift(i, { starts: e.target.value })} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{s.ends <= s.starts ? 'Until (next day)' : 'Until'}<Input required type="time" className="text-foreground" value={s.ends} onChange={(e) => setShift(i, { ends: e.target.value })} /></label>
            <Length label="Next person after" value={s.rotateDays} onChange={(rotateDays) => setShift(i, { rotateDays })} />
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove shift ${s.name}`} onClick={() => set({ shifts: shifts.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" role="group" aria-label={`Days of ${s.name}`}>
            {DAYS.map(([d, label]) => (
              <label key={d} className="flex items-center gap-1.5">
                <input type="checkbox" checked={s.days.includes(d)} onChange={(e) => setShift(i, { days: e.target.checked ? [...s.days, d] : s.days.filter((x) => x !== d) })} />{label}
              </label>
            ))}
          </div>
          <Order people={group.members} value={s.members} onChange={(members) => setShift(i, { members })} />
        </fieldset>
      ))}
      {shifts && (
        <div className="space-y-2">
          <Button type="button" size="sm" variant="outline" disabled={shifts.length >= 20} onClick={() => set({ shifts: [...shifts, shift(`Shift ${shifts.length + 1}`, '09:00', '17:00', shifts.length)] })}><Plus className="mr-1 h-4 w-4" />Add shift</Button>
          <p className="text-xs text-muted-foreground">If two shifts overlap, the one listed first is alerted. Outside all shifts, the whole group is.</p>
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready}>Save rota</Button>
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

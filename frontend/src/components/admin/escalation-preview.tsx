'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { escalationApi } from '@/lib/api';
import type { EscalationPreview, EscalationSettings } from '@/lib/types';

const field = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

function when(w: EscalationPreview['steps'][number]['when']): string {
  if ('sla' in w) return w.sla === 100 ? 'Deadline missed' : `${w.sla}% of SLA time used`;
  return `No acknowledgement for ${w.unacknowledged} minutes`;
}

/** Shows who a ticket would reach, without creating one or alerting anybody. */
export function Preview({ settings }: { settings: EscalationSettings }) {
  const [input, setInput] = useState({ type: 'incident', priority: 1, groupId: '', assigneeId: '', serviceId: '', at: '' });
  const [result, setResult] = useState<EscalationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<typeof input>) => {
    setInput((i) => ({ ...i, ...change }));
    setResult(null); // an old answer next to new questions would mislead
  };

  async function run() {
    setError(null);
    try {
      setResult(
        await escalationApi.preview({
          type: input.type,
          priority: input.priority,
          groupId: input.groupId || undefined,
          assigneeId: input.assigneeId || undefined,
          serviceId: input.serviceId || undefined,
          at: input.at ? new Date(input.at).toISOString() : undefined,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The preview did not work');
    }
  }

  const select = (label: string, value: string, onChange: (v: string) => void, empty: string | null, options: Array<{ id: string; name: string }>) => (
    <label className="space-y-1 text-xs text-muted-foreground">
      {label}
      <select className={`${field} text-foreground`} value={value} onChange={(e) => onChange(e.target.value)}>
        {empty !== null && <option value="">{empty}</option>}
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Who would be alerted?</CardTitle>
        <p className="text-sm text-muted-foreground">Uses the saved rules, rotas and absences. Nobody is alerted.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {select('Type', input.type, (type) => set({ type }), null, ['incident', 'request', 'problem', 'change'].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) })))}
          {select('Priority', String(input.priority), (p) => set({ priority: Number(p) }), null, [1, 2, 3, 4, 5].map((p) => ({ id: String(p), name: `P${p}` })))}
          {select('Group', input.groupId, (groupId) => set({ groupId }), 'No group', settings.groups)}
          {select('Assignee', input.assigneeId, (assigneeId) => set({ assigneeId }), 'Unassigned', settings.staff)}
          {select('Affected service', input.serviceId, (serviceId) => set({ serviceId }), 'None', settings.services)}
          <label className="space-y-1 text-xs text-muted-foreground">
            At (empty for now)
            <Input type="datetime-local" className="text-foreground" value={input.at} onChange={(e) => set({ at: e.target.value })} />
          </label>
        </div>
        <Button size="sm" onClick={() => void run()}>Show</Button>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {result && result.policyName === null && <p className="text-sm">No policy matches, so this ticket would not be escalated automatically.</p>}
        {result && result.policyName !== null && (
          <div aria-live="polite">
            <p className="text-sm">Policy: <strong>{result.policyName}</strong></p>
            <ol className="mt-2 space-y-2">
              {result.steps.map((s, i) => (
                <li key={i} className="rounded-lg border px-3 py-2 text-sm">
                  <p className="font-medium">{i + 1}. {when(s.when)}</p>
                  {s.people.length === 0 ? (
                    <p className="text-red-600">Nobody. Check the fallback roles.</p>
                  ) : (
                    <ul className="mt-1 space-y-0.5">
                      {s.people.map((p) => <li key={p.id}>{p.name} <span className="text-muted-foreground">({p.why})</span></li>)}
                    </ul>
                  )}
                  {s.usedFallback && s.people.length > 0 && <p className="mt-1 text-xs text-amber-700">The people this step names could not be reached, so the fallback is alerted.</p>}
                  {s.movesTo && <p className="mt-1 text-xs text-muted-foreground">The ticket moves to {s.movesTo}.</p>}
                </li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

'use client';

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { usersApi } from '@/lib/api';
import type { Group } from '@/lib/types';

export function GroupsCard({ groups, onChange, onError }: { groups: Group[]; onChange: (g: Group[]) => void; onError: (e: unknown) => void }) {
  const [edit, setEdit] = useState<{ id: string | null; name: string; tier: number } | null>(null);
  const run = (action: Promise<Group[]>) => action.then((g) => { onChange(g); setEdit(null); }).catch(onError);
  const form = edit && (
    <form className="flex flex-wrap items-end gap-2 py-2" onSubmit={(e) => { e.preventDefault(); void run(edit.id ? usersApi.updateGroup(edit.id, edit) : usersApi.createGroup(edit)); }}>
      <label className="space-y-1 text-xs text-muted-foreground">Name<Input required autoFocus maxLength={100} className="text-foreground" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
      <label className="space-y-1 text-xs text-muted-foreground">Support line
        <select className="block h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground" value={edit.tier} onChange={(e) => setEdit({ ...edit, tier: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((t) => <option key={t} value={t}>{t === 1 ? '1 (first)' : t}</option>)}
        </select>
      </label>
      <Button type="submit" size="sm">Save</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
    </form>
  );
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="text-base">Support groups</CardTitle>
        <Button size="sm" variant="outline" onClick={() => setEdit({ id: null, name: '', tier: 1 })}><Plus className="mr-1 h-4 w-4" />Add group</Button>
      </CardHeader>
      <CardContent>
        {edit && !edit.id && form}
        <ul className="divide-y text-sm">
          {groups.map((g) => (
            <li key={g.id}>
              {edit?.id === g.id ? form : (
                <div className="flex items-center gap-2 py-1.5">
                  <span className="flex-1">{g.name} <span className="text-xs text-muted-foreground">line {g.tier}, {g.members} {g.members === 1 ? 'member' : 'members'}, {g.openTickets} open {g.openTickets === 1 ? 'ticket' : 'tickets'}</span></span>
                  <Button size="icon" variant="ghost" aria-label={`Edit ${g.name}`} onClick={() => setEdit({ id: g.id, name: g.name, tier: g.tier })}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Delete ${g.name}`} onClick={() => { if (window.confirm(`Delete the group "${g.name}"?`)) void run(usersApi.removeGroup(g.id)); }}><Trash2 className="h-4 w-4" /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

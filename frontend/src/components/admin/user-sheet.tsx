'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { usersApi } from '@/lib/api';
import { localZone, zones } from '@/lib/time-zones';
import { AdminUser, Group, ROLE_LABEL, UserInput } from '@/lib/types';

const field = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** Add an account (user = null) or change one. */
export function UserSheet({ user, self, people, groups, onClose, onSaved }: {
  user: AdminUser | null;
  /** The administrator's own account, whose role and status cannot be changed here. */
  self: boolean;
  people: AdminUser[];
  groups: Group[];
  onClose: () => void;
  onSaved: (message: string, password?: { name: string; value: string }) => void;
}) {
  const [draft, setDraft] = useState<UserInput>(() =>
    user
      ? { email: user.email, displayName: user.displayName, roles: user.roles, groupIds: user.groupIds, managerId: user.managerId, department: user.department, timezone: user.timezone }
      : { email: '', displayName: '', roles: ['end_user'], groupIds: [], managerId: null, department: '', timezone: localZone() },
  );
  const [active, setActive] = useState(user?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<UserInput>) => setDraft((d) => ({ ...d, ...change }));
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const staff = draft.roles.some((r) => r !== 'end_user');

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
      setBusy(false);
    }
  };
  const save = () => run(async () => {
    const input = { ...draft, groupIds: staff ? draft.groupIds : [] };
    if (!user) {
      const made = await usersApi.create(input);
      onSaved(`${draft.displayName} added`, { name: draft.displayName, value: made.temporaryPassword });
      return;
    }
    const { openTickets } = await usersApi.update(user.id, { ...input, active, updatedAt: user.updatedAt });
    onSaved(openTickets ? `${draft.displayName} saved. ${openTickets} open ${openTickets === 1 ? 'ticket is' : 'tickets are'} still assigned to them.` : `${draft.displayName} saved`);
  });
  const reset = () => run(async () => {
    if (!user || !window.confirm(`Give ${user.displayName} a new temporary password? They are signed out everywhere.`)) return setBusy(false);
    const { temporaryPassword } = await usersApi.resetPassword(user.id);
    onSaved(`New temporary password for ${user.displayName}`, { name: user.displayName, value: temporaryPassword });
  });

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b px-6 py-4 text-left">
          <SheetTitle>{user ? user.displayName : 'Add a person'}</SheetTitle>
          <SheetDescription>{user ? user.email : 'You get a temporary password to pass on. They replace it at first sign-in.'}</SheetDescription>
        </SheetHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm">
            <label className="block space-y-1">Name<Input required maxLength={120} value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} /></label>
            <label className="block space-y-1">Email<Input required type="email" maxLength={254} value={draft.email} onChange={(e) => set({ email: e.target.value })} /></label>
            <fieldset className="space-y-1.5">
              <legend className="mb-1">Roles</legend>
              {Object.entries(ROLE_LABEL).map(([id, label]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="checkbox" checked={draft.roles.includes(id)} disabled={self && id === 'tenant_admin'} onChange={(e) => set({ roles: toggle(draft.roles, id, e.target.checked) })} />{label}
                </label>
              ))}
            </fieldset>
            {staff && groups.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="mb-1">Support groups</legend>
                {groups.map((g) => (
                  <label key={g.id} className="flex items-center gap-2">
                    <input type="checkbox" checked={draft.groupIds.includes(g.id)} onChange={(e) => set({ groupIds: toggle(draft.groupIds, g.id, e.target.checked) })} />{g.name}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="block space-y-1">Manager
              <select className={field} value={draft.managerId ?? ''} onChange={(e) => set({ managerId: e.target.value || null })}>
                <option value="">None</option>
                {people.filter((p) => p.id !== user?.id && (p.active || p.id === draft.managerId)).map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
              </select>
              <span className="block text-xs text-muted-foreground">Approves this person&apos;s requests, and is alerted by some escalation rules.</span>
            </label>
            <label className="block space-y-1">Department<Input maxLength={120} value={draft.department ?? ''} onChange={(e) => set({ department: e.target.value })} /></label>
            <label className="block space-y-1">Time zone
              <select className={field} value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>{zones(draft.timezone).map((z) => <option key={z}>{z}</option>)}</select>
            </label>
            {user && !self && (
              <label className="flex items-center gap-2 rounded-lg border p-3">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span>Active<span className="block text-xs text-muted-foreground">Switch off when someone leaves. They are signed out at once; their history stays.</span></span>
              </label>
            )}
          </div>
          <footer className="space-y-2 border-t px-6 py-3">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              {user && !self && user.active && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void reset()}>Reset password</Button>}
              <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onClose}>Cancel</Button>
              <Button type="submit" size="sm" disabled={busy || draft.roles.length === 0}>{busy ? 'Saving…' : user ? 'Save' : 'Add'}</Button>
            </div>
          </footer>
        </form>
      </SheetContent>
    </Sheet>
  );
}

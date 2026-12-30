'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, MinusCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { approvalsApi } from '@/lib/api';
import { APPROVER_LABEL, CHANGE_LABEL, Ticket, TicketApprovals } from '@/lib/types';
import { cn } from '@/lib/utils';

const ICON = { pending: Clock, approved: CheckCircle2, rejected: XCircle, skipped: MinusCircle } as const;
const TONE = { pending: 'text-amber-600', approved: 'text-green-600', rejected: 'text-red-600', skipped: 'text-muted-foreground' } as const;
const TITLE = { none: '', pending: 'Waiting for approval', approved: 'Approved', rejected: 'Approval rejected' } as const;
const time = (iso: string) => new Date(iso).toLocaleString();

/** The change plan, who has to agree, and the buttons to decide or ask again. */
export function ApprovalPanel({ ticket, onDecided }: { ticket: Ticket; onDecided: () => void }) {
  const [data, setData] = useState<TicketApprovals | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => approvalsApi.forTicket(ticket.id), [ticket.id]);
  useEffect(() => {
    let cancelled = false;
    load().then((d) => !cancelled && setData(d)).catch((e: Error) => !cancelled && setError(e.message));
    return () => { cancelled = true; };
  }, [load, ticket]);

  if (!data || (data.status === 'none' && !data.change)) return null;
  const mine = data.steps.find((s) => s.canDecide);
  const run = async (action: () => Promise<TicketApprovals>) => {
    setBusy(true);
    setError(null);
    try {
      setData(await action());
      setText('');
      onDecided();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Approval" className={cn('space-y-3 rounded-lg border p-3 text-sm', data.status === 'pending' && 'border-amber-300 bg-amber-50/60 dark:bg-amber-950/20')}>
      <h4 className="font-semibold">{data.change ? CHANGE_LABEL[data.change.changeType] : 'Request'}{TITLE[data.status] && `: ${TITLE[data.status].toLowerCase()}`}</h4>
      {data.change && (
        <dl className="space-y-1.5">
          {data.change.plannedStart && <div><dt className="text-xs text-muted-foreground">Planned</dt><dd>{time(data.change.plannedStart)}{data.change.plannedEnd && ` to ${time(data.change.plannedEnd)}`}</dd></div>}
          {data.change.implementationPlan && <div><dt className="text-xs text-muted-foreground">What will be done</dt><dd className="whitespace-pre-wrap">{data.change.implementationPlan}</dd></div>}
          {data.change.backoutPlan && <div><dt className="text-xs text-muted-foreground">How to undo it</dt><dd className="whitespace-pre-wrap">{data.change.backoutPlan}</dd></div>}
        </dl>
      )}
      {data.steps.length > 0 && (
        <ol className="space-y-1.5">
          {data.steps.map((s) => {
            const Icon = ICON[s.decision];
            return (
              <li key={s.id} className="flex items-start gap-2">
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', TONE[s.decision])} aria-hidden />
                <span>
                  {s.approver ?? APPROVER_LABEL[s.role] ?? s.role}: {s.decision === 'skipped' ? 'not needed' : s.decision}
                  {s.decidedBy && <span className="text-muted-foreground"> by {s.decidedBy}, {time(s.decidedAt!)}</span>}
                  {s.comment && <span className="block whitespace-pre-wrap text-muted-foreground">{s.comment}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {(mine || data.canAskAgain) && (
        <div className="space-y-2">
          <Textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Comment" placeholder={mine ? 'Comment (required to reject)' : 'What has changed since the rejection?'} />
          <div className="flex justify-end gap-2">
            {mine ? (
              <>
                <Button size="sm" variant="outline" disabled={busy || text.trim().length < 5} onClick={() => void run(() => approvalsApi.decide(mine.id, 'rejected', text))}>Reject</Button>
                <Button size="sm" disabled={busy} onClick={() => void run(() => approvalsApi.decide(mine.id, 'approved', text))}>Approve</Button>
              </>
            ) : (
              <Button size="sm" disabled={busy || text.trim().length < 5} onClick={() => void run(() => approvalsApi.askAgain(ticket.id, text))}>Ask again</Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

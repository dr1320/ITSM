# ITSM Platform: User Manual

How to use the product, by role. To install or run it, see the [Operations Guide](OPERATIONS.md). For what is planned, see the [Roadmap](ROADMAP.md).

The screenshots use sample data.

| I am… | Start here |
|---|---|
| someone who needs help from IT | [Asking for help](#2-asking-for-help) |
| an agent who works on tickets | [Working on tickets](#3-working-on-tickets) |
| an agent on an on-call rota | [Escalation](#4-escalation) and [On call](#5-on-call-and-holiday-cover) |
| a manager or change manager | [Approvals](#7-approvals) |
| an administrator | [Administration](#6-administration) |

## 1. Signing in

Open the address your administrator gave you (`http://localhost:3000` on a local installation) and sign in with your email and password.

![Sign-in page](images/login.png)

The "Quick-fill demo role" buttons are for the demo accounts only.

- **First time?** You sign in with a temporary password from your administrator and choose your own straight away.
- **Forgotten your password?** Ask your administrator for a new temporary one.
- **Locked out?** After ten wrong passwords in a row an account is locked for 15 minutes.
- **To change your password later**, select your name at the top right of the workspace. You are then signed out on all other devices.

![Choosing your own password](images/account.png)

**What each role can do**

| Role | Can do |
|---|---|
| End user | Raise tickets and follow their own |
| Tier 1 agent, Tier 2 specialist | Work on all tickets, reply, escalate, manage their own on-call cover |
| Change manager | The same, approve changes, raise standard changes, and read the audit log |
| Administrator (`tenant_admin`) | Everything, including the Admin Console |

## 2. Asking for help

After signing in you see your own open tickets. Nobody else's are ever shown to you.

![An end user's tickets](images/requester.png)

**To raise a ticket:** choose **New ticket**, describe the problem, say who is affected and how urgent it is, then choose **Create ticket**.

**To follow it:** open the ticket to read the replies. The bell shows new replies and status changes.

**To reply:** open the ticket, write your reply and choose **Send reply**.

![Replying to IT](images/requester-ticket.png)

If you manage people, their requests may need your approval. See [Approvals](#7-approvals).

## 3. Working on tickets

### 3.1 The workspace

![Workspace, board view](images/workspace-board.png)

- **Queue:** *My groups' queue* (your tickets, your groups' tickets, and new ones nobody has taken), *Assigned to me*, *Unassigned* or *Major incidents*.
- **Filter:** type part of a number, title or requester's name. The chips show only P1/P2 tickets, tickets close to or past their deadline, or tickets with an AI suggestion.
- **Board or List:** the list can be sorted by priority, number, deadline or last update.
- The queue updates by itself when a ticket changes.

![Workspace, list view](images/workspace-list.png)

Tickets with the nearest deadline come first. Only open tickets are shown: once resolved, a ticket leaves the queue.

| Key | Action |
|---|---|
| `/` | Jump to the filter |
| `N` | New ticket |
| `R` | Refresh |
| `?` | Show the shortcuts |
| `Esc` | Close the ticket |

### 3.2 Creating a ticket

![New ticket form](images/new-ticket.png)

| Type | Use it for |
|---|---|
| Incident | Something is broken |
| Request | Someone needs something |
| Problem | The root cause behind incidents |
| Change | Planned work |

- **Priority** (P1 highest, P5 lowest) is worked out from who is affected and how urgent it is.
- **Affected service** lets the service's owner be alerted if the ticket escalates.
- **Assignment group** sends the ticket to a team. Leave it empty if you are not sure.

For a **change**, also fill in the plan. The [kind of change](#7-approvals) decides whether approval is needed first.

![Change plan](images/change-form.png)

### 3.3 Working a ticket

![A ticket](images/ticket.png)

**Status.** Use the buttons at the top, or drag the card on the board.

| From | Can move to |
|---|---|
| New | Assigned, Cancelled |
| Assigned | In progress, Cancelled |
| In progress | Assigned, Pending customer, Pending vendor, Resolved, Cancelled |
| Pending customer | In progress, Resolved, Cancelled |
| Pending vendor | In progress, Cancelled |
| Resolved | In progress (reopen), Closed |

Moving an unassigned ticket to **In progress** makes you its assignee.

**Replies and notes.** With **Internal work note** on (yellow box), only staff see what you write. Switch it off to reply to the requester. The *Quick fill* buttons insert common texts and set the switch for you.

**If someone else changed the ticket first**, your change is not saved, and the queue refreshes. Look at the ticket again and retry.

**AI suggestions** appear only if your administrator has connected an AI service. Check the suggested category and group, then choose **Apply suggestion**. Nothing is applied without you.

### 3.4 Deadlines (SLA)

The badge on each ticket counts down to the next deadline: the first response, then the resolution.

| Badge | Meaning |
|---|---|
| Green | On track |
| Amber | Over 75% of the time is used |
| Orange, pulsing | Over 90% is used |
| Red, with a minus sign | The deadline was missed, and by how long |
| Grey, "left" | Paused while waiting for the customer or a supplier |

- Your first **reply to the requester** stops the response clock. An internal note does not.
- **Pending customer** and **Pending vendor** pause the clocks.
- Only [working hours](#65-working-hours) count, so a deadline can fall on the next working day.

### 3.5 Notifications

![Notifications](images/notifications.png)

The bell tells you about new tickets for you or your groups, customer replies, work notes, deadlines and escalations. Select one to open the ticket. If your administrator has set up email or chat, the important ones are sent there too.

### 3.6 Dashboard

![Dashboard](images/dashboard.png)

**Dashboard** summarises your groups' open tickets: missed and near deadlines, unassigned tickets, major incidents and what needs attention first. **Export CSV** downloads the list for a spreadsheet.

## 4. Escalation

A ticket escalates by itself when its deadline is near or missed, or when nobody responds to an alert. You can also escalate by hand.

![An escalated ticket](images/ticket-escalated.png)

- **I have this:** you are taking charge. It stops further alerts until the situation gets worse. Moving the ticket to In progress does the same. Some policies ask you to write what you will do next.
- **Escalate:** ask for *expert help* from the next group, or for *management attention*, and say why. You can also hand the ticket over to the next group.
- If nobody responds, the next people are alerted at the time shown.
- **History** lists who was alerted, when, and why each of them was chosen.

Countdowns pause while a ticket is pending. Resolving, closing or cancelling it ends the escalation.

## 5. On call and holiday cover

Open **On call** from the workspace to see who answers for each group now and next.

![On call page](images/on-call.png)

**Swap or take over a turn:** choose **Take over a period** on your group, then the start and end. During that time alerts go to you.

**Before you go on holiday:** under *Holidays and absences*, enter when you are away and who covers. Your escalations then go to that person, who is told in advance. No reason is asked. If you name nobody, on-call alerts go to the next person in the rota.

You can remove your own entries with the bin icon. Rotas themselves are set by administrators, [see below](#64-on-call-rotas-and-shifts).

## 6. Administration

Administrators open **Admin** from the workspace.

![Admin overview](images/admin-overview.png)

### 6.1 First-time setup

Do these in order. Each builds on the one before.

1. **Users & Roles**: add your people, groups and managers.
2. **Working hours**: set your time zone, hours and holidays. Deadlines depend on them.
3. **Escalation**: choose a template, then set each group's next group and service owners.
4. **On call**: set up a rota for each group that has one.
5. **Escalation > Who would be alerted?**: check the result before you rely on it.
6. **Email or chat**: until one is set up, alerts appear only inside this app. See the [Operations Guide](OPERATIONS.md#email-chat-and-other-connections).

### 6.2 Users and groups

**Admin > Users & Roles.**

![Users, with a new temporary password](images/admin-users.png)

**Add a person:** choose **Add a person**, fill in the form and choose **Add**. You get a temporary password, shown once. Pass it on by phone or in person. They must replace it at first sign-in.

![Adding a person](images/user-edit.png)

- **Roles** decide what someone may do. Changes work at once.
- **Support groups** decide whose tickets they see first and are alerted about.
- **Manager** approves this person's requests and is used by some escalation rules.

**Someone leaves:** edit them and switch off **Active**. They are signed out at once, and their history stays. You are told how many open tickets are still assigned to them.

**Forgotten password or locked account:** edit the person and choose **Reset password**.

The last administrator cannot be removed, and you cannot remove your own administrator role.

**Support groups** are managed at the bottom of the page. A group with members or tickets cannot be deleted.

### 6.3 Escalation rules

**Admin > Escalation.** Start from a template: *Small team*, *Mid-size IT* or *Regulated organisation*. Applying one replaces all current rules.

![An escalation policy](images/escalation-policy.png)

- Each **step** starts when a share of the SLA time is used, or when nobody acknowledges the previous alert in time.
- Each step alerts people by their relationship to the ticket, so the rules stay right when people change jobs.
- A step can also move the ticket to the next group.
- **Fallback** roles are alerted if a step would reach nobody. If everyone is away, they are alerted anyway.
- Changes apply to new escalations. Ones already running keep their rules.

**Who would be alerted?** shows the exact people for any imagined ticket, now or at a chosen time. It alerts nobody.

![Escalation preview](images/escalation-preview.png)

Warnings at the top of the page point out gaps, such as a group without a rota or a service without an owner.

### 6.4 On-call rotas and shifts

On the **On call** page choose **Set up rota** or **Edit rota**.

![Shift editor](images/shift-editor.png)

| Pattern | Use it for |
|---|---|
| One person at a time | Turns of one day to four weeks, with a handover time |
| Several shifts a day | Morning, evening and night, or weekdays and weekends |

- Each shift has its own days, hours and order of people. An end time at or before the start means the next day.
- The page warns about hours that no shift covers. The whole group is alerted then.
- If two shifts overlap, the one listed first is alerted.
- A group without a rota is always alerted as a whole.

### 6.5 Working hours

**Admin > Working hours.** Deadlines count only time inside these hours.

![Working hours overview](images/working-hours.png)

You can keep several sets, such as "India office" and "24x7 support", and choose which SLA uses which at the bottom of the page.

![Editing working hours, with the deadlines that would move](images/working-hours-edit.png)

- Use **Add hours** twice on a day for a lunch break. For a night, let the end be earlier than the start.
- When you choose **Save**, the page first lists every open deadline that would move. Nothing changes until you confirm.
- Time already used is kept, and missed deadlines keep their date.
- An escalation that is already waiting keeps its planned time.
- Hours that tickets were measured with cannot be deleted.

### 6.6 Audit and compliance

![Audit log](images/admin-audit.png)

Every change to tickets, settings and rotas is recorded with who made it and when. Change managers can open this page too.

- **Verify chain** checks that no entry was altered or removed.
- **Archive new entries** copies them to a separate archive. **Verify last archive** checks that copy.

### 6.7 Operations

![Operations](images/admin-operations.png)

- **Outbox:** events on their way to notifications and other systems. *Pending* can include events waiting for an ITOM system that is offline. *Dead-letter* events failed repeatedly; fix the cause, then retry them.
- **Secrets, Policy, DR drills:** early versions. Read [their limits](OPERATIONS.md#known-limits) before relying on them. In particular, recovery drills are simulated and do not prove that a backup can be restored.

### 6.8 Tenant, settings and catalog

![Settings and catalog](images/admin-settings.png)

**Tenant** holds your organisation's name and settings. **Settings & Catalog** shows the SLA targets and service catalog. It is read-only.

## 7. Approvals

Some work must be approved before it starts. **Approvals** in the workspace shows a number when something waits for you.

![Approvals](images/approvals.png)

**To decide:** open the ticket from the list, read the plan, then choose **Approve** or **Reject**. A rejection needs a reason, which the requester sees.

![Deciding on a change](images/approval-ticket.png)

| What | Who approves | When work can start |
|---|---|---|
| Normal change | A change manager | After approval |
| Emergency change | A change manager | At once. It cannot be closed until it has been reviewed |
| Standard change | Approved in advance. Only change managers and administrators can raise one | At once |
| Request that needs approval | The requester's manager | After approval |

- **Nobody approves their own request.** If nobody else can, an administrator is asked.
- **While an approver is away**, the person covering for them is asked. Administrators can decide anything that is stuck, except their own requests.
- **Reminders** go out once a day, or hourly for emergencies, up to three times.
- **After a rejection**, change the plan, then use **Ask again** on the ticket and say what is different. Earlier decisions stay in the history.
- **Cancelling** the ticket withdraws the request for approval.

## 8. Common questions

| Question | Answer |
|---|---|
| Where did my resolved ticket go? | Queues show open tickets only. Open it from its notification, or from a link such as `/workspace?ticket=<id>`. |
| Why can I not start this change? | It is waiting for approval, or was rejected. The box at the top of the ticket says which. |
| Can I attach a file? | Not yet. |
| How do I give a ticket to a colleague? | Not on screen yet. Choose the group when creating it, or escalate and hand it over to the next group. |
| Why did nobody get an email? | Email has to be set up by your administrator. Alerts always appear under the bell. |
| I was alerted although I am on holiday | You had no cover and nobody else could be reached. Name a person to cover you. |

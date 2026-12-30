# Roadmap

Checked against the code on 30 December 2026. An item counts as done only if someone can use it, not merely because code for it exists.

## Done

| Area | What works |
|---|---|
| Tickets | Create, reply, internal notes, status flow, queues, board and list, live updates |
| Users | Accounts, roles, groups, managers, temporary passwords, lockout, first-administrator setup |
| Approvals | Normal, standard and emergency changes, requests by manager, stand-ins, reminders, history |
| SLA | Response and resolution clocks, warnings, pauses, working hours with recalculation |
| Escalation | Rules, templates, acknowledgement, escalation by hand, preview, history |
| On call | Rotas, shift patterns, coverage warnings, takeovers, holiday cover, service owners |
| Notifications | In the app, email, Slack and Teams, through a retrying outbox |
| Security | Tenant isolation in the database, roles, hash-chained audit log |
| Monitoring | Health checks, metrics, tested alert rules, alert emails |
| ITOM | Maintenance windows, change freezes and runbooks, safe when ITOM is offline |
| AI triage | Category and group suggestions for incidents (needs an OpenAI key) |

## Partly there

| Area | What exists | What is missing |
|---|---|---|
| Sign-in | Passwords, temporary passwords, lockout | Two-step sign-in, password reset by email |
| Knowledge base | Tables and API search | Writing, publishing and reading articles |
| Changes | Plan, planned window and approval; collision check in the API | Risk scoring, a change calendar, editing a plan after creation |
| Assets (CMDB) | Tables; choosing an affected service | Screens to browse and edit |
| Service catalog | Read-only list | Ordering, forms, fulfilment tasks |
| Attachments | Database table | Upload, virus scan, download |
| Automation | Rules table and policy evaluation | Running rules on events |
| AI helpers | Tested code for summaries, duplicates, risk and drafts | A place to use them on a ticket |
| Single sign-on | Token check in the API | A button on the sign-in page |
| Policy engine | JSON and simple Rego rules | Cedar, which always answers "allow" today |
| Secrets | Vault | AWS KMS; a default store that survives a restart |
| Recovery drills | Simulations | A real restore test |
| Tracing | Trace IDs passed to ITOM; Tempo runs | Sending traces from the application |

## Order of work

1. **Everyday ticket gaps.** Assigning to a person, finding resolved tickets, attachments, a simpler page for requesters.
2. **Knowledge base and service catalog**, joined into a self-service portal.
3. **Package upgrades** that close the known vulnerabilities (NestJS, Next.js and others).
4. **Changes and assets**: planning screens, calendar, service map.
5. **Automation, AI helpers and reports.**
6. **Platform:** two-step sign-in, deny by default in the policy engine, KMS, real restore tests, tracing, single sign-on button.

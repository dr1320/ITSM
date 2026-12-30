# ITSM Platform: Operations Guide

For people who install, run and develop the platform. To use the product, see the [User Manual](USER_MANUAL.md).

## Install and start

You need Docker with Docker Compose.

```bash
git clone https://github.com/dr1320/ITSM.git
cd ITSM
cp .env.example .env      # then edit it: at least JWT_SECRET and the passwords
docker compose up -d
docker compose ps
```

| Service | Address | Notes |
|---|---|---|
| Application | `http://localhost:3000` | |
| API | `http://localhost:4000/api` | Also at `http://localhost:3000/api` |
| API reference (Swagger) | `http://localhost:4000/docs` | Every endpoint. |
| Health | `http://localhost:4000/api/health` | Also `/live`, `/ready`, `/startup` |
| Metrics | `http://localhost:4000/api/metrics` | For Prometheus |
| Grafana | `http://localhost:3001` | User `admin`, password `GRAFANA_ADMIN_PASSWORD` (default `admin`) |
| Prometheus | `http://localhost:9090` | |
| Alertmanager | `http://localhost:9094` | This computer only |

`docker compose stop` and `docker compose start` pause and resume everything. `docker compose down` also removes the containers but keeps the data. **`docker compose down -v` deletes all data.**

### Before real use

- Set a long random `JWT_SECRET` and `ALLOW_DEV_SECRET=false`.
- Change `PG_OWNER_PASSWORD`, `APP_DB_PASSWORD` and `GRAFANA_ADMIN_PASSWORD`.
- **Before the first start**, set `SEED_DEMO_DATA=false`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (at least 10 characters) and `ORGANISATION_NAME`. This creates your administrator, a Service Desk group, working hours and SLAs, and no demo accounts. The password must be changed at first sign-in; then remove it from `.env`.
- Set `ENABLE_SWAGGER` to `"false"` in `docker-compose.yml`.
- Serve the application over HTTPS and set `COOKIE_SECURE=true`.
- With a load balancer in front, set `TRUST_PROXY_HOPS=2`. Sign-in limits count visitors by address, and a wrong value makes everyone share one limit.
- Do not expose the database, Redis, Prometheus, Grafana, Loki and Tempo ports.
- Schedule backups and test a restore.

### Demo accounts

With `SEED_DEMO_DATA=true`, all of these use the password `Password123!`. They are for local development only.

| Email | Role |
|---|---|
| `admin@acme.com` | `tenant_admin` |
| `agent1@acme.com` | `tier1_agent` |
| `agent2@acme.com` | `tier2_specialist` |
| `manager@acme.com` | `change_manager` |
| `user1@acme.com`, `user2@acme.com` | `end_user` |

## Update

```bash
git pull
docker compose exec -T postgres pg_dump -U itsm_owner -d itsm -Fc > itsm-backup.dump
docker compose up -d --build
```

Database changes are applied on start by the `migrate` service. If a migration fails, the backend does not start and the old data stays as it was. In Windows PowerShell, run the backup line from Git Bash or `cmd`, because PowerShell 5 damages binary output.

### Restore a backup

This **replaces the current data**. Stop the application first:

```bash
docker compose stop backend frontend
docker compose exec -T postgres dropdb -U itsm_owner --force itsm
docker compose exec -T postgres createdb -U itsm_owner itsm
docker compose exec -T postgres pg_restore -U itsm_owner -d itsm --exit-on-error < itsm-backup.dump
docker compose up -d
```

Check that the backup file exists and is not empty **before** the `dropdb` line, and rehearse on a copy, not on the live system. Afterwards, use **Verify chain** under Admin > Audit & Compliance.

## Database

| Role | Used by | Rights |
|---|---|---|
| `itsm_owner` | Migrations | Owns the schema |
| `itsm_app` | The API | Cannot bypass row-level security, which separates tenants and hides work notes from end users |
| `itsm_worker` | Background jobs that look across tenants | A few narrow read rights |

```bash
npm run db:migrate            # apply pending migrations
npm run db:migrate:status     # list applied and pending ones
npm run db:seed               # load demo data; safe to repeat
```

Migrations are `backend/db/migrations/NNNN_name.sql`. **Never edit an applied one:** its checksum is recorded, and the runner refuses a changed file. Add a new file instead. A table with a `tenant_id` column must enable and force row-level security, or the runner stops.

Creating and deleting tenants through the API needs a separate database role in `PG_PROVISIONING_USER`. It is off by default.

## Email, chat and other connections

Set these in `.env`, then run `docker compose up -d`.

| Setting | Effect |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Ticket emails. **They go to every matching user in the database**, so replace demo addresses first |
| `SLACK_WEBHOOK_URL`, `TEAMS_WEBHOOK_URL` | Chat messages for P1 and P2 tickets, missed deadlines and escalations |
| `OPENAI_API_KEY` | AI triage suggestions and knowledge search. Ticket text is sent to that service |
| `OIDC_ISSUER`, `OIDC_AUDIENCE` | Checks identity-provider tokens at `POST /api/auth/login/oidc`. The sign-in page has no single sign-on button yet |
| `ESCALATION_ENABLED=false` | Switches the escalation engine off |

### System alert emails

Prometheus evaluates `monitoring/prometheus-alerts.yml`; Alertmanager emails the results. Set the `ALERT_*` values in `.env` (see `.env.example`), then:

```bash
docker compose up -d alertmanager
docker compose logs alertmanager          # shows "Alert emails: on"
# send a test alert; the email arrives after about 30 seconds
docker compose exec alertmanager amtool alert add TestAlert severity=warning --annotation='summary="Test alert"' --alertmanager.url=http://localhost:9093
```

You get one email when an alert starts and one when it clears. Unresolved critical alerts repeat every hour, others every 6 hours. While the backend is down, only that alert is sent.


## ITOM integration

The outbox consumer (`backend/src/events/itom-sync.consumer.ts`) synchronizes ITSM lifecycle events with the companion **ITOM** platform:

- **Change → Maintenance Window & Freeze**:
  - When a `change` transitions to `in_progress`, ITOM receives `POST /v1/maintenance` (and `POST /v1/change-freezes` with `frozen: true` when `risk_level === 'high'`).
  - When the change transitions to `resolved`, `closed`, or `cancelled`, the window is deleted (`DELETE /v1/maintenance/chg-<id>`) and the freeze is lifted (`frozen: false`).
- **Service Request → Automated Runbook**:
  - When a `request` in category `automation` or `itom` transitions to `in_progress`, ITOM receives `POST /v1/runs`.

**When ITOM is offline** (no answer, or HTTP 502/503/504), events wait and are re-checked about once a minute; they do not use up retry attempts and other notifications are unaffected. On recovery each event is checked against the ticket's current status, so a change that finished during the outage does not open a late maintenance window. After 7 days an event falls back to normal retries and is then parked. If ITOM answers with another error (HTTP 500 or 429), normal retries apply: 10 attempts, then parked. `GET /api/admin/outbox/stats` reports `waiting`, and the `ITSMOutboxWaitingForITOM` alert fires after 15 minutes. If you do not use ITOM, set both URLs below to empty.

Configure with:

| Variable | Description |
| :--- | :--- |
| `ITOM_PIPELINE_URL` | Base URL for the ITOM Go alert pipeline (e.g., `http://itom-pipeline:8080`) |
| `ITOM_ORCHESTRATOR_URL` | Base URL for the ITOM TS orchestrator (e.g., `http://itom-orchestrator:8081`) |
| `ITOM_TENANT_ID` | Target ITOM tenant header (`X-Tenant-ID`, default `default`) |
| `ITOM_API_KEY` | Optional API key sent as `X-API-Key` |


## API

Swagger at `http://localhost:4000/docs` is the complete reference. A first call:

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"admin@acme.com","password":"Password123!"}' | sed 's/.*"accessToken":"\([^"]*\).*/\1/')

curl -H "Authorization: Bearer $TOKEN" "http://localhost:4000/api/tickets?queue=my-groups&open=true"
```

- Access tokens last 15 minutes. Get a new one with `POST /api/auth/refresh`.
- Answers are wrapped: `{ "success": true, "data": ... }`.
- To change a ticket's status, send the `version` you last read. A `409` means someone changed it first.

| Area | Path |
|---|---|
| Tickets, comments, status | `/api/tickets` |
| Escalation of one ticket | `/api/tickets/:id/escalation` |
| On call, takeovers, absences | `/api/on-call` |
| Approvals | `/api/approvals`, `/api/tickets/:id/approvals` |
| Escalation rules and preview | `/api/admin/escalation` |
| Working hours | `/api/admin/working-hours` |
| SLA clocks and policies | `/api/sla` |
| Notifications | `/api/notifications` |
| Users, groups, audit log, outbox, tenants | `/api/admin/users`, `/groups`, `/audit`, `/outbox`, `/tenants` |
| AI, policy, secrets, drills | `/api/ai` |

## Monitoring

Prometheus watches API errors and speed, overdue SLA checks, the event outbox and ITOM. The rules are in `monitoring/prometheus-alerts.yml`, and CI tests that they fire. Grafana has a ready-made dashboard. Logs go to Loki.

Useful escalation metrics: `itsm_escalations_total` and `itsm_escalation_acknowledge_seconds`.

## Known limits

Do not rely on these yet:

| Area | What is really there |
|---|---|
| Recovery drills | Simulated with fixed delays. They do not test a real failover or restore |
| Cedar policies | The evaluator always answers "allow" |
| Secrets | AWS KMS is not implemented. The default store is in memory, so secrets are lost on restart |
| Audit archive | The default is an ordinary folder, which an administrator of the server can change. The S3 option needs Object Lock switched on for the bucket to be really write-once |
| Tracing | Tempo runs, but the application does not send traces |
| AI helpers | Summaries, duplicate detection, risk scores and draft replies exist as tested code but are not connected to any screen |

## Develop and test

You need Node.js 24. Before a release, run `npm audit` in `backend` and `frontend`: both reported no known vulnerabilities on 30 December 2026.

```bash
docker compose up -d postgres redis
npm ci --prefix backend && npm ci --prefix frontend
npm run start:dev --prefix backend      # terminal 1
npm run dev --prefix frontend           # terminal 2
```

```bash
cd backend
npm run lint && npm run typecheck && npm test && npm run build
npm run test:int                        # tenant isolation; needs a migrated database
```

Without Node.js on the computer:

```bash
docker run --rm -v "${PWD}/backend:/src:ro" -w /work node:24-alpine sh -c \
  "cp -r /src/package.json /src/package-lock.json /src/tsconfig.json /src/tsconfig.eslint.json /src/eslint.config.js /src/nest-cli.json /src/src /work/ && npm ci --no-audit --no-fund && npm run lint && npm run typecheck && npm test && npm run build"
```

**CI** runs on every push: lint, types, tests, builds, migrations with isolation tests, alert rules and a security scan. The scan reports its findings under *Security > Code scanning* and does not fail the build. **CD** publishes `ghcr.io/dr1320/itsm-backend` and `itsm-frontend` from `main`. It deploys to Kubernetes only if the repository variable `ENABLE_K8S_DEPLOY` is `true` and a `KUBECONFIG` secret exists. Manifests are in `k8s/`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Backend refuses to start and mentions `JWT_SECRET` | Set a strong value in `.env` |
| `migrate` reports a checksum mismatch | An applied migration was edited. Restore the file and put the change in a new one |
| `migrate` stops at the row-level security check | A new table with `tenant_id` does not enable and force row-level security |
| Everyone gets "Too many requests" | All visitors appear to have one address. Check `TRUST_PROXY_HOPS`. On Docker Desktop this cannot be avoided, because it hides visitors' addresses |
| Outbox shows events waiting for ITOM | ITOM is offline. If you do not use it, set `ITOM_PIPELINE_URL=` and `ITOM_ORCHESTRATOR_URL=` (empty) in `.env` |
| `409` when changing a ticket or settings | Someone changed it first. Reload and retry |
| Port already in use | Stop the other program, or change the port in `docker-compose.yml` |

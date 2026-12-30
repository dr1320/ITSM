# ITSM Platform

IT service management: tickets, SLAs, escalation, on-call rotas and a full audit trail, for one or many organisations.

![Agent workspace](docs/images/workspace-board.png)

| Document | For |
|---|---|
| [User Manual](docs/USER_MANUAL.md) | Everyone who uses the product, by role, with screenshots |
| [Operations Guide](docs/OPERATIONS.md) | Installing, updating, connecting, monitoring and developing it; known limits |
| [Roadmap](docs/ROADMAP.md) | What works, what is partly there and what is planned |

## Built with

- **Backend**: NestJS + PostgreSQL 16 + Redis + BullMQ
- **Frontend**: Next.js 14 + React 18 + Tailwind CSS + Radix UI + @dnd-kit
- **Database**: PostgreSQL 16 with pgvector, pgcrypto, btree_gist, pg_trgm
- **Monitoring**: Prometheus + Alertmanager + Grafana + Loki
- **Sign-in**: email and password with rotating tokens; OIDC tokens through the API

## Architecture

```
itsm-platform/
├── backend/                            # NestJS Application
│   ├── db/
│   │   ├── migrations/                 # Versioned SQL, applied in order by the migrate service
│   │   └── seed.sql                    # Demo tenant with sample data (idempotent)
│   ├── src/
│   │   ├── main.ts                     # Bootstrap with security, CORS, Swagger, interceptors
│   │   ├── app.module.ts               # DI wiring for all modules
│   │   ├── auth/                       # JWT, OIDC, roles guard, permissions guard
│   │   ├── tickets/                    # Ticket CRUD, transitions, comments, SSE stream
│   │   ├── sla/                        # SLA clock engine and working hours
│   │   ├── escalation/                 # Escalation rules, on-call rotas and shifts, holiday cover
│   │   ├── events/                     # Event outbox: notifications, live updates, ITOM
│   │   ├── admin/                      # User directory and audit search
│   │   ├── ai/                         # Triage (KNN+LLM) + Deflection (pgvector+FTS+RRF)
│   │   ├── health/                     # Health indicators (DB, Redis, SLA)
│   │   ├── notification/               # Email/Slack/Teams/in-app notifications
│   │   ├── tenant/                     # Multi-tenant management
│   │   ├── common/                     # Logging, metrics, exception filter, interceptors
│   │   └── ...
│   └── Dockerfile
├── frontend/                           # Next.js 14 Application
│   ├── src/
│   │   ├── app/                        # Pages: workspace, dashboard, on-call, admin
│   │   ├── components/                 # UI primitives (Radix) + workspace components
│   │   ├── lib/                        # API client (auto-refresh), types, auth context
│   │   └── ...
│   └── Dockerfile
├── k8s/                                # Kubernetes manifests (Deployments, HPA, Ingress)
├── monitoring/                         # Prometheus, Grafana, Tempo, Loki configs
├── .github/workflows/                  # CI/CD pipelines
├── docker-compose.yml                  # Full local stack 
└── .env.example                        # Environment template
```

## Quick Start

You need Docker with Docker Compose.

```bash
git clone https://github.com/dr1320/ITSM.git
cd ITSM
cp .env.example .env      # then edit it: at least JWT_SECRET and the passwords
docker compose up -d
```

Open http://localhost:3000 and sign in as `admin@acme.com` with `Password123!`. This is demo data for local use only: read [Before real use](docs/OPERATIONS.md#before-real-use) first. Local development, updates, backups and database roles are in the [Operations Guide](docs/OPERATIONS.md).

## Features

**Tickets**
- Incidents, requests, problems and changes, with priority from impact and urgency
- Board and list with live updates, replies and internal notes, CSV export
- Protection against two people overwriting each other's change

**SLA**
- Response and resolution clocks that pause while waiting for the customer or a supplier
- Working hours per SLA: split days, nights, holidays, time zones and clock changes, with a preview of the deadlines a change would move

**Escalation and on call**
- Rules that start on SLA milestones or unanswered alerts, with acknowledgement, fallbacks and history
- Rotas and shift patterns, takeovers, holiday cover, service owners, and a "Who would be alerted?" preview

**People and approvals**
- Accounts, roles, support groups and managers, with temporary passwords and lockout
- Approval of changes and requests, with stand-ins, reminders and history

**Notifications**
- In the app, by email, and to Slack or Teams, delivered through a retrying outbox

**Security and audit**
- Tenants separated by row-level security in the database; five roles
- Hash-chained audit log with verification and archiving
- Rotating refresh tokens with reuse detection, rate limits, log redaction

**AI (needs an OpenAI key)**
- Category and group suggestions for new incidents, always confirmed by a person
- Knowledge search through the API

**Partly there or planned:** knowledge base, attachments, self-service portal and more. See the [Roadmap](docs/ROADMAP.md) and [Known limits](docs/OPERATIONS.md#known-limits).

## Environment Variables

`.env.example` explains every option. The main ones:

| Variable | Description | Default |
|----------|-------------|---------|
| `JWT_SECRET` | Signing key for access/refresh tokens (rejected in prod if default) | `dev-secret-change-in-production` |
| `ALLOW_DEV_SECRET` | Allow the default JWT secret. Set to `false` for real use | `true` in Compose |
| `ITOM_PIPELINE_URL` | ITOM Go alert pipeline base URL for Change->Maintenance sync | this computer, port 8080 |
| `ITOM_ORCHESTRATOR_URL` | ITOM TS orchestrator URL for blast-radius collision & catalog runs | this computer, port 8081 |
| `OIDC_ISSUER` | OIDC issuer URL (e.g. Azure AD) | (empty) |
| `OIDC_AUDIENCE` | OIDC audience | (empty) |
| `AUTH_AUTO_PROVISION` | Auto-create users on OIDC login | `false` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | Email delivery | (empty) |
| `SLACK_WEBHOOK_URL` | Slack notifications | (empty) |
| `TEAMS_WEBHOOK_URL` | Teams notifications | (empty) |
| `ESCALATION_ENABLED` | Automatic escalation | `true` |

## License

MIT

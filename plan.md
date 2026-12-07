# Incident Management Platform: Execution Plan

Status: Draft v1 (planning; no code written yet)
Date: 2026-12-07
Sources: [requirements.md](requirements.md), [modules.md](modules.md), specs in [docs/modules/](docs/modules/)

How to use this file: tick checkboxes as work completes and update the Status column. Status values: `Not started`, `In progress`, `Blocked`, `Done`. A module is Done only when all its acceptance criteria (spec section 10) pass.

## 1. Progress dashboard

| Phase | Modules | Status | Exit gate |
|---|---|---|---|
| P0 Decisions and setup | none | In progress | Open questions resolved, stack chosen, skeleton runs |
| P1 Foundation and catalog | M01, M02, M03, M04 | Done (M17 skeleton seeded; gate test passes) | Log in as each role, manage services, events land in the store |
| P2 Incidents | M05, M13, M14, M15 (shell) | In progress (M05 done) | Declare, change and resolve an incident, see it on dashboard and in history |
| P3 Chat and real-time | M10, M09, M06 | Not started | Two browsers chat live in under 2s, status updates posted |
| P4 Notifications | M11, M16, M12 | Not started | Events produce in-app and sandbox emails per preferences |
| P5 Actions and postmortem | M07, M08 | Not started | Resolve creates a draft postmortem, IC publishes it |
| P6 Demo and hardening | M17, M15 (complete), E2E | Not started | Seeded demo runs end to end |

## 2. Module tracker

AC = number of acceptance criteria in the module spec.

| ID | Module | Spec | Phase | Depends on | AC | Status |
|---|---|---|---|---|---|---|
| M01 | Auth and Access Control | [spec](docs/modules/01-foundation/M01-auth-access-control/spec.md) | P1 | M02 | 10 | Done (AC pass; M02 and M05 context wired) |
| M02 | User Management | [spec](docs/modules/01-foundation/M02-user-management/spec.md) | P1 | M01, M03 | 9 | Done (AC pass; M05 active-commander check is a port, wired in P2) |
| M03 | Audit and Timeline Engine | [spec](docs/modules/01-foundation/M03-audit-timeline-engine/spec.md) | P1 | M01 | 13 | Done (AC pass; wired to real M01 and M05) |
| M04 | Service Catalog and Status | [spec](docs/modules/02-core-domain/M04-service-catalog-status/spec.md) | P1 | M01, M03 | 9 | Done (AC pass; M05 IncidentPort wired in P2) |
| M05 | Incident Lifecycle | [spec](docs/modules/02-core-domain/M05-incident-lifecycle/spec.md) | P2 | M01, M03, M04 (M09 and M11 stubbed) | 12 | Done (AC pass; M09 room and M11 notify are stubs/bus events until P3/P4) |
| M13 | Dashboard | [spec](docs/modules/04-discovery-presentation/M13-dashboard/spec.md) | P2 | M04, M05 (live push via M10 in P3) | 8 | Not started |
| M14 | Incident History and Search | [spec](docs/modules/04-discovery-presentation/M14-incident-history-search/spec.md) | P2 | M05 | 10 | Not started |
| M15 | Web Client (UI shell) | [spec](docs/modules/04-discovery-presentation/M15-web-client/spec.md) | P2 to P6 | all, built incrementally | 9 | Not started |
| M10 | Real-time Gateway | [spec](docs/modules/03-realtime-communication/M10-realtime-gateway/spec.md) | P3 | M01 | 9 | Not started |
| M09 | Incident Chat | [spec](docs/modules/03-realtime-communication/M09-incident-chat/spec.md) | P3 | M01, M03, M05, M10 | 10 | Not started |
| M06 | Status Updates | [spec](docs/modules/02-core-domain/M06-status-updates/spec.md) | P3 | M01, M03, M04, M05 | 9 | Not started |
| M11 | Notification Service | [spec](docs/modules/03-realtime-communication/M11-notification-service/spec.md) | P4 | M02, M10, domain events | 10 | Not started |
| M16 | Integration Hooks | [spec](docs/modules/05-extensibility-demo/M16-integration-hooks/spec.md) | P4 | M11 (interface), M05 | 9 | Not started |
| M12 | Email Channel | [spec](docs/modules/03-realtime-communication/M12-email-channel/spec.md) | P4 | M11, M16 | 11 | Not started |
| M07 | Action Tracking | [spec](docs/modules/02-core-domain/M07-action-tracking/spec.md) | P5 | M01, M03, M05, M11 | 10 | Not started |
| M08 | Postmortem | [spec](docs/modules/02-core-domain/M08-postmortem/spec.md) | P5 | M03, M05, M07, M04 | 11 | Not started |
| M17 | Seed and Demo Data | [spec](docs/modules/05-extensibility-demo/M17-seed-demo-data/spec.md) | P6 (skeleton in P1) | all domain modules | 10 | Not started |

## 3. Phases and tasks

### P0: Decisions and setup
- [ ] Resolve the open questions in Section 5 (at minimum the Viewer-access ones, which touch M01, M09, M13, M15)
- [x] Choose tech stack, data store and real-time transport (WebSocket vs SSE), and record it (see Section 6)
- [x] Create the project skeleton: repo layout, config handling, test runner, one health-check route
- [x] Define the shared in-process event bus used by all modules (domain events named `<entity>.<action>`)
- [ ] Confirm that every module's spec Status can move from Draft v1 to Approved before its build starts

### P1: Foundation and catalog
- [x] M03: event envelope, `append_event`, `get_timeline`, `add_note`, immutability (no update or delete path)
- [x] M01: login and logout, sessions, permission matrix, `authorize`, lockout, socket token validation
- [x] M02: user CRUD and deactivate, role change, notification preferences storage
- [x] M04: service CRUD and archive, `setServiceStatus` and `bulkSetServiceStatus`, status history
- [x] M17 (skeleton): seed users per role and the service list, so later phases have data
- [x] Gate: each role can log in, permission denials behave per matrix, a service status change appears in history

### P2: Incidents
- [x] M05: `declareIncident` (minimal fields), state machine, severity change, commander handover, participants
- [x] M05: `previewResolve` and `resolveIncident` with a per-service restore decision
- [x] M05: stub `createRoom` and notification emit so declare works before M09 and M11 exist
- [ ] M14: `SearchIncidents` with filters, title search, pagination and row links
- [ ] M13: `GetDashboard` read model (polling for now)
- [ ] M15 (shell): login, dashboard, declare form, incident detail, history list
- [ ] Gate: declare in under 30 seconds (NFR-2), service statuses change, resolve restores them, history filters work

### P3: Chat and real-time
- [ ] M10: channels `user:{id}`, `incident:{id}`, `dashboard`; auth on connect; resume and replay
- [ ] M09: `PostMessage`, `ListMessages`, `PinMessage`, presence, @mention parsing; replace the M05 room stub
- [ ] M06: `postStatusUpdate` (Internal and Stakeholder audience), stakeholder current-status view
- [ ] M13: switch the dashboard to live push via M10
- [ ] M15: incident room (chat, presence, timeline panel, updates)
- [ ] Gate: messages and pins reach a second browser within about 2 seconds (NFR-1), Viewers cannot post

### P4: Notifications
- [ ] M11: routing table, preference filtering, in-app feed with read flags, `NotificationChannel` interface
- [ ] M16: `ChannelRegistry` (register, get, listEnabled, isEnabled) and the `IncidentSource` contract (interface only)
- [ ] M12: sandbox mode, outbox store and viewer, FR-19 templates, optional SMTP via config
- [ ] M05 and M06: replace the notification stub with real events
- [ ] M15: notification bell and feed, preferences screen, outbox screen (admin)
- [ ] Gate: declare, severity or state change, assignment, mention and resolve each notify the right people in-app and by email, respecting preferences

### P5: Actions and postmortem
- [ ] M07: `createAction`, `assignAction`, `changeActionStatus`; FollowUp actions after resolve
- [ ] M08: auto-created draft on `incident.resolved`, `updatePostmortem`, `publishPostmortem` (IC or Admin), export
- [ ] M15: actions panel, postmortem editor and published view
- [ ] Gate: resolve produces a pre-filled draft, a Responder edits it, only IC or Admin can publish, stakeholders see published ones

### P6: Demo and hardening
- [ ] M17: complete the seeded past incident (timeline, chat, actions, published postmortem), `load` and `reset`, production guard
- [ ] M15: finish remaining screens, role-aware visibility, local time-zone display (NFR-7)
- [ ] End-to-end walkthrough of the five flows in requirements.md Section 9
- [ ] Run every module's acceptance criteria and record results in Section 7
- [ ] Review non-functional items: NFR-1 latency, NFR-3 auditability, NFR-5 security, NFR-6 persistence
- [ ] Write the README (how to run, seed, switch email to SMTP)

## 4. Integration points to watch

| Point | Risk | Handling |
|---|---|---|
| M05 declare needs M09 `createRoom` and M11 notifications, but both are built later | Declare cannot be finished in P2 | Stub both in P2, replace in P3 and P4 |
| M11 owns the `NotificationChannel` interface, M16 owns the registry, M12 implements | Circular build order | Build in order M11, M16, M12 |
| Every module writes to M03 | Event name drift | Keep the event catalog in one place (see Section 6) and check it in review |
| M10 relays events produced by many modules | Missed or duplicate pushes | Test the resume and replay path (M10 criteria) with real traffic from M09 and M13 |
| M17 writes through other modules' operations | Seed breaks when specs change | Re-run the seed in every phase gate |

## 5. Open decisions (blocking or likely to change specs)

| # | Question | Affects | Decision | Owner |
|---|---|---|---|---|
| 1 | Can Viewers declare incidents? (FR-5 vs FR-36; specs assume no) | M01, M05, M15 | Pending | |
| 2 | Can Viewers read responder chat or the timeline? (specs assume no; FR-21 and FR-37 are ambiguous) | M01, M09, M13, M15 | Pending | |
| 3 | Can a resolved incident be reopened? (specs assume no) | M05, M08 | Pending | |
| 4 | Is `root_cause` required to publish a postmortem? | M08 | Pending | |
| 5 | Can Responders assign actions or set service status? | M04, M07 | Pending | |
| 6 | How should declare behave if chat room creation fails? | M05, M09 | Pending | |
| 7 | Audience split for status updates (Internal vs Stakeholder) | M06, M11 | Pending | |
| 8 | Default email preferences per event | M02, M11, M12 | Pending | |
| 9 | WebSocket vs SSE | M10 | Pending | |
| 10 | Minor defaults: SEV2 default severity, Admin-only outbox viewer, shared demo password, lockout and retry values, idempotency window for incident sources, seed `reset` behavior | M01, M12, M16, M17 | Pending | |

## 6. Reference decisions (fill in at P0)

- Tech stack: TypeScript on Node 22+ (dev on 24), Express, zod for validation and config, Vitest + supertest. Frontend (M15) planned as React + Vite in `web/` at P2.
- Data store: SQLite via built-in `node:sqlite` (no native build; file at `DB_PATH`). Decision to revisit if scale demands.
- Real-time transport: WebSocket (`ws`) proposed, pending open decision 9 (SSE is the fallback). Decide before P3.
- Event catalog: defined across the module specs; consolidate into one file under `docs/` when P0 starts
- Definition of Done for a module: spec acceptance criteria pass, permissions enforced per the M01 matrix, events written to M03, spec Status updated

## 7. Verification log

Record acceptance results as modules complete.

| Module | AC passed / total | Date | Notes |
|---|---|---|---|
| M01 | 10 / 10 | 2026-12-07 | tests/m01-auth.test.ts; uses UserRepository directly, re-run after M02 service and M05 context wiring |
| M02 | 9 / 9 | 2026-12-07 | tests/m02-users.test.ts; demotion-of-active-IC rule uses an injectable port, wire to M05 in P2 |
| M03 | 13 / 13 | 2026-12-07 | tests/m03-timeline.test.ts; M01 authorize and M05 incident lookup are stubs, re-run after wiring (AC4, 5, 12, 13) |
| M04 | 9 / 9 | 2026-12-07 | tests/m04-services.test.ts; archive-block and IC-set-status use an IncidentPort stub until M05 |
| M05 | 12 / 12 | 2026-12-07 | tests/m05-incidents.test.ts (22 tests); M01 context and M03 incident lookup now wired to real incidents; createRoom is a stub (M09, P3) |
| M06 | 0 / 9 | | |
| M07 | 0 / 10 | | |
| M08 | 0 / 11 | | |
| M09 | 0 / 10 | | |
| M10 | 0 / 9 | | |
| M11 | 0 / 10 | | |
| M12 | 0 / 11 | | |
| M13 | 0 / 8 | | |
| M14 | 0 / 10 | | |
| M15 | 0 / 9 | | |
| M16 | 0 / 9 | | |
| M17 | skeleton: AC1 (partial), 2, 4, 7, 9 | 2026-12-07 | tests/m17-seed.test.ts; full 10 criteria in P6 |

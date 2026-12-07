# M17: Seed and Demo Data

Status: Draft v1
Layer: Extensibility and demo

## 1. Purpose
Defines the demo dataset and the seed script behaviour so a fresh installation can be demonstrated immediately: users for every role, a service catalog, and one fully documented resolved incident.

## 2. Requirements covered
- FR-40: seed loads sample users per role, a set of services, and one resolved incident with timeline, chat, actions and a published postmortem.
- NFR-3, NFR-7: seeded records carry actor and UTC timestamps.
- NFR-5: seeded passwords are hashed through M01, never stored in plain text.
- FR-39: seeded email sends to the sandbox outbox only.

## 3. Scope
**In scope:** dataset definition, demo password policy, seed and reset behaviour, idempotency, safety guard.
**Out of scope:** bulk or performance data, production data migration, additional past incidents (see Q2), real email delivery, active (unresolved) incident (see Q3).

## 4. Data owned
Seed content only; the entities belong to their modules. All seeded rows are tagged as seed data (a `seedKey` or equivalent marker) so reset can find them.

### Users (all emails at example.com)
| Name | Email | Role |
|---|---|---|
| Alex Admin | admin@example.com | Admin |
| Priya Commander | ic@example.com | Incident Commander |
| Sam Responder | responder1@example.com | Responder |
| Dana Responder | responder2@example.com | Responder |
| Vic Viewer | viewer@example.com | Viewer/Stakeholder |
| Maya Manager | manager@example.com | Viewer/Stakeholder |

Demo password policy: one shared documented demo password supplied through configuration (default documented in the README, for example `Demo!2026`), hashed by M01 on load. It must be overridable via config and the seed refuses to run when the environment is marked production (see Section 6). Notification preferences use the defaults from M02.

### Services (name, owning team, initial status)
| Service | Owning team | Status |
|---|---|---|
| Customer API | Platform | Operational |
| Web App | Frontend | Operational |
| Payments | Payments | Operational |
| Authentication | Identity | Operational |
| Primary Database | Data | Operational |
| Notifications | Platform | Operational |

### Past incident (resolved)
- Title: "Payments failing due to database connection exhaustion"; SEV1; resolved; commander Priya Commander; declared by Sam Responder; participants: Priya, Sam, Dana; affected services: Payments (Outage), Primary Database (Degraded). Declared about 7 days before seeding, duration about 90 minutes; timestamps are generated relative to seed time (UTC).
- Timeline (via M03, at least 12 entries): `incident.declared`, `service.status_changed` (x2), `participant.added`, `incident.state_changed` (Investigating to Identified to Monitoring), `incident.severity_changed` (SEV2 to SEV1 early on), `action.created` and `action.status_changed`, `status_update.posted` (x2), `message.pinned` (x1), `timeline.note_added` (x1), `incident.resolved`, service restores, `postmortem.created`, `postmortem.published`.
- Chat (M09): at least 15 messages across Priya, Sam, Dana, in realistic order, one pinned, one @mentioning Dana.
- Status updates (M06): 2 stakeholder-visible, one while Identified, one on Monitoring/Resolved.
- Actions (M07): 3 incident actions (for example "Increase DB connection pool", "Roll back release 2.14", "Add alert on connection saturation") with mixed owners, all Done, plus 2 postmortem follow-ups in Open and In Progress, one with a due time.
- Postmortem (M08): Published, published by Priya; summary, impact, duration, affected services and timeline pre-filled; root cause, what went well, what went wrong, lessons learned filled with plausible text; follow-up actions linked to the 2 follow-up items.

## 5. Interfaces
**Provides:**
- `seed` operation (run by command line): modes `load` (default) and `reset`.
- Output: a summary of counts created, skipped, removed, and the demo credentials table (emails and where the password is configured).

**Consumes:** M01 (create users with hashed passwords), M02, M04, M05, M03, M06, M07, M08, M09 via their operations or storage layer so that validation and invariants hold; M03 entries are written with seeded historical timestamps.

## 6. Business rules and permissions
- Run by the operator from the command line only; not exposed through the app or API.
- Idempotent `load`: runs match existing seed rows by stable `seedKey` (email for users, name for services, fixed key for the incident); existing rows are left unchanged, missing ones are created. Running twice yields the same data with zero duplicates.
- `reset`: deletes only rows tagged as seed data (including the incident and its dependent chat, timeline, actions, postmortem), then reloads. User-created data (incidents, users, services without a seed tag) is never touched. Users may be left alone if it would orphan non-seed records (see Q4).
- Safety guard: refuses to run when the environment is marked production, unless an explicit override flag is passed.
- Atomic: a failure mid-run leaves no partial incident (all-or-nothing for the past incident).
- Seeded timeline entries are the only exception to "timestamps equal creation time": they carry historical times, but are still append-only after load. The seed never edits entries later; `reset` is the only removal path and is operator-only.
- Seeding does not send notifications or emails.
- Skeleton seed (build order step 1): users and services only; the full set arrives with step 6.

## 7. Events written to timeline / notifications triggered
Writes the historical timeline entries above for the seeded incident only. Emits no notifications, no real-time pushes and no email.

## 8. UI touchpoints
Seeded data is visible on: login (credentials from README), dashboard (6 services, no active incidents), history (1 resolved incident), incident room and postmortem (published, readable by Viewer), outbox (empty after seed).

## 9. Non-functional notes
- Runs in seconds on an empty database.
- Deterministic content; only timestamps are relative to seed time.
- Seed password documented and clearly labelled demo-only.

## 10. Acceptance criteria
1. Given an empty database, when `seed load` runs, then 6 users (1 Admin, 1 IC, 2 Responders, 2 Viewers), 6 services and 1 resolved incident exist.
2. Given a completed seed, when `seed load` runs again, then no rows are added or changed and the summary reports all skipped.
3. Given the seeded incident, then it has at least 12 timeline entries in chronological order, at least 15 chat messages, 3 Done actions plus 2 follow-ups, and a Published postmortem.
4. Given any seeded user, when logging in with the demo password, then login succeeds; and no stored password equals the plain text.
5. Given a user-created incident, when `seed reset` runs, then that incident remains intact and the seed incident is rebuilt identical in content.
6. Given a seeded Viewer, when opening the seeded incident, then the status view and the published postmortem are visible and no write controls appear.
7. Given the production marker set, when `seed load` runs without override, then it aborts with a message and writes nothing.
8. Given a failure while writing the seeded chat, then no partial seeded incident remains.
9. Given the seed ran, then the email outbox is empty and no notifications exist.
10. Given the seeded timeline, then every entry has actor and UTC timestamp, and all dates fall before the seed time.

## 11. Open questions
- Q1: One shared demo password (assumed) versus per-user passwords.
- Q2: One past incident per FR-40; a second incident would improve history filter demos but is not required.
- Q3: An active incident for dashboard demo is not in FR-40; it can be declared live in the demo. Confirm.
- Q4: Whether `reset` should remove seed users that now own non-seed data (assumed it keeps them).
- Q5: Exact names, titles and text above are illustrative and may be adjusted.

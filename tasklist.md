# Incident Management Platform: Task List

Status: Draft v1 (no code written yet)
Date: 2026-12-07
Derived from: [plan.md](plan.md). Details for each module live in its spec under [docs/modules/](docs/modules/).

## How to use

- Work top to bottom. Tasks within a phase are ordered by dependency; a task marked `‖` can run in parallel with the one above it.
- Tick `[x]` when done. A task is done only when its "Done when" condition holds.
- Task ids are `P<phase>.<n>`. Module ids (M01..M17) point to the spec that defines the detail, including the acceptance criteria (AC) in its section 10.
- When a module's last task is done, update its row in [plan.md](plan.md) (tracker and verification log).

Legend: `Spec` = read the module spec before starting. `AC` = run that module's acceptance criteria.

---

## P0: Decisions and setup

| Done | Id | Task | Module | Done when |
|---|---|---|---|---|
| [ ] | P0.1 | Review the 10 open decisions in plan.md Section 5 and record an answer for each, starting with Viewer access (items 1 and 2) | all | Decision column filled in plan.md |
| [ ] | P0.2 | Update affected specs for each decision (M01 matrix, M05, M09, M13, M15 first) | M01, M05, M09, M13, M15 | Specs match the decisions, no "assumed" notes left for resolved items |
| [x] | P0.3 | Choose tech stack, data store and real-time transport (WebSocket or SSE); record in plan.md Section 6 | M10, NFR-8 | Section 6 filled in |
| [ ] | P0.4 | Consolidate the event catalog into one file, `docs/events.md` (name, emitter, consumers, payload fields) from all specs | all | Every event used in a spec appears once |
| [ ] | P0.5 | Consolidate the permission keys into one table in M01 and check every module's operations against it | M01 | No module references a key missing from the matrix |
| [x] | P0.6 | Create the project skeleton: folder layout mirroring modules, config loading (including email mode), lint and test runner, one health-check route | all | Skeleton starts and a trivial test passes |
| [x] | P0.7 | Build the shared event bus (publish, subscribe) and the common error and permission-denied shapes | M03, M11 | A test publishes an event and two subscribers receive it |
| [ ] | P0.8 | Set spec Status to Approved for the P1 modules | M01 to M04 | Status lines updated |

---

## P1: Foundation and catalog

### M03 Audit and Timeline Engine (first, everything writes to it)
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P1.1 | Spec. Create the event store schema and the envelope (id, incident_id, type, actor, UTC occurred_at, sequence, payload, source_ref, idempotency_key) | Schema migrates cleanly |
| [x] | P1.2 | Implement `append_event` as internal-only, with idempotency key handling and per-incident sequence | Duplicate key is ignored, sequence is gapless |
| [x] | P1.3 | Enforce immutability: no update or delete path in code or data layer | A test attempting edit or delete fails |
| [x] | P1.4 | Implement `get_timeline` (chronological, filter by type, pagination) and `subscribe` | Entries come back in order |
| [x] | P1.5 | Implement `add_note` (manual note, emits `timeline.note_added`) and `export_timeline` | Note appears as a new entry, original untouched |
| [x] | P1.6 | Audit-log path for non-incident events (`incident_id = null`) | `auth.*` and `user.*` events can be stored |
| [x] | P1.7 | AC: M03 (13 criteria) | All pass, logged in plan.md |

### M01 Auth and Access Control
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P1.8 | Spec. Define the user and session storage needed by auth (coordinate the user table with M02) | Schema agreed |
| [x] | P1.9 | Password hashing and verification | Plain passwords never stored or logged |
| [x] | P1.10 | `login`, `logout`, `get_current_user`, session expiry | Correct credentials give a session, wrong ones give an identical generic failure |
| [x] | P1.11 | Lockout after repeated failures, `auth.login_failed` and `auth.account_locked` events to M03 | Spec's lockout criteria pass |
| [x] | P1.12 | `change_password` and admin `set_password` (revokes sessions) | Old sessions rejected after reset |
| [x] | P1.13 | Permission matrix as data, `authorize(actor, key, context)` with per-incident IC and participant context, and `list_permissions_for` | Every matrix cell has a test for each role |
| [x] | P1.14 | `validate_session_for_socket` for the gateway | Valid token returns user, invalid is rejected |
| [x] | P1.15 | Request-level middleware that applies authentication and input validation to every route | Unauthenticated calls to a protected route return an error |
| [x] | P1.16 | AC: M01 (10 criteria) | All pass |

### M02 User Management
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P1.17 | Spec. User entity and CRUD (Admin only), deactivate and reactivate | Created user can log in |
| [x] | P1.18 | Role assignment and change, with session revocation on role change or deactivation | Role change takes effect immediately |
| [x] | P1.19 | Notification preference storage: `get/set_preferences` (on/off per event type, FR-20) with defaults from P0.1 | Defaults apply to new users |
| [x] | P1.20 | `resolve_recipients_prefs` for use by M11 | Returns who wants which category |
| [x] | P1.21 | `user.*` events to the audit log | Events visible in M03 |
| [x] | P1.22 | AC: M02 (9 criteria) | All pass |

### M04 Service Catalog and Status
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P1.23 | Spec. Service CRUD and archive (Admin), with `service.created/updated/archived` events | Archived services hidden from new incidents |
| [x] | P1.24 | `setServiceStatus` with required reason, and `bulkSetServiceStatus` | Status changes atomically |
| [x] | P1.25 | Status history (who, when, why) and its query (FR-4) | History lists every change |
| [x] | P1.26 | Emit `service.status_changed`, with incident_id when linked | Timeline entry appears for linked incidents |
| [x] | P1.27 | AC: M04 (9 criteria) | All pass |

### P1 wrap-up
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P1.28 | M17 skeleton: seed users for each role and the service list, runnable and repeatable | Seed run twice gives no duplicates |
| [x] | P1.29 | Gate: log in as each role, confirm denials per the matrix, change a service status and see it in history | Gate passes, plan.md phase status updated |

---

## P2: Incidents

### M05 Incident Lifecycle
| Done | Id | Task | Done when |
|---|---|---|---|
| [x] | P2.1 | Spec. Incident, IncidentService and Participant schema | Migrates cleanly |
| [x] | P2.2 | `declareIncident` with minimal required fields (title, severity, at least one service), declarer becomes IC and first participant | Declare succeeds with only required fields |
| [x] | P2.3 | On declare: set service status via M04, write `incident.declared` and `participant.added`, call the `createRoom` stub | All three side effects occur |
| [x] | P2.4 | State machine (Investigating, Identified, Monitoring, Resolved) with role checks and `incident.state_changed` | Illegal transitions rejected, each change logged |
| [x] | P2.5 | `changeSeverity` (`incident.severity_changed`) | Change logged with before and after |
| [x] | P2.6 | `changeCommander` handover (`incident.commander_changed`) | New IC gains IC permissions, old IC loses them |
| [x] | P2.7 | `addParticipant` / remove / self-join (`participant.added`, `participant.removed`) | Participant list updates and is logged |
| [x] | P2.8 | Link and unlink services (`incident.service_linked/unlinked`) | Status handled per spec |
| [x] | P2.9 | `previewResolve` and `resolveIncident` with a restore decision for each service (FR-11), emit `incident.resolved` | Resolve cannot finish without a decision per service |
| [x] | P2.10 | Notification emit stub (no-op subscriber) so the events are already published | Events fire on a test subscriber |
| [x] | P2.11 | AC: M05 (12 criteria) | All pass |

### M14 Incident History and Search ‖ M13 Dashboard
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P2.12 | Spec. `SearchIncidents` with filters (service, severity, state, date range), title text, newest first, pagination | Each filter and combination returns correct rows |
| [ ] | P2.13 | Per-row `links` to timeline, chat log, actions, postmortem | Links resolve to the right incident |
| [ ] | P2.14 | AC: M14 (10 criteria) | All pass |
| [ ] | P2.15 | Spec. `GetDashboard` read model: services with status, active incidents | Matches live data |
| [ ] | P2.16 | AC: M13 (8 criteria), noting the live-push criteria are deferred to P3 | Non-live criteria pass |

### M15 Web Client, first slice
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P2.17 | Spec. App shell, routing, session handling, role-aware navigation, timezone helper (UTC to local) | Routes hidden or blocked per role |
| [ ] | P2.18 | Login screen | Each seed role can sign in |
| [ ] | P2.19 | Dashboard screen (polling for now) | Shows services and active incidents |
| [ ] | P2.20 | Declare incident form with defaults, optimised to finish under 30 seconds (NFR-2) | Timed walkthrough meets target |
| [ ] | P2.21 | Incident detail page: header, state and severity controls, participants, resolve flow | IC can change state and resolve |
| [ ] | P2.22 | Incident history page with filters and search | Filters work from the UI |
| [ ] | P2.23 | Gate: declare, change, resolve, and find it in history | Gate passes, plan.md updated |

---

## P3: Chat and real-time

### M10 Real-time Gateway
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P3.1 | Spec. Connection handshake using `validate_session_for_socket` and revocation handling | Invalid or revoked tokens are disconnected |
| [ ] | P3.2 | Channels `user:{id}`, `incident:{id}`, `dashboard` with subscribe-time permission checks | Viewer cannot subscribe to a channel the matrix forbids |
| [ ] | P3.3 | Publish API for modules, ordered delivery per channel | Messages arrive in order |
| [ ] | P3.4 | Replay buffer, `resume_from` and `resync_required` | Reconnecting client catches up or is told to resync |
| [ ] | P3.5 | Push-only messages: `notification.created`, `notification.read_state`, `timeline.entry_added` | Defined and delivered |
| [ ] | P3.6 | AC: M10 (9 criteria) | All pass |

### M09 Incident Chat
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P3.7 | Spec. Room and message schema, replace the M05 `createRoom` stub with the real one | Declare creates a real room |
| [ ] | P3.8 | `PostMessage` (participants who may post; Viewers denied) and `ListMessages` by `seq` | Messages persist and reload in order |
| [ ] | P3.9 | Live delivery over `incident:{id}` | Second client sees a message within about 2 seconds |
| [ ] | P3.10 | `PinMessage` (and unpin) emitting `message.pinned` so M03 records it | Pinned message appears on the timeline |
| [ ] | P3.11 | @mention parsing, emitting `message.mentioned` | Mentioned user identified, non-participant case per spec |
| [ ] | P3.12 | Presence (`GetPresence`, joined and left events) | Room shows who is online |
| [ ] | P3.13 | AC: M09 (10 criteria) | All pass |

### M06 Status Updates
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P3.14 | Spec. `postStatusUpdate` (message plus state, Internal or Stakeholder audience), emits `status_update.posted` | Update stored and on timeline |
| [ ] | P3.15 | `getStakeholderStatusView` (current state, latest stakeholder update, affected services, no chat) | Viewer sees only permitted content |
| [ ] | P3.16 | AC: M06 (9 criteria) | All pass |

### M15 second slice and M13 live
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P3.17 | Client connection layer: connect, auto-reconnect, resume, resync | Survives a dropped connection |
| [ ] | P3.18 | Switch the dashboard to live push, finish M13 live criteria | Status change shows without refresh |
| [ ] | P3.19 | Incident room layout: chat, presence, timeline panel, updates panel, note entry | All panels update live |
| [ ] | P3.20 | Stakeholder status view screen | Viewer sees status, no chat |
| [ ] | P3.21 | Gate: two browsers chat, pin, post an update; timeline matches; Viewer is blocked from chat | Gate passes, plan.md updated |

---

## P4: Notifications

### M11 Notification Service
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P4.1 | Spec. Define the `NotificationChannel` interface (`name`, `supports`, `send`, `health`) | Interface documented and typed |
| [ ] | P4.2 | Routing table: each domain event maps to recipients and channels | Every FR-19 event has a route |
| [ ] | P4.3 | Preference filtering using M02 (10 categories, email only) | Disabled category sends no email, still shows in-app |
| [ ] | P4.4 | In-app notification feed with read flags and mark-read | Counts update correctly |
| [ ] | P4.5 | In-app delivery through M10 (`user:{id}`) | Notification appears in under 2 seconds |
| [ ] | P4.6 | Failure handling and retry for channel sends | A failing channel does not block others |
| [ ] | P4.7 | AC: M11 (10 criteria) | All pass |

### M16 Integration Hooks
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P4.8 | Spec. `ChannelRegistry` (register, get, listEnabled, isEnabled), enabled by config, behavior for unknown channel at startup | Config enable and disable work |
| [ ] | P4.9 | `IncidentSource` contract with payload validation and system principal; interface only, no integration built | A test stub source can call declare |
| [ ] | P4.10 | AC: M16 (9 criteria) | All pass |

### M12 Email Channel
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P4.11 | Spec. Sandbox mode (default): write emails to the outbox store | No real mail sent by default |
| [ ] | P4.12 | Outbox operations and permission (list, view) | Admin sees messages |
| [ ] | P4.13 | Templates for the FR-19 events (declared, severity or status change, assignment, mention, resolution) plus stakeholder update | Each template renders with sample data |
| [ ] | P4.14 | Optional SMTP via configuration, health check | Switching config sends through SMTP |
| [ ] | P4.15 | Register M12 in M16's registry | M11 delivers through the registry |
| [ ] | P4.16 | AC: M12 (11 criteria) | All pass |

### Wiring and UI
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P4.17 | Replace the M05 and M06 notification stubs with the real M11 subscription | Declare produces notifications |
| [ ] | P4.18 | M15: notification bell and feed, read state, preferences screen, admin outbox screen | Works for each role |
| [ ] | P4.19 | Gate: each FR-19 event notifies the right users in-app and in the outbox, and preferences are respected | Gate passes, plan.md updated |

---

## P5: Actions and postmortem

### M07 Action Tracking
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P5.1 | Spec. Action schema (title, owner, status, due time, kind: normal or FollowUp) | Migrates cleanly |
| [ ] | P5.2 | `createAction` and `assignAction` (assignee notified, `action.created`, `action.assigned`) | Assignee gets in-app and email |
| [ ] | P5.3 | `changeActionStatus` and edits (`action.status_changed`, `action.updated`) | Every change on the timeline |
| [ ] | P5.4 | After resolve, only FollowUp actions can be created (FR-25) | Normal action after resolve is rejected |
| [ ] | P5.5 | `listActions` including a `kind` filter | M08 can read FollowUp actions |
| [ ] | P5.6 | AC: M07 (10 criteria) | All pass |

### M08 Postmortem
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P5.7 | Spec. Postmortem schema and sections | Migrates cleanly |
| [ ] | P5.8 | Auto-create a Draft on `incident.resolved`, pre-filled from M05, M03, M04 and M07 (summary, impact, duration, services, timeline) | Draft exists seconds after resolve |
| [ ] | P5.9 | `updatePostmortem` for editable sections (root cause, went well, went wrong, lessons, follow-ups), any responder | `postmortem.updated` logged |
| [ ] | P5.10 | `publishPostmortem` (IC or Admin only), publish rules from P0.1 decision 4 | Responder publish is denied |
| [ ] | P5.11 | Visibility: Draft to responders, Published to all including Viewers | Viewer sees only Published |
| [ ] | P5.12 | `exportPostmortem` as Markdown and a print-friendly view | Export matches the stored content |
| [ ] | P5.13 | AC: M08 (11 criteria) | All pass |

### UI and gate
| Done | Id | Task | Done when |
|---|---|---|---|
| [ ] | P5.14 | M15: actions panel in the incident room | Create, assign, update from UI |
| [ ] | P5.15 | M15: postmortem editor, publish control, published read view, export button | Full flow works from UI |
| [ ] | P5.16 | Gate: resolve, draft appears, Responder edits, IC publishes, Viewer reads | Gate passes, plan.md updated |

---

## P6: Demo and hardening

| Done | Id | Task | Module | Done when |
|---|---|---|---|---|
| [ ] | P6.1 | Spec. Finish the seed: one resolved past incident with timeline, chat, actions, and a published postmortem, written through module operations with historical timestamps | M17 | Seeded incident opens fully in the UI |
| [ ] | P6.2 | Seed `load` and `reset`, idempotent, with a production guard | M17 | Reset restores a clean demo, guard blocks production |
| [ ] | P6.3 | AC: M17 (10 criteria) | M17 | All pass |
| [ ] | P6.4 | Finish remaining M15 screens, role-aware hiding of controls (using `list_permissions_for`), local time-zone display | M15 | Each role sees only its allowed controls |
| [ ] | P6.5 | AC: M15 (9 criteria) | M15 | All pass |
| [ ] | P6.6 | End-to-end walkthrough of the five flows in requirements.md Section 9 (declare, respond, communicate, resolve, document) | all | Each flow completes without manual data fixes |
| [ ] | P6.7 | Re-run every module's AC on the integrated app and update the verification log | all | plan.md Section 7 fully filled |
| [ ] | P6.8 | Non-functional checks: NFR-1 latency, NFR-2 declare time, NFR-3 actor and UTC on every change, NFR-5 security, NFR-6 persistence after restart | all | Each NFR has a recorded result |
| [ ] | P6.9 | Security pass: validate inputs, confirm hashed passwords, check authorization on every route and socket subscription | M01, M10 | No unprotected route found |
| [ ] | P6.10 | Write the README: run, seed, demo accounts, switching email to SMTP, how to add a channel or source | all | A new person can start the demo from the README |
| [ ] | P6.11 | Mark all specs Status: Implemented and close out plan.md | all | plan.md shows every module Done |

---

## Summary

| Phase | Tasks | Modules covered |
|---|---|---|
| P0 | 8 | all (decisions, skeleton, event bus) |
| P1 | 29 | M01, M02, M03, M04, M17 skeleton |
| P2 | 23 | M05, M13, M14, M15 |
| P3 | 21 | M06, M09, M10, M13, M15 |
| P4 | 19 | M11, M12, M16, M15 |
| P5 | 16 | M07, M08, M15 |
| P6 | 11 | M17, M15, all |
| **Total** | **127** | |

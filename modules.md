# Incident Management Platform: Module Breakdown

Status: Draft v1 (design phase, no code written yet)
Date: 2026-12-07
Source: [requirements.md](requirements.md)

Each module has a folder under `docs/modules/` where its detailed specification will be recorded (see Section 6).

## 1. Layer 1: Foundation (cross-cutting)

| # | Module | Responsibility | Requirements |
|---|---|---|---|
| M01 | Auth and Access Control | Login, hashed passwords, roles (Admin, IC, Responder, Viewer), permission checks used by every module, read-only enforcement for stakeholders | FR-36, FR-37, NFR-5 |
| M02 | User Management | User CRUD (Admin), role assignment, per-user notification preferences | FR-20, Section 5 |
| M03 | Audit and Timeline Engine | Append-only event store written by every module; source of the incident timeline. Entries are immutable with actor and UTC time | FR-24, FR-26 to FR-28, NFR-3, NFR-7 |

## 2. Layer 2: Core domain

| # | Module | Responsibility | Requirements |
|---|---|---|---|
| M04 | Service Catalog and Status | Service CRUD and archive, current status (Operational, Degraded, Outage), status-change history | FR-1 to FR-4 |
| M05 | Incident Lifecycle | Declare, state transitions, severity changes, commander handover, participants, resolve (with prompt to restore service status), incident-to-service links | FR-5 to FR-11 |
| M06 | Status Updates | Internal and stakeholder-facing updates (message plus state); concise stakeholder "current status" view | FR-17, FR-21 |
| M07 | Action Tracking | Action items (owner, status, due time), assignment, post-incident follow-ups | FR-22 to FR-25 |
| M08 | Postmortem | Draft pre-filled from incident and timeline, editable sections, Draft/Published workflow (IC or Admin publishes), Markdown/print export | FR-29 to FR-32 |

## 3. Layer 3: Real-time and communication

| # | Module | Responsibility | Requirements |
|---|---|---|---|
| M09 | Incident Chat | Per-incident room, message persistence, presence, pin/key-event marking (feeds M03), @mentions | FR-12 to FR-16 |
| M10 | Real-time Gateway | Shared push transport for chat, in-app notifications and live dashboard updates | FR-18, NFR-1 |
| M11 | Notification Service | Event-to-recipient routing, preference filtering, in-app feed (read flags), `NotificationChannel` interface | FR-16, FR-18 to FR-20, FR-23 |
| M12 | Email Channel | Channel implementation: sandbox/log mode by default, optional SMTP, templates, in-app outbox viewer | FR-19, FR-39 |

## 4. Layer 4: Discovery and presentation

| # | Module | Responsibility | Requirements |
|---|---|---|---|
| M13 | Dashboard | Service status overview and active incidents | FR-3 |
| M14 | Incident History and Search | Newest-first list, filters (service, severity, state, date), title search, links into incident detail | FR-33 to FR-35 |
| M15 | Web Client (UI shell) | Layout, navigation, role-aware views, incident room page, stakeholder view, local time-zone display | NFR-2, NFR-7 |

## 5. Layer 5: Extensibility and demo

| # | Module | Responsibility | Requirements |
|---|---|---|---|
| M16 | Integration Hooks | `IncidentSource` interface (future monitoring webhooks) and pluggable channel registry. Interfaces only | FR-38 |
| M17 | Seed and Demo Data | Sample users per role, services, one resolved incident with timeline, chat, actions and published postmortem | FR-40 |

## 6. Dependencies

```
M01 Auth ──► (everything)
M05 Incident ──► M04 Services (sets status), M03 Timeline, M11 Notify, M09 Chat (creates room)
M06 / M07 / M09 ──► M03 Timeline (write), M11 Notify (emit)
M08 Postmortem ◄── M03 Timeline, M05 Incident, M07 Actions (read)
M11 Notify ──► M10 Realtime (in-app), M12 Email (via M16 interface)
M13 / M14 ──► read-only over M04, M05
```

Rules:
- M05 (Incident) is the central module.
- Layers 1 and 2 never depend on the UI or on a transport.
- Modules emit domain events; M03 and M11 subscribe. This keeps Slack and monitoring hooks addable later without touching core logic.

## 7. Build order

1. Foundation and catalog: M01, M02, M03, M04, M17 (skeleton seed)
2. Incidents: M05, M13, M14
3. Chat and real-time: M10, M09, M06
4. Notifications: M11, M12, M16
5. Actions and postmortem: M07, M08
6. UI and full seed data: M15 (alongside each milestone), M17

## 8. Specification folder structure

```
docs/
└── modules/
    ├── _template.md              # copy this when filling in a module spec
    ├── 01-foundation/
    │   ├── M01-auth-access-control/spec.md
    │   ├── M02-user-management/spec.md
    │   └── M03-audit-timeline-engine/spec.md
    ├── 02-core-domain/
    │   ├── M04-service-catalog-status/spec.md
    │   ├── M05-incident-lifecycle/spec.md
    │   ├── M06-status-updates/spec.md
    │   ├── M07-action-tracking/spec.md
    │   └── M08-postmortem/spec.md
    ├── 03-realtime-communication/
    │   ├── M09-incident-chat/spec.md
    │   ├── M10-realtime-gateway/spec.md
    │   ├── M11-notification-service/spec.md
    │   └── M12-email-channel/spec.md
    ├── 04-discovery-presentation/
    │   ├── M13-dashboard/spec.md
    │   ├── M14-incident-history-search/spec.md
    │   └── M15-web-client/spec.md
    └── 05-extensibility-demo/
        ├── M16-integration-hooks/spec.md
        └── M17-seed-demo-data/spec.md
```

Each `spec.md` follows `_template.md`. Extra files (diagrams, API drafts, wireframes) can sit beside it in the module folder.

## 9. Open design decisions

- Chat (M09) and Real-time Gateway (M10) are split because notifications and dashboard updates also need the transport. They can be merged if a smaller MVP is preferred.
- Dashboard (M13) is thin and could merge into M04/M05; kept separate because it reads from both.

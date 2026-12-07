# Incident Management Platform: Requirements & Analysis

Status: Draft v1 (analysis phase, no code written yet)
Date: 2026-12-07

## 1. Problem Statement

When a production system goes down, engineering teams need to:

1. Understand what is broken
2. Coordinate people in one place
3. Communicate updates to everyone affected
4. Track actions, covering both system status and team tasks
5. Document what happened afterwards

**Users:** the whole engineering team (responders, incident commanders, engineers, engineering managers and other stakeholders who need visibility).

## 2. Analysis of the Problem

The problem statement describes five needs. Each maps to a capability:

| Need | Capability | Core question it answers |
|---|---|---|
| Know what's broken | Incident declaration and service status tracking | "What is affected and how badly?" |
| Coordinate in a channel | Per-incident real-time chat | "Who is doing what, and where do we talk?" |
| Update people on changes | Real-time and email notifications, status updates | "Does everyone know the current state?" |
| Track actions (system + team) | Action items and a status/event timeline | "What was done, by whom, and what's still open?" |
| Document | Postmortem generated from the timeline | "What happened, why, and how do we prevent it?" |

### Key observations

- **The incident is the central entity.** Services, chat, actions, updates and the postmortem all hang off an incident.
- **The timeline is the backbone.** Status changes, chat highlights, actions and role assignments should all land in one chronological record. This record is what makes documentation cheap, because the postmortem can be pre-filled from it.
- **"Track actions" has two meanings.** The statement says "status of the application as well as team". We interpret it as (a) system status changes per service and (b) team action items with owner and state.
- **Different audiences need different views.** Responders need detail and speed. Stakeholders need a short, trustworthy status. The two should not mix in the same channel.
- **Time pressure shapes UX.** Declaring an incident must take seconds, with minimal required fields and sensible defaults. Everything else can be filled in later.
- **The system must be reliable during an outage.** The tool should not depend on the infrastructure that is failing. This is noted as a non-functional concern, and its full treatment is out of MVP scope.

## 3. Decisions Confirmed with Stakeholder

| Topic | Decision |
|---|---|
| Detecting what's broken | **Manual declaration plus a service catalog.** Users pick affected services and set status (Operational / Degraded / Outage). No monitoring integration in v1. |
| Coordination channel | **Built-in real-time chat room per incident.** No Slack/Teams dependency in v1. |
| Notifications | **In-app real-time plus email.** Email covers status changes, assignments and stakeholder updates. |
| Scope | **Demo/MVP.** One organization and team, simple role-based login, web app. Stack is open. |
| Severity and states | **Keep as is.** SEV1 to SEV3. States: Investigating, Identified, Monitoring, Resolved. |
| Stakeholder access | **Read-only, no chat.** Stakeholders see the status view, updates and postmortems and get notifications, but cannot post in the responder chat. |
| Postmortem publishing | **Incident Commander or Admin only.** Any responder can edit the draft. |
| Stack and demo data | **Stack chosen by us in the design phase.** Demo includes seed data (sample users, services and one past incident). |
| Incident history | **Basic filters in MVP.** Past incidents are listed and filterable by service, severity, state and date, with text search on the title. |
| Future integrations | **Hooks kept in the design, nothing built in MVP.** Notification channels and incident creation stay pluggable so Slack/Teams and monitoring webhooks can be added later. |
| Email in the demo | **Sandbox/log mode by default, SMTP optional.** Emails go to a viewable outbox. Real SMTP is enabled through configuration. |

## 4. Scope

### In scope (MVP)
- User login with roles
- Service catalog (create and maintain services)
- Declare, update and resolve incidents
- Per-incident real-time chat
- Status updates (internal and stakeholder-facing)
- Action items with owner, status and due time
- Auto-generated incident timeline
- Real-time in-app notifications and email notifications
- Postmortem document per incident (pre-filled from the timeline, editable)
- Incident list/dashboard with current system status
- Incident history with filters (service, severity, state, date) and title search
- Read-only stakeholder access
- Email sandbox/outbox mode, with optional SMTP
- Pluggable notification and incident-source interfaces (hooks only)
- Seed script with demo data

### Out of scope (MVP)
- Monitoring/alerting integrations (Datadog, Prometheus, PagerDuty)
- Slack/Teams mirroring
- SMS, push and on-call paging
- SSO and multi-organization tenancy
- Public status page for external customers
- Escalation policies and on-call schedules
- Analytics such as MTTR trends (candidate for later)

## 5. Users and Roles

| Role | Description | Key permissions |
|---|---|---|
| Admin | Manages users and the service catalog | Everything, plus manage users and services |
| Incident Commander (IC) | Leads one incident | Change severity and status, assign actions, post stakeholder updates, resolve the incident |
| Responder | Engineer working the incident | Chat, update actions, add timeline notes, edit postmortem |
| Viewer / Stakeholder | Manager, support or other teams | Read-only view of incidents and updates, receives notifications |

Assumption: any engineer can declare an incident. The declarer becomes the default IC and can hand off.

## 6. Functional Requirements

### 6.1 Service catalog and system status (track what's broken)
- FR-1: Admins can create, edit and archive services (name, description, owning team).
- FR-2: A service has a current status: Operational, Degraded or Outage.
- FR-3: A dashboard shows all services with their current status and any active incidents.
- FR-4: Every service status change is recorded with who, when and why.

### 6.2 Incident lifecycle
- FR-5: Any user can declare an incident with a title, severity (SEV1 to SEV3) and at least one affected service. All other fields are optional.
- FR-6: Declaring an incident sets the affected services' status and creates its chat room and timeline automatically.
- FR-7: Incident states: Investigating, Identified, Monitoring, Resolved. Changes are role-restricted and logged.
- FR-8: Severity can be changed during the incident, and the change is logged.
- FR-9: Each incident has an Incident Commander. Handover is supported and logged.
- FR-10: Responders can join or be added to an incident.
- FR-11: Resolving an incident prompts the user to restore the affected services' status.

### 6.3 Coordination channel
- FR-12: Each incident has a real-time chat room visible to its participants.
- FR-13: Messages show author and timestamp, and persist for later review.
- FR-14: A message can be pinned or marked as a key event, and it is then added to the timeline.
- FR-15: Users can see who is currently in the room.
- FR-16: Users can @mention a participant, which triggers a notification.

### 6.4 Updates and notifications
- FR-17: The IC or a responder can post a status update (message plus current state). Updates are listed chronologically on the incident.
- FR-18: In-app notifications are delivered in real time without a page refresh.
- FR-19: Email is sent for: incident declared, severity or status change, assignment, @mention, resolution.
- FR-20: Users can set which events trigger email (minimum: on/off per event type).
- FR-21: Stakeholders see a concise "current status" view without chat noise.

### 6.5 Action tracking
- FR-22: Action items have a title, owner, status (Open, In Progress, Done) and optional due time.
- FR-23: Actions are created and assigned from within the incident, and the assignee is notified.
- FR-24: All action changes are logged to the timeline.
- FR-25: Postmortem follow-up actions (preventative) can be tracked after the incident is resolved.

### 6.6 Timeline
- FR-26: A single read-only timeline per incident, in chronological order, shows: declaration, status and severity changes, service status changes, role changes, status updates, actions, pinned chat messages and resolution.
- FR-27: Users can add manual notes to the timeline.
- FR-28: Timeline entries are immutable. Notes can be added but entries cannot be deleted.

### 6.7 Documentation (postmortem)
- FR-29: After resolution, a postmortem document is created, pre-filled from incident data: summary, impact, duration, affected services and timeline.
- FR-30: Editable sections: root cause, what went well, what went wrong, lessons learned and follow-up actions.
- FR-31: Postmortem has status Draft or Published. Only the Incident Commander or an Admin can publish. Published ones are visible to all users, including stakeholders.
- FR-32: Postmortem can be exported (Markdown or print-friendly view).

### 6.8 Incident history and search
- FR-33: A history page lists all incidents, newest first.
- FR-34: History can be filtered by service, severity, state and date range, and searched by title text.
- FR-35: Each history entry links to the incident's timeline, chat log, actions and postmortem.

### 6.9 Access control for stakeholders
- FR-36: Viewer/Stakeholder users have read-only access. They cannot post in the incident chat, create actions or change state.
- FR-37: Stakeholders can see the incident status view, posted status updates and published postmortems, and they receive notifications.

### 6.10 Extensibility and demo support
- FR-38: Notification delivery and incident creation are built behind interfaces, so new channels (Slack/Teams) and sources (monitoring webhooks) can be added without changing core logic. No such integrations are built in the MVP.
- FR-39: Email runs in sandbox/log mode by default, with a viewable outbox in the app. Real SMTP is enabled through configuration.
- FR-40: A seed script loads demo data: sample users for each role, a set of services and one resolved incident with timeline, chat, actions and a published postmortem.

## 7. Non-Functional Requirements

- NFR-1 **Real-time:** chat and notifications appear within about 2 seconds.
- NFR-2 **Usability:** declaring an incident takes under 30 seconds and a few clicks.
- NFR-3 **Auditability:** every state change records actor and UTC timestamp.
- NFR-4 **Availability:** best-effort for MVP. Ideally hosted independently of the monitored systems (later concern).
- NFR-5 **Security:** authenticated access, role-based authorization, hashed passwords, input validation.
- NFR-6 **Persistence:** all incident data, chat and timelines are durable and queryable after the incident.
- NFR-7 **Time handling:** store UTC and display in the user's local time zone.
- NFR-8 **Simplicity:** a simple, easily run stack suitable for a demo, with a clear path to grow.

## 8. Core Data Model (conceptual)

- **User**: name, email, role
- **Service**: name, description, owning team, current status
- **Incident**: title, description, severity, state, commander, declared/resolved timestamps
- **IncidentService**: link between incident and affected services
- **Participant**: user in an incident, with role
- **Message**: incident, author, body, pinned flag, time
- **StatusUpdate**: incident, author, text, state at time of update
- **Action**: incident, title, owner, status, due time
- **TimelineEvent**: incident, type, actor, payload, time
- **Postmortem**: incident, status, summary, root cause, learnings
- **Notification**: user, event, read flag, delivery channel

## 9. Primary User Flows

1. **Declare:** engineer clicks "Declare incident", enters title, severity and services, then submits. The system creates the incident, chat and timeline, updates service status and notifies the team.
2. **Respond:** responders join the chat, the IC posts updates and assigns actions, and actions move to Done.
3. **Communicate:** the IC posts a status update. Stakeholders see it in-app and by email.
4. **Resolve:** the IC marks the incident Resolved and restores service status. The system creates a draft postmortem.
5. **Document:** the team fills in root cause and lessons, creates follow-up actions and publishes the postmortem.

## 10. Assumptions

- A: Single organization and team for the MVP.
- A: Email delivery is possible through a standard SMTP or email service. A sandbox/log-only mode is acceptable for the demo.
- A: Users have modern browsers and are online during incidents.
- A: Severity scale is SEV1 (critical) to SEV3 (minor) unless defined otherwise.
- A: Chat is text-only (no file uploads) in the MVP.

## 11. Open Questions (to confirm later)

All questions are resolved (see section 3). Nothing is open for the analysis phase.

Items deferred to the design phase:
1. Tech stack, hosting target and data storage choice.
2. Exact email templates and the notification preference defaults.

## 12. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope creep toward a full PagerDuty clone | Delays MVP | Hold the out-of-scope list firmly |
| Tool is down when production is down | Defeats the purpose | Keep hosting independent of monitored systems, with a simple deployment |
| Notification overload | Users ignore alerts | Per-event preferences, with stakeholder updates kept separate from chat |
| Postmortems not completed | Lost learning | Auto pre-fill and track follow-ups as actions |

## 13. Suggested Next Steps

1. Answer the remaining open questions in section 11.
2. Propose the tech stack and confirm the data model.
3. Move to design: wireframes of the dashboard, incident room and postmortem.
4. Plan the implementation in milestones: (1) catalog and incidents, (2) chat and timeline, (3) notifications, (4) actions and postmortem.

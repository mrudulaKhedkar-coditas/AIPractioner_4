# M05: Incident Lifecycle

Status: Draft v1
Layer: Core domain

## 1. Purpose
The central module. It owns the incident entity and its lifecycle: declaration, state and severity changes, commander handover, participants, affected-service links and resolution. It orchestrates M04, M03, M09 and M11 through direct calls and domain events.

## 2. Requirements covered
- FR-5: any user declares with title, severity (SEV1-SEV3) and at least one affected service; other fields optional.
- FR-6: declaring sets affected services' status and creates the chat room and timeline.
- FR-7: states Investigating, Identified, Monitoring, Resolved; role-restricted and logged.
- FR-8: severity changeable and logged.
- FR-9: each incident has an IC; handover supported and logged.
- FR-10: responders can join or be added.
- FR-11: resolving prompts to restore affected services' status.
- NFR-2 (declare under 30 seconds), NFR-3, NFR-7.

## 3. Scope
**In scope:** Incident, IncidentService, Participant; declare, change state, change severity, change commander, manage participants and affected services, resolve with service-restore step; `incident.*` and `participant.added` events.
**Out of scope:** chat content (M09); status update posts (M06); actions (M07); postmortem (M08); list/search (M14, which reads M05); monitoring-triggered declaration (M16 `IncidentSource` will call the same declare operation).

## 4. Data owned
**Incident**
| Field | Type | Notes |
|---|---|---|
| id | uuid | also a human reference, for example INC-12 (sequence) |
| title | string, 1-200 | required |
| description | string, 0-5000 | optional |
| severity | enum SEV1 / SEV2 / SEV3 | required |
| state | enum Investigating / Identified / Monitoring / Resolved | initial Investigating |
| commander_id | user id | defaults to declarer |
| declared_by | user id | |
| declared_at | UTC timestamp | |
| resolved_at | UTC timestamp, nullable | set once |
| resolved_by | user id, nullable | |
| chat_room_id | id | owned by M09, referenced here |

**IncidentService**: incident_id, service_id, status_set (the status applied on declare), status_before (captured for restore prompt), linked_at, unlinked_at nullable.

**Participant**: incident_id, user_id, role_in_incident (Commander / Responder / Observer), added_by, joined_at. Unique per (incident_id, user_id).

## 5. Interfaces
**Provides (operations):**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| declareIncident | title, severity, service_ids[] (min 1), per-service status? (default Degraded), description? | Incident | Admin, IC-capable users, Responder (any user except Viewer; see Open questions) |
| getIncident | id | Incident, services, participants | any authenticated user (Viewers get the stakeholder projection of M06) |
| changeState | incident_id, to_state, note? | Incident | IC of the incident, Admin |
| changeSeverity | incident_id, to_severity, reason? | Incident | IC, Admin |
| changeCommander | incident_id, new_commander_id, note? | Incident | current IC, Admin |
| addParticipant | incident_id, user_id | Participant | IC, Admin |
| joinIncident | incident_id | Participant | Responder, Admin (self) |
| removeParticipant | incident_id, user_id | Participant | IC, Admin (cannot remove the IC) |
| addAffectedService / removeAffectedService | incident_id, service_id, status? | IncidentService | IC, Admin |
| previewResolve | incident_id | per affected service: current status, proposed restore status (Operational), other active incidents affecting it | IC, Admin |
| resolveIncident | incident_id, service_restorations[] (service_id, to_status or "leave"), summary? | Incident | IC, Admin |

**Events emitted:** `incident.declared`, `incident.state_changed` (from, to), `incident.severity_changed` (from, to), `incident.commander_changed` (from, to), `participant.added`, `participant.removed` (new), `incident.service_linked` and `incident.service_unlinked` (new), `incident.resolved`.

**Consumes:** M01 (permissions, user lookup; Viewer cannot declare); M04 `bulkSetServiceStatus`, `listServices`; M09 `createRoom(incident_id, participants)`; M03 (timeline writes via events); M11 (notifications via events).

## 6. Business rules and permissions
**Declare (FR-5, FR-6)** performs these steps in one logical transaction:
1. Validate title, severity, at least one non-archived service.
2. Persist Incident (state Investigating, commander = declarer), IncidentService rows, Participant for the declarer as Commander.
3. Call M04 `bulkSetServiceStatus` for each service (default Degraded for SEV2/SEV3 and Outage for SEV1 unless the caller specified) with reason "Incident <ref> declared"; capture `status_before`.
4. Call M09 `createRoom`.
5. Emit `incident.declared` (M03 writes the first timeline entry; M11 notifies).
If steps 2-3 fail, nothing persists. If room creation fails, declaration still succeeds and room creation is retried; the incident is flagged `chat_pending` (see Open questions).

**State machine** (Resolved is terminal in v1)
| From | To | Allowed |
|---|---|---|
| Investigating | Identified | IC, Admin |
| Identified | Monitoring | IC, Admin |
| Monitoring | Investigating | IC, Admin (regression) |
| Identified | Investigating | IC, Admin |
| Monitoring | Identified | IC, Admin |
| Investigating / Identified / Monitoring | Resolved | via resolveIncident only |
| Resolved | any | not allowed (see Open questions) |
Same-state transitions are rejected. Direct changeState to Resolved is rejected; use resolveIncident.

**Severity:** may change in any non-resolved state, any direction; same value rejected.
**Commander handover:** new commander must be an active user with a role of IC-capable (Responder or above, not Viewer); they are auto-added as participant if absent; previous IC remains a Responder participant. Exactly one IC at all times.
**Participants:** Viewers are never participants with chat rights; they read via the stakeholder view. Joined/added Responders gain chat access in M09.
**Resolve (FR-11):**
1. `previewResolve` lists each linked service with current status and the proposed restore value (Operational) and flags services also affected by another unresolved incident (default action "leave").
2. `resolveIncident` requires one decision per linked service (restore to a status, or leave). Calls with a missing decision are rejected, which forces the prompt.
3. Applies M04 status changes (reason "Incident <ref> resolved"), sets state Resolved, resolved_at, resolved_by, emits `incident.resolved`. M08 then creates the draft postmortem (FR-29).
After resolve: severity, state, commander, services and participants are immutable; timeline notes (M03), follow-up actions (M07) and postmortem edits (M08) remain allowed.

## 7. Events written to timeline / notifications triggered
| Event | Timeline type | Notification (M11) |
|---|---|---|
| `incident.declared` | same | email + in-app to all active users with email pref on (FR-19) |
| `incident.state_changed` | same | email + in-app to participants and stakeholders |
| `incident.severity_changed` | same | email + in-app |
| `incident.commander_changed` | same | in-app to old and new IC; email to new IC |
| `participant.added` | same | in-app to the added user |
| `incident.resolved` | same | email + in-app to all (FR-19) |
| `incident.service_linked/unlinked` | same | in-app only |
Service status changes made during declare/resolve are written by M04 as `service.status_changed` entries.

## 8. UI touchpoints
- Declare dialog: title, severity, service multi-select; defaults and keyboard flow for NFR-2.
- Incident room header: severity, state, IC, affected services, state/severity controls (IC and Admin only).
- Resolve dialog with per-service restore choices.
- Participants panel with add and handover actions.

## 9. Non-functional notes
- Declare completes server side within 2 seconds under demo load.
- All writes record actor and UTC time (NFR-3).
- Concurrent state changes are rejected on stale version (optimistic concurrency).
- The declare operation is the stable entry point for future `IncidentSource` hooks (FR-38).

## 10. Acceptance criteria
1. Given a Responder, when they declare "API 500s" SEV2 with service "Payments API", then an incident exists in Investigating, the declarer is IC, the service is Degraded, a chat room exists, the timeline has `incident.declared`, and `incident.declared` was emitted.
2. Given a declare request with no services, then it is rejected with a validation error.
3. Given a Viewer, when they declare, then it is rejected as forbidden.
4. Given an incident in Investigating and the IC, when they change state to Identified, then state updates, a `incident.state_changed` timeline entry records from, to, actor and UTC time.
5. Given a Responder who is not IC, when they change state or severity, then it is rejected.
6. Given an incident, when the IC changes severity SEV2 to SEV1, then `incident.severity_changed` is logged; when SEV1 to SEV1, then it is rejected.
7. Given IC Alice, when she hands over to Bob (not a participant), then Bob becomes IC and participant, Alice stays a Responder participant, and `incident.commander_changed` is logged.
8. Given a Viewer as target, when the IC attempts handover, then it is rejected.
9. Given a Monitoring incident with two services, when the IC calls resolveIncident with a decision for only one, then it is rejected.
10. Given complete decisions (one restore to Operational, one leave), when resolved, then state is Resolved, resolved_at is set, one service is Operational, the other is unchanged, and `incident.resolved` is emitted.
11. Given a service also affected by another unresolved incident, when previewResolve runs, then it is flagged and the proposed default is "leave".
12. Given a Resolved incident, when the IC changes state or severity, then it is rejected.

## 11. Open questions
1. **Reopen:** is reopening a Resolved incident allowed? This spec says no for v1 (open a new incident and reference the old one). If allowed, add Resolved to Investigating, IC/Admin only, logged as `incident.state_changed`, clearing resolved_at and reopening the postmortem draft.
2. Who may declare: FR-5 says any user, yet FR-36 makes Viewers read-only. Assumed any role except Viewer; confirm with M01.
3. Default service status on declare (Degraded vs Outage by severity) is an assumption.
4. If chat room creation fails, should declare fail instead? Assumed no (retry).
5. Should every active user be notified on declare, or only participants and subscribed stakeholders? Resolved by M11 preferences; confirm defaults.
6. Is resolution allowed directly from Investigating, skipping Monitoring? Assumed yes.

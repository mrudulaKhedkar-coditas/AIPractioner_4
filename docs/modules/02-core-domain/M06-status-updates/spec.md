# M06: Status Updates

Status: Draft v1
Layer: Core domain

## 1. Purpose
Owns formal status updates posted on an incident (message plus state snapshot) and the concise, read-only "current status" view for stakeholders. It keeps broadcast communication separate from responder chat.

## 2. Requirements covered
- FR-17: IC or responder posts a status update (message plus current state); updates are listed chronologically.
- FR-21: stakeholders see a concise current-status view without chat noise.
- FR-37 (supporting): stakeholders see posted updates; M01 enforces read-only.
- FR-26: updates appear on the timeline.

## 3. Scope
**In scope:** StatusUpdate entity, post and list operations, audience flag, stakeholder current-status read model.
**Out of scope:** changing incident state (M05); chat (M09); delivery of emails and in-app notices (M11, M12); editing or deleting updates; public status page.

## 4. Data owned
**StatusUpdate** (immutable once posted)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| incident_id | uuid | |
| author_id | user id | |
| body | string, 1-2000 | plain text |
| incident_state | enum (M05 states) | snapshot of state at post time, taken by the server |
| incident_severity | enum | snapshot, for display |
| audience | enum Internal / Stakeholder | Stakeholder updates are visible in the stakeholder view |
| posted_at | UTC timestamp | |

**StakeholderStatusView** (read model, not stored): incident ref, title, severity, state, declared_at, duration (or total if resolved), affected services with current status (M04), latest Stakeholder update, ordered list of Stakeholder updates, link to published postmortem if any.

## 5. Interfaces
**Provides (operations):**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| postStatusUpdate | incident_id, body, audience (default Internal) | StatusUpdate | Internal: IC, Responder participants, Admin. Stakeholder: IC, Admin |
| listStatusUpdates | incident_id, audience filter?, paging (oldest first) | StatusUpdate[] | Internal and Stakeholder updates: IC, Responder, Admin. Viewers: Stakeholder only |
| getStakeholderStatusView | incident_id | StakeholderStatusView | any authenticated user, including Viewer |
| listActiveStakeholderViews | none | summary per unresolved incident | any authenticated user (feeds M13) |

**Events emitted:** `status_update.posted` (update id, incident_id, audience, state, author).
**Consumes:** M05 (`getIncident`, state and severity; membership), M04 (service statuses), M01 (permissions); `incident.*` events to refresh the view live via M10.

## 6. Business rules and permissions
- Updates are append-only: no edit or delete (corrections are a new update). Consistent with FR-28 spirit.
- `incident_state` is captured by the server; the caller cannot supply or change state. Posting an update never changes incident state.
- Posting is allowed while the incident is not Resolved. A final update can accompany resolution because posting is allowed up to the moment of resolve; after Resolved, posting is rejected (assumption; see Open questions).
- Stakeholder-audience updates are restricted to IC and Admin, per requirements Section 5 (IC posts stakeholder updates). Responders can post Internal updates only.
- Viewers can never post (FR-36) and never see Internal updates or chat content.
- Body must be non-blank after trimming; HTML is escaped on render.
- Stakeholder view is limited to the fields above; no participants' chat, no actions, no internal notes.
- Rate limit: none in MVP.

## 7. Events written to timeline / notifications triggered
| Event | Timeline type | Notification |
|---|---|---|
| `status_update.posted` (Internal) | `status_update.posted` | in-app to incident participants |
| `status_update.posted` (Stakeholder) | `status_update.posted` | in-app and email to all Viewer/Stakeholder users and participants, subject to preferences (M02, M11); real-time refresh of the stakeholder view |
Timeline payload: update id, body, audience, state, severity.

## 8. UI touchpoints
- "Post update" composer in the incident room (audience toggle visible to IC and Admin only).
- Chronological updates list on the incident page.
- Stakeholder current-status page: banner with severity, state and duration, affected-service chips, latest update, update history. No chat panel.

## 9. Non-functional notes
- Stakeholder view updates within about 2 seconds of a post or state change (NFR-1).
- View queries must be cheap and indexed by incident_id and posted_at; it is the most frequently read page during an outage.
- Times stored UTC, rendered locally (NFR-7).

## 10. Acceptance criteria
1. Given an IC and an incident in Identified, when they post a Stakeholder update "Fix deploying", then a StatusUpdate exists with incident_state Identified, audience Stakeholder, author and UTC time, and `status_update.posted` is emitted.
2. Given a Responder, when they post an Internal update, then it succeeds; when they post audience Stakeholder, then it is rejected as forbidden.
3. Given a Viewer, when they post an update, then it is rejected as forbidden.
4. Given three updates posted at different times, when listed, then they are returned in chronological order.
5. Given an Internal and a Stakeholder update, when a Viewer lists updates, then only the Stakeholder update is returned.
6. Given a Viewer opens the stakeholder view, then it shows severity, state, duration, affected-service statuses and the latest Stakeholder update, and contains no chat messages.
7. Given an update posted, when the state later changes, then the earlier update still shows its original state.
8. Given a Resolved incident, when anyone posts an update, then it is rejected.
9. Given a Stakeholder update posted, then the timeline of the incident contains a matching entry.

## 11. Open questions
1. Is the Internal/Stakeholder audience split desired, or should all updates be visible to stakeholders? FR-17 and FR-37 are ambiguous; this spec adopts the split from the requirements' "internal and stakeholder-facing" wording in modules.md.
2. Should Responders be allowed to post Stakeholder updates? FR-17 says "IC or a responder"; Section 5 reserves stakeholder updates to the IC. Spec follows Section 5.
3. Should a post-resolution closing update be allowed? Assumed no.
4. Should an update be tied to an optional state change in one action ("message plus current state")? Assumed no; M05 changes state separately.

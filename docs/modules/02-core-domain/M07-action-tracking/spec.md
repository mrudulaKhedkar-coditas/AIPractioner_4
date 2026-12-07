# M07: Action Tracking

Status: Draft v1
Layer: Core domain

## 1. Purpose
Owns team action items on an incident: who is doing what, with status and optional due time, including preventative follow-ups tracked after resolution. It answers "what was done and what is still open?".

## 2. Requirements covered
- FR-22: actions have title, owner, status (Open, In Progress, Done) and optional due time.
- FR-23: actions are created and assigned within the incident; assignee is notified.
- FR-24: all action changes are logged to the timeline.
- FR-25: postmortem follow-up actions can be tracked after the incident is resolved.

## 3. Scope
**In scope:** Action entity, create, assign, status change, edit, list; follow-up kind; due-time and overdue flag.
**Out of scope:** postmortem document (M08, which references actions); notification delivery (M11); recurring actions, subtasks, dependencies, external trackers.

## 4. Data owned
**Action**
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| incident_id | uuid | required |
| kind | enum Incident / FollowUp | FollowUp is preventative, usable after resolution |
| title | string, 1-200 | required |
| description | string, 0-2000 | optional |
| owner_id | user id, nullable | must be a non-Viewer user |
| status | enum Open / In Progress / Done | default Open |
| due_at | UTC timestamp, nullable | |
| created_by | user id | |
| created_at, updated_at | UTC timestamp | |
| completed_at | UTC timestamp, nullable | set when Done, cleared if reopened |

Derived: `overdue` = due_at in the past and status is not Done.

## 5. Interfaces
**Provides (operations):**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| createAction | incident_id, title, owner_id?, due_at?, description?, kind (default Incident) | Action | IC, Admin; Responder participants may create but not assign to others (see rules) |
| assignAction | action_id, owner_id | Action | IC, Admin |
| changeActionStatus | action_id, to_status | Action | the owner, IC, Admin; any Responder participant may also update (FR role table) |
| updateAction | action_id, title?, description?, due_at? | Action | creator, owner, IC, Admin |
| listActions | incident_id, status?, owner?, kind? | Action[] | any authenticated user for read; Viewers see title, owner, status only |
| listMyActions | user_id (self) | Action[] across incidents | any non-Viewer |

**Events emitted:** `action.created`, `action.assigned` (from owner, to owner), `action.status_changed` (from, to), `action.updated` (new, title, description or due change).
**Consumes:** M05 (incident existence, state, participants), M01 (permissions), M03 (timeline), M11 (notifications). M08 reads FollowUp actions through `listActions(kind=FollowUp)`.

## 6. Business rules and permissions
- Role table: IC and Admin create, assign, and change anything. Responders update status of any action in incidents they participate in, edit their own, and may create actions assigned to themselves or unassigned. Viewers have read-only access (FR-36).
- Owner must be a participant of the incident, or is auto-added via M05 `addParticipant` if a non-Viewer user (assumption, see Open questions). Viewers cannot be owners.
- Status transitions: any move among Open, In Progress and Done is allowed (including Done to Open to reopen); same-state change is rejected. Done sets completed_at.
- While the incident is not Resolved: kind may be Incident or FollowUp.
- After the incident is Resolved (FR-25): new actions must be kind FollowUp; creating kind Incident is rejected. Existing actions of either kind remain editable and their status changeable. This allows tracking preventative work indefinitely.
- Actions are never deleted; a mistaken action is set to Done with a note or retitled (keeps FR-28 integrity). Cancellation is an Open question.
- Due time must not be in the past at creation (a warning, not an error, is acceptable in UI; server rejects due_at earlier than now minus 1 minute).
- Changing owner to the same user is rejected.

## 7. Events written to timeline / notifications triggered
| Event | Timeline type | Notification |
|---|---|---|
| `action.created` | same, payload: id, title, owner, due | in-app to owner if assigned |
| `action.assigned` | same, payload: from, to | in-app and email to new owner (FR-19, FR-23) |
| `action.status_changed` | same | in-app to IC and owner (if actor is not the owner) |
| `action.updated` | same | none |
Follow-up actions created after resolution are still written to the incident timeline, after the `incident.resolved` entry.

## 8. UI touchpoints
- Actions panel in the incident room: list, quick add, inline status control, owner picker.
- "My actions" view across incidents.
- Follow-up section in the postmortem editor (M08), listing and adding FollowUp actions.
- Overdue badge.

## 9. Non-functional notes
- Every change records actor and UTC time (NFR-3).
- Assignment notification delivered within about 2 seconds in-app (NFR-1).
- Concurrent edits use last-write-wins on distinct fields with optimistic version check on status.

## 10. Acceptance criteria
1. Given the IC, when they create "Roll back deploy" assigned to Sam (Responder participant), then an Action exists with status Open, `action.created` and `action.assigned` are logged, and Sam gets an in-app notification and an email.
2. Given a Viewer, when they create or change an action, then it is rejected as forbidden.
3. Given a Responder participant, when they move an action Open to In Progress, then it succeeds and `action.status_changed` records from, to, actor and UTC time.
4. Given an action marked Done, then completed_at is set; when moved to Open, then completed_at is cleared.
5. Given an owner who is a Viewer, when assigning, then it is rejected.
6. Given a Resolved incident, when a user creates an action with kind FollowUp, then it succeeds and appears in the timeline after the resolution entry.
7. Given a Resolved incident, when a user creates an action with kind Incident, then it is rejected.
8. Given an action with due_at in the past and status Open, when listed, then overdue is true; once Done, overdue is false.
9. Given FollowUp actions exist, when M08 queries them, then it receives all with status and owner.
10. Given the same owner is set again, then it is rejected and nothing is logged.

## 11. Open questions
1. Should Responders assign actions to others? FR-23 says "assigned within the incident" and Section 5 gives the IC assignment rights; this spec restricts it to IC and Admin.
2. Should owners be auto-added as participants, or must they already be participants? Assumed auto-add.
3. Is a Cancelled status needed? Requirements list only Open, In Progress, Done; not added.
4. Who may create follow-ups after resolution when the IC is unavailable? Assumed IC, Admin and any Responder participant.
5. Reminders for overdue actions are out of scope unless confirmed.

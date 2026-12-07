# M15: Web Client (UI shell)

Status: Draft v1
Layer: Discovery and presentation

## 1. Purpose
Defines the browser application shell: navigation, screen inventory, role-aware visibility, the incident room layout, the stakeholder status view and the fast declare-incident form. It presents data from other modules and owns no business rules; the server (M01) remains the authority on permissions.

## 2. Requirements covered
- NFR-2: declaring an incident takes under 30 seconds and a few clicks.
- NFR-7: UTC stored, displayed in the user's local time zone.
- FR-3, FR-5, FR-12, FR-21, FR-33, FR-36, FR-37, FR-39: surfaced through screens below.
- NFR-1: live UI updates through M10 without refresh.
- NFR-5: UI hiding of actions is convenience only; server enforces.

## 3. Scope
**In scope:** screen inventory, navigation, role-aware visibility, incident room layout, stakeholder view, declare form, time display rules, email outbox viewer screen, notification bell and feed, empty/error/disconnected states.
**Out of scope:** visual design, branding, mobile apps, offline mode, file uploads in chat, public status page, localisation of language (English only).

## 4. Data owned
Client-side only: session token reference, user's detected time zone, UI filter state (kept in URL), last-viewed incident. No server entities.

## 5. Interfaces
**Provides:** the screens in the inventory. No APIs for other modules.
**Consumes:** M01 (login, current user and role), M02 (profile, notification preferences, user admin), M03 (timeline), M04 (services), M05 (incidents), M06 (updates, status view), M07 (actions), M08 (postmortem, export), M09 (chat, presence), M10 (live push), M11 (in-app feed, read flags), M12 (outbox listing), M13 (dashboard), M14 (search).

## 6. Business rules and permissions

### Screen inventory
| Route | Purpose | Roles | Data from | Key actions |
|---|---|---|---|---|
| `/login` | Sign in | anonymous | M01 | Sign in |
| `/` | Dashboard | all | M13 | Open incident, Declare (hidden for Viewer) |
| `/incidents` | History and search | all | M14 | Filter, search, paginate, open |
| `/incidents/new` | Declare form | Admin, IC, Responder (see Q1) | M04, M05 | Declare |
| `/incidents/:id` | Incident room (responders) or status view (Viewer) | all, layout varies | M05, M06, M07, M09, M03 | see layouts |
| `/incidents/:id/status` | Stakeholder status view | all | M05, M06 | Read only |
| `/incidents/:id/postmortem` | Postmortem view/edit | Draft: Admin, IC, Responder; Published: all | M08 | Edit sections, Publish (IC, Admin), Export |
| `/services` | Service catalog | all view; Admin edits | M04 | Create, edit, archive (Admin) |
| `/notifications` | In-app feed | all | M11 | Mark read, open source |
| `/settings/notifications` | Email preferences per event type | all (own) | M02 | Toggle on/off per event |
| `/admin/users` | User management | Admin | M02 | Create, edit, set role |
| `/admin/outbox` | Email outbox viewer | Admin (see Q2) | M12 | List, open message, filter by recipient/event |

### Rules
1. Navigation items and action buttons are shown only if the role may use them (matrix from M01). Viewers never see Declare, chat input, action create/edit, state change or publish controls.
2. A Viewer opening `/incidents/:id` is shown the status view; no chat content is requested.
3. A route the user may not access shows a "no access" screen; unauthenticated users go to `/login` and return to the intended route after sign-in.
4. All timestamps render in the browser's time zone with the zone abbreviation or offset shown on hover; relative time ("5 min ago") may be added but the absolute time must be available. API values stay UTC.
5. Server validation errors are shown beside the offending field; a rejected action (403) shows a clear message and no state change.

### Incident room layout (`/incidents/:id`, Admin/IC/Responder)
- Header: title, severity, state, commander, affected services with status, elapsed time; IC/Admin controls for state, severity, commander handover, resolve (resolve prompts to restore service status, FR-11).
- Main pane: chat (message list, composer, pin/key-event toggle, @mention picker); presence list (FR-15).
- Side panels (tabs or stacked): Timeline (read-only, with "add note"), Actions (list, create, assign, change status), Status updates (list, post update for IC/Responder), Participants (list, add).
- Live updates for all panels through M10; a visible banner when disconnected, and panels refetch on reconnect.
- After resolution: chat read-only, link to postmortem and follow-up actions.

### Stakeholder status view
Single column: title, severity, state, affected services and status, latest status update prominent, chronological list of posted status updates, link to published postmortem if any. No chat, timeline notes, actions or controls.

### Declare-incident form (NFR-2)
- Required fields only: title, severity, at least one affected service (multi-select with type-ahead). Severity preselected to SEV2 (see Q3); the declarer becomes IC by default (requirements, section 5).
- Optional fields collapsed: description, affected service status (defaults to Degraded), initial participants.
- Focus starts on title; submit via Enter or button; single screen, no wizard.
- On success go straight to the new incident room.
- Double-submit protection; errors keep entered values.

## 7. Events written to timeline / notifications triggered
None directly. The UI invokes other modules' operations which emit the events. The notification bell shows unread count from M11, updated live.

## 8. UI touchpoints
This module is the UI. Global elements: top bar (nav, notification bell, user menu with role and sign-out), live-connection indicator, toast for in-app notifications.

## 9. Non-functional notes
- Declare flow: at most 4 interactions from the dashboard to submit (click Declare, type title, pick service, submit).
- Live updates appear within about 2 seconds of server push (NFR-1).
- Supports current evergreen browsers; keyboard operable forms.
- Tokens or credentials are never put in URLs; user content is rendered escaped (NFR-5).

## 10. Acceptance criteria
1. Given a Responder on the dashboard, when they declare with title, one service and default severity, then they reach the incident room in 4 or fewer interactions and under 30 seconds.
2. Given a Viewer, when they open any incident, then they see the status view with no chat, composer, action or state controls.
3. Given a Viewer, when they navigate directly to `/incidents/new` or `/admin/users`, then a no-access screen shows.
4. Given a browser in UTC+5:30 and a timeline event stored at 10:00 UTC, then it displays as 15:30 local.
5. Given the declare form with an empty title, when submitted, then the error appears at the title field and nothing is created.
6. Given an Admin opens `/admin/outbox` with email in sandbox mode, then sent messages (recipient, subject, event type, time, body) are listed newest first.
7. Given an IC resolves an incident, then a prompt asks to restore each affected service status before completion.
8. Given the live connection drops, then a banner shows and, on reconnect, the room panels refresh to current state.
9. Given an unauthenticated user opens `/incidents/42`, then they are sent to login and return to `/incidents/42` after sign-in.

## 11. Open questions
- Q1: Requirements say "any user can declare" (FR-5) while the Viewer is read-only (FR-36). Assumed Viewer cannot declare; confirm with M01 matrix.
- Q2: Outbox viewer access is assumed Admin only (it exposes other users' mail); confirm.
- Q3: Default severity SEV2 is an assumption.
- Q4: Whether the Viewer can see the timeline is not stated; assumed no (status view only).

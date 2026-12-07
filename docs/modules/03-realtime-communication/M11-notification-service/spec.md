# M11: Notification Service

Status: Draft v1
Layer: 3 - Real-time and communication

## 1. Purpose
Subscribes to domain events, decides who must be told and through which channel, applies per-user preference filtering, stores the in-app notification feed with read flags, and dispatches through the pluggable `NotificationChannel` interface. It is the only place where event-to-recipient routing lives.

## 2. Requirements covered
- FR-16: @mention triggers a notification.
- FR-18: in-app notifications delivered in real time (via M10).
- FR-19: email for declared, severity/status change, assignment, mention, resolution (via M12).
- FR-20: users can set which events trigger email (on/off per event type minimum).
- FR-23: assignee notified on action assignment.
- FR-37: stakeholders receive notifications.
- FR-38: delivery behind an interface so channels can be added without core changes.
- NFR-1 (in-app within ~2 s), NFR-3.

## 3. Scope
**In scope:** routing table, recipient resolution, preference evaluation, deduplication, in-app Notification store and feed API, unread count, `NotificationChannel` contract, delivery attempt tracking.
**Out of scope:** preference storage UI/CRUD (M02 owns preferences data), email rendering/sending (M12), transport (M10), channel registry (M16), SMS/push/paging, digest batching.

## 4. Data owned
**Notification**: `id` (uuid), `user_id`, `event_type` (domain event name), `incident_id` (nullable), `title` (<=120 chars), `body` (<=500 chars), `link` (relative app path), `source_event_id` (id of originating domain event), `created_at` (UTC), `read_at` (nullable UTC; read flag = non-null), `category` (see Section 6).

**DeliveryRecord**: `id`, `notification_id`, `channel` (`in_app` | `email` | registered name), `status` (`pending` | `sent` | `failed` | `skipped`), `attempts` (int), `last_error` (nullable), `updated_at`.

Unique constraint on `(user_id, source_event_id, event_type)` for deduplication.

## 5. Interfaces
**Provides (operations):**

| Operation | Input | Output | Who |
|---|---|---|---|
| ListNotifications | filter `unread_only?`, `before_id?`, limit (default 30, max 100) | Notification list + `unread_count` | any authenticated user, own feed only |
| MarkRead | notification_id | Notification | owner |
| MarkAllRead | optional incident_id | count updated | owner |
| GetUnreadCount | none | int | owner |

Real-time (via M10, channel `user:{id}`): `notification.created {Notification, unread_count}`, `notification.read_state {unread_count}` (so other tabs sync).

**`NotificationChannel` interface contract (FR-38)** (implemented by M12 and future channels; registered through M16):
- `name`: unique string (e.g. `email`).
- `supports(event_type) -> bool`.
- `send(NotificationMessage) -> DeliveryResult`, where `NotificationMessage = {notification_id, event_type, recipient {user_id, display_name, email}, incident {id, title, severity, state, services}, subject_hint, body_text, link, data (event payload), locale, occurred_at}` and `DeliveryResult = {status: sent | failed | skipped, provider_ref?, error?, retryable (bool)}`.
- `health() -> ok | degraded | down`.
- Contract rules: `send` must be idempotent per `notification_id`; must not throw to the caller (errors returned in result); must return within 10 s; must not mutate core data. M11 retries retryable failures up to 3 times (1 min, 5 min, 15 min backoff, assumption) and records each attempt.
- The in-app channel is built into M11 and uses M10 `Publish`; it is not optional.

**Consumes (domain events):** `incident.declared`, `incident.state_changed`, `incident.severity_changed`, `incident.commander_changed`, `incident.resolved`, `participant.added` (M05); `service.status_changed` (M04); `status_update.posted` (M06); `action.created`, `action.assigned`, `action.status_changed` (M07); `message.mentioned`, `message.pinned` (M09); `postmortem.created`, `postmortem.published` (M08). Also M02 (read preferences, user email/active flag), M01 (role lookup), M05 (participants, commander), M16 (channel registry).

## 6. Business rules and permissions
**Routing table.** Recipients exclude the actor who caused the event (no self-notification). "All" = all active users (single org, FR-37).

| Domain event | Recipients | In-app | Email | Pref category (FR-20) |
|---|---|---|---|---|
| `incident.declared` | all Admins, all Viewers/Stakeholders, and the commander if not the actor | yes | yes | `incident_declared` |
| `incident.state_changed` | incident participants + commander + Viewers/Stakeholders | yes | yes | `status_change` |
| `incident.severity_changed` | participants + commander + Viewers/Stakeholders | yes | yes | `severity_change` |
| `incident.commander_changed` | new commander, previous commander, participants | yes | no | `role_change` |
| `incident.resolved` | participants + Viewers/Stakeholders + Admins | yes | yes | `resolution` |
| `participant.added` | the added user | yes | no | `role_change` |
| `action.assigned` (and `action.created` with an owner) | the assignee (once per event) | yes | yes | `assignment` |
| `action.status_changed` | action creator and commander | yes | no | `action_update` |
| `message.mentioned` | the mentioned user | yes | yes | `mention` |
| `message.pinned` | commander | no | no | none (timeline only) |
| `status_update.posted` | Viewers/Stakeholders + participants (if update is stakeholder-facing); participants only if internal | yes | yes if stakeholder-facing | `stakeholder_update` |
| `service.status_changed` | none via notification (dashboard push only by M10) | no | no | none |
| `postmortem.published` | all users | yes | no | `postmortem` |
| `postmortem.created` | commander | yes | no | `postmortem` |

**Preference filtering (FR-20).** Preferences are keyed by `category` and channel `email` (on/off), stored by M02. Rules:
- Email defaults: ON for `incident_declared`, `status_change`, `severity_change`, `resolution`, `assignment`, `mention`, `stakeholder_update`; OFF for `role_change`, `action_update`, `postmortem`. These are proposed defaults (design phase item from requirements section 11).
- In-app is always delivered; users cannot turn it off in MVP (only email is configurable per FR-20).
- Preference is evaluated at routing time; a later change does not affect already-created records.
- A user with no email, or inactive, gets in-app only (inactive users get nothing).
- `mention` and `assignment` emails ignore a global mute (none exists in MVP).

**Other rules:**
- Deduplication: one Notification per user per source event; if a user matches multiple routing rules for the same event, one record is created.
- Burst control: repeated `incident.state_changed`/`severity_changed` for the same incident within 60 s still create in-app items, but email is sent per event (no batching in MVP).
- A user may read and mark only their own notifications; enforced regardless of role.
- Viewers receive only information they may read (no internal-only status updates, no chat excerpts beyond their own mentions, which are not possible for Viewers since they are not participants-with-chat).
- Channel failure never blocks in-app delivery or the originating operation.

## 7. Events written to timeline / notifications triggered
M11 writes nothing to the timeline (M03): it is a consumer. It may log DeliveryRecord outcomes for diagnostics. Every notification it triggers is defined by the routing table above. It emits no domain events of its own except the real-time pushes `notification.created` and `notification.read_state` over M10.

## 8. UI touchpoints
Header bell with unread badge and toast on `notification.created`; notification dropdown/page with unread filter, mark-read, mark-all-read, click-through to link; preferences screen (M02/M15) lists categories with an email toggle and shows defaults; empty and error states.

## 9. Non-functional notes
- In-app: event received to `notification.created` pushed within 2 s (NFR-1). Email dispatch is asynchronous and must not delay in-app.
- Event handling is idempotent (at-least-once domain events); dedup constraint enforces this.
- Notification records retained as long as the incident data (NFR-6).
- Adding a channel requires only implementing `NotificationChannel` and registering with M16 (NFR-8, FR-38).

## 10. Acceptance criteria
1. Given an incident is declared by a Responder, When `incident.declared` fires, Then every Admin and Viewer receives one in-app notification within 2 s and, with default prefs, one email; the declarer receives none.
2. Given user U has turned `severity_change` email off, When severity changes, Then U gets an in-app notification and no email; DeliveryRecord for email is `skipped`.
3. Given an action is assigned to R, When `action.assigned` fires, Then R receives in-app and email (default) exactly once even if two rules match.
4. Given `message.mentioned` for U, Then U gets an in-app notification linking to the chat message and an email by default.
5. Given an internal `status_update.posted`, Then Viewers receive nothing; given a stakeholder-facing one, Then Viewers receive in-app and email.
6. Given the email channel is down, When an email send returns a retryable failure, Then M11 retries up to 3 times, records attempts, and the in-app notification is unaffected.
7. Given the same domain event delivered twice, Then only one Notification per recipient exists.
8. Given user A, When A calls MarkRead on user B's notification, Then it is rejected as not found/forbidden.
9. Given a new channel implementing `NotificationChannel` is registered in M16, When an event it supports fires, Then M11 calls `send` with no changes to routing code.
10. Given user has 3 unread, When they MarkAllRead in another tab, Then the first tab receives `notification.read_state` with count 0.

## 11. Open questions
- Email default set and `role_change`/`action_update` defaults are proposals needing sign-off.
- Should `incident.declared` email go to all Viewers or only those subscribed to the affected services (single org assumed, so all)?
- Should `message.pinned` ever notify? Default none.
- Retry backoff values and 10 s channel timeout are assumptions.
- Should in-app notifications be user-mutable per category in a later version?

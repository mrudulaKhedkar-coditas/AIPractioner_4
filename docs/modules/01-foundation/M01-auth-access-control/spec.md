# M01: Auth and Access Control

Status: Draft v1
Layer: Foundation

## 1. Purpose
Owns authentication (login, sessions, password hashing) and the single authoritative permission matrix. Every other module calls M01 to decide whether an actor may perform an operation, so that role rules live in one place.

## 2. Requirements covered
- FR-36: Viewer/Stakeholder users are read-only (no chat, no actions, no state changes).
- FR-37: Stakeholders can see status view, status updates and published postmortems, and receive notifications (read-side grants defined here).
- NFR-5: Authenticated access, role-based authorization, hashed passwords, input validation.
- Requirements section 5 (roles) and the assumption that the declarer becomes default IC.

## 3. Scope
**In scope:** login/logout, session issuance and expiry, password hashing, global roles, per-incident IC designation resolution, the permission matrix and a `authorize` check, read-only enforcement for Viewers, auth failure logging.
**Out of scope:** SSO, multi-organization tenancy, MFA, password reset by email (see Open questions), user CRUD (M02), UI rendering of role-aware views (M15).

## 4. Data owned
**Credential** (one per User; User itself is owned by M02)
| Field | Type | Notes |
|---|---|---|
| user_id | id | FK to M02 User, unique |
| password_hash | string | Salted, slow adaptive hash; plaintext never stored or logged |
| failed_attempts | int | Reset on success |
| locked_until | UTC timestamp, nullable | Set after repeated failures |
| password_changed_at | UTC timestamp | |

**Session**
| Field | Type | Notes |
|---|---|---|
| id | opaque random token | Stored hashed server-side |
| user_id | id | |
| created_at, expires_at, last_seen_at | UTC timestamp | |
| revoked_at | UTC timestamp, nullable | |

**Roles (global, stored on User by M02):** `admin`, `responder`, `viewer`.
**IC** is not a global role. It is a per-incident designation held by exactly one participant, stored by M05 (`incident.commander_id`) and resolved by M01 through the `incident_commander_id` context value passed to `authorize`.

## 5. Interfaces
**Provides:**
| Operation | Input | Output | Caller |
|---|---|---|---|
| login | email, password | session token + user summary (id, name, role), or generic failure | Anonymous |
| logout | session token | ok (session revoked) | Authenticated |
| get_current_user | session token | user summary, or unauthenticated error | Any module/gateway |
| change_password | current_password, new_password | ok | Self |
| set_password (admin reset) | user_id, new_password | ok, all sessions of that user revoked | Admin |
| authorize | actor (user_id), permission key, context (optional: incident_id, incident_commander_id, resource owner_id, is_participant) | allow or deny with reason code (`UNAUTHENTICATED`, `FORBIDDEN_ROLE`, `NOT_PARTICIPANT`, `READ_ONLY_ROLE`) | All modules (server side, on every operation) |
| list_permissions_for | user_id, context | set of permission keys granted | M15 (to hide controls) |
| validate_session_for_socket | session token | user summary or reject | M10 (connection handshake) |

**Events emitted:** `auth.login_failed`, `auth.account_locked` (security/audit only; not incident-scoped, so not on any incident timeline).
**Consumes:** M02 (user record: role, active flag, password set/reset requests), M05 (current IC and participant list per incident, supplied as context).

## 6. Business rules and permissions
Rules:
1. Every non-login operation requires a valid, unexpired, unrevoked session; otherwise `UNAUTHENTICATED`.
2. Deactivated users (M02 `is_active=false`) cannot log in and their sessions are revoked.
3. Login failures return one generic message (no user-enumeration). 5 consecutive failures lock the account for 15 minutes (assumed values, configurable).
4. Passwords: minimum 8 characters, stored only as hash. Session lifetime 12 hours idle-sliding (configurable).
5. Authorization is enforced server-side in the owning module; UI hiding is cosmetic.
6. Admin implicitly holds every permission an IC holds, on every incident.
7. Viewer is denied every write permission except self-service (change own password, manage own notification preferences, mark own notifications read).
8. "IC" column below means the user designated as commander of that specific incident. A Responder who is not IC of the incident is treated as Responder.
9. Responder-level incident write permissions (chat, actions, notes) require the actor to be a participant of that incident, except declare and join-self. IC and Admin are implicitly participants.
10. The IC must hold the `responder` or `admin` role; a Viewer can never be made IC (enforced by M05 via `authorize`).

**Permission matrix** (Y = allowed, N = denied, P = allowed if participant, S = self only). Other modules reference these keys.
| Permission key | Admin | IC | Responder | Viewer | Owning module |
|---|---|---|---|---|---|
| user.manage (create/edit/deactivate, set role) | Y | N | N | N | M02 |
| user.preferences.edit_own | Y | Y | Y | S | M02 |
| service.manage (create/edit/archive) | Y | N | N | N | M04 |
| service.view | Y | Y | Y | Y | M04 |
| service.status.set (outside an incident) | Y | N | N | N | M04 |
| incident.declare | Y | Y | Y | N | M05 |
| incident.view | Y | Y | Y | Y | M05/M13/M14 |
| incident.state.change | Y | Y | N | N | M05 |
| incident.severity.change | Y | Y | N | N | M05 |
| incident.commander.handover | Y | Y | N | N | M05 |
| incident.resolve | Y | Y | N | N | M05 |
| participant.add (add other user) | Y | Y | P | N | M05 |
| participant.join_self | Y | Y | Y | N | M05 |
| status_update.post | Y | Y | P | N | M06 |
| status_update.view | Y | Y | Y | Y | M06 |
| chat.read | Y | Y | P | N | M09 |
| chat.post | Y | Y | P | N | M09 |
| chat.pin | Y | Y | P | N | M09 |
| action.create / action.assign | Y | Y | N | N | M07 |
| action.update_status | Y | Y | P (own actions, or any action in the incident they participate in; see M07) | N | M07 |
| action.view | Y | Y | Y | Y | M07 |
| timeline.view | Y | Y | Y | Y | M03 |
| timeline.add_note | Y | Y | P | N | M03 |
| postmortem.view_draft | Y | Y | Y | N | M08 |
| postmortem.edit | Y | Y | Y | N | M08 |
| postmortem.publish | Y | Y | N | N | M08 |
| postmortem.view_published | Y | Y | Y | Y | M08 |
| postmortem.export | Y | Y | Y | Y (published only) | M08 |
| notification.view_own | Y | Y | Y | Y | M11 |
| email.outbox.view | Y | N | N | N | M12 |

Note: Viewers have no `chat.read` (FR-36/37 grant them the status view, updates and published postmortems, not the responder chat). This is an assumption (Open questions).

## 7. Events written to timeline / notifications triggered
None on incident timelines. Security events (`auth.login_failed`, `auth.account_locked`) go to an application audit log (same M03 envelope with `incident_id = null`); no notifications in MVP.

## 8. UI touchpoints
Login page; logout control; change-password form; 403 and session-expired screens; role-aware control visibility driven by `list_permissions_for` (consumed by M15).

## 9. Non-functional notes
- NFR-5: hashes use a slow salted algorithm; tokens are random and unguessable; transport expected over HTTPS outside the demo.
- Permission check must add negligible latency (in-memory role lookup; per-request).
- Never log passwords, tokens or hashes.
- Sessions must be accepted by both request/response API and real-time connections (M10).

## 10. Acceptance criteria
1. Given a registered active user, when they submit correct credentials, then a session is issued and `get_current_user` returns their role.
2. Given a wrong password or unknown email, when login is attempted, then the response is identical in both cases and `auth.login_failed` is recorded.
3. Given 5 consecutive failed logins, when a 6th attempt uses the correct password within 15 minutes, then login is denied as locked.
4. Given a Viewer, when they call any operation whose matrix cell is N for Viewer (e.g. `chat.post`, `action.create`, `incident.state.change`), then `authorize` denies with `READ_ONLY_ROLE` and no data changes.
5. Given a Responder who is not IC, when they attempt `incident.resolve`, then it is denied `FORBIDDEN_ROLE`.
6. Given an Admin, when they perform any IC-only operation on any incident, then it is allowed.
7. Given a Responder who is not a participant of incident X, when they call `chat.post` on X, then it is denied `NOT_PARTICIPANT`.
8. Given a user deactivated in M02, when they present a previously valid session, then it is rejected.
9. Given an expired or revoked token, when any operation is called, then `UNAUTHENTICATED` is returned.
10. Given the stored credential record, when inspected, then no plaintext password exists.

## 11. Open questions
1. FR-5 says "any user can declare" but FR-36 says Viewers are read-only. Assumed Viewers cannot declare.
2. Assumed Viewers cannot read the responder chat (FR-12 says chat visible to participants; FR-36 says no chat for stakeholders).
3. Lockout thresholds, password length and session lifetime are assumed values.
4. Password reset is admin-only in MVP (no email reset flow). Confirm.
5. Should a Responder see unpublished postmortem drafts of incidents they did not participate in? Assumed yes (any responder can edit drafts, FR-30).

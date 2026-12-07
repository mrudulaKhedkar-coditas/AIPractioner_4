# M02: User Management

Status: Draft v1
Layer: Foundation

## 1. Purpose
Owns the User record, Admin-driven user lifecycle and role assignment, and each user's email notification preferences. It is the directory other modules use to resolve people (participants, owners, @mentions, recipients).

## 2. Requirements covered
- FR-20: Users can set which events trigger email (minimum on/off per event type).
- Requirements section 5: roles Admin, IC, Responder, Viewer; Admin manages users.
- NFR-5: input validation, hashed passwords (hash handled by M01).
- NFR-7: per-user time zone preference supports local-time display.

## 3. Scope
**In scope:** user create/edit/deactivate/reactivate (Admin), global role assignment, profile (name, time zone), user directory/search for pickers, email preference storage and retrieval, last-admin protection.
**Out of scope:** authentication and password hashing (M01), per-incident IC designation (M05), notification routing and delivery (M11, M12), self-registration, SSO, teams/groups, hard deletion.

## 4. Data owned
**User**
| Field | Type | Rules |
|---|---|---|
| id | id | Immutable |
| name | string 1..100 | Required |
| email | string | Required, valid format, unique case-insensitive, stored lowercased |
| role | enum `admin`, `responder`, `viewer` | Required. "IC" is not a stored role (see M01) |
| is_active | boolean | Default true. Soft deactivation only |
| time_zone | IANA zone string | Default `UTC`. Display only; storage stays UTC (NFR-7) |
| created_at, updated_at | UTC timestamp | |
| deactivated_at | UTC timestamp, nullable | |

**NotificationPreference** (one row per user per event type)
| Field | Type | Rules |
|---|---|---|
| user_id | id | |
| event_type | enum (below) | |
| email_enabled | boolean | |
| updated_at | UTC timestamp | |

Preference event types (aligned with FR-19 and domain event names): `incident.declared`, `incident.state_changed`, `incident.severity_changed`, `action.assigned`, `message.mentioned`, `incident.resolved`, `status_update.posted`.
Defaults (assumption): all `true`, except `status_update.posted` is `true` for Viewers and `false` for Responders/IC to limit noise (they see updates in chat/room). In-app notifications are always on and not configurable in MVP.

## 5. Interfaces
**Provides:**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| create_user | name, email, role, initial_password, time_zone? | User | Admin (`user.manage`) |
| update_user | user_id, name?, email?, role?, time_zone? | User | Admin; self may change own name and time_zone only |
| deactivate_user / reactivate_user | user_id | User | Admin |
| get_user | user_id | User (no credential data) | Any authenticated |
| list_users | filters: role?, is_active?, text query? ; paging | Users | Any authenticated (directory is needed for pickers and @mention) |
| get_preferences | user_id | list of NotificationPreference (defaults filled in) | Self, Admin |
| set_preferences | user_id, map of event_type to email_enabled | updated preferences | Self (Admin may edit for any user) |
| resolve_recipients_prefs | list of user_ids, event_type | subset with `email_enabled=true` | M11 (internal) |

**Events emitted:** `user.created`, `user.updated`, `user.role_changed`, `user.deactivated`, `user.reactivated`, `user.preferences_updated` (new names; application audit log only, `incident_id = null`, via M03).
**Consumes:** M01 (`authorize`, password set on create, session revocation on deactivation or role change), M03 (writes audit events), M17 (seed uses `create_user`).

## 6. Business rules and permissions
1. Only Admin may create users, change roles, or (de)activate (`user.manage`, see M01 matrix).
2. Email must be unique; duplicate returns a validation error without revealing other fields.
3. Role changes take effect on the user's next request (M01 re-reads role per request). Active sessions need not be revoked on role change, but are revoked on deactivation.
4. The system must always have at least one active Admin: deactivating or demoting the last active Admin is rejected.
5. Deactivated users are retained (history integrity: authorship of messages, actions, timeline events stays intact), cannot log in, are excluded from pickers and as new recipients/assignees, but still resolve by id for display (name shown with "deactivated" marker).
6. Demoting a user to Viewer while they are IC of an open incident is rejected; Admin must hand over first via M05. Assumption (see Open questions).
7. Users cannot change their own role or active flag.
8. Preferences apply to email only. Missing rows resolve to defaults. Unknown event types are rejected.
9. Validation: name trimmed and non-empty; time zone must be a valid IANA id; initial password must satisfy M01 rules.

## 7. Events written to timeline / notifications triggered
No incident timeline events. User lifecycle events listed in section 5 go to the application audit log in M03 with actor and UTC timestamp (NFR-3). No notifications triggered. M11 reads preferences via `resolve_recipients_prefs`.

## 8. UI touchpoints
Admin user list with search and role/active filters; create/edit user form; deactivate/reactivate action with last-admin warning; "My settings" page with name, time zone and per-event email toggles; user picker component (participants, action owner, @mention) fed by `list_users`.

## 9. Non-functional notes
- Directory queries must return in well under 1 s for MVP-size orgs (tens of users); paging is still required.
- Responses never include password hash or credential state.
- Email addresses are personal data: only expose via `get_user`/`list_users` to authenticated users (single-org MVP).

## 10. Acceptance criteria
1. Given an Admin, when they create a user with valid fields, then the user exists, is active, can log in (M01), and a `user.created` audit event is recorded with the Admin as actor.
2. Given an existing email in different letter case, when an Admin creates another user with it, then creation is rejected with a validation error.
3. Given a Responder, when they call create_user or change another user's role, then it is denied.
4. Given exactly one active Admin, when that Admin is deactivated or demoted, then the operation is rejected.
5. Given an active user with open sessions, when an Admin deactivates them, then their sessions are revoked, they vanish from `list_users` default results, and their past messages still show their name.
6. Given a new user with no saved preferences, when `get_preferences` is called, then all supported event types are returned with default values.
7. Given a user, when they set `action.assigned` email off, then `resolve_recipients_prefs` for that event excludes them.
8. Given a user, when they attempt to edit another user's preferences, then it is denied (unless Admin).
9. Given an invalid time zone string, when a user saves settings, then validation fails and nothing changes.

## 11. Open questions
1. Default preference values per role (section 4) are an assumption; final defaults deferred to design (requirements section 11).
2. Is blocking demotion of an active IC the right behavior, or should it auto-trigger handover? Assumed block.
3. Should Admin set the initial password with a forced change at first login? Assumed yes for real use, optional for demo.
4. New event names `user.*` are introduced here for the audit log; confirm they are acceptable alongside incident domain events.

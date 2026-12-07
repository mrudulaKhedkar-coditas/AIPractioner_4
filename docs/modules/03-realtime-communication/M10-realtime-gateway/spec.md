# M10: Real-time Gateway

Status: Draft v1
Layer: 3 - Real-time and communication

## 1. Purpose
The single shared push transport used by chat (M09), in-app notifications (M11) and live dashboard updates (M13). It authenticates connections, manages channel subscriptions, fans out messages and supports reconnect catch-up. It holds no business logic.

## 2. Requirements covered
- FR-18: in-app notifications delivered in real time without page refresh.
- NFR-1: chat and notifications appear within about 2 seconds.
- Supports FR-12 (chat), FR-3 (live dashboard), FR-15 (presence signals).
- NFR-5: authenticated, authorized subscriptions.

## 3. Scope
**In scope:** connection authentication, channel catalog and subscription authorization, publish API for server modules, fan-out, heartbeat, reconnect with resume, short-term replay buffer, presence signals, delivery metrics.
**Out of scope:** persistence of business data (owned by M09/M11/M03), message content rules, email, SMS/mobile push, multi-region scaling, end-to-end encryption.

## 4. Data owned
All state is transient except the replay buffer, which is bounded.

**Connection**: `conn_id`, `user_id`, `role`, `connected_at`, `last_heartbeat`, `subscriptions` (set of channel names).

**Envelope** (every pushed message): `channel` (string), `event` (string, e.g. `chat.message`), `id` (string, monotonic per channel), `ts` (UTC), `payload` (object).

**ReplayBuffer** per channel: last N=200 envelopes or 5 minutes, whichever is smaller (assumption).

## 5. Interfaces
**Channel catalog:**

| Channel | Who may subscribe | Carries |
|---|---|---|
| `user:{user_id}` | only that user (auto-subscribed on connect) | `notification.created`, `notification.read_state` (from M11) |
| `incident:{incident_id}` | users with read access to that incident (all roles, per M01/M05) | `chat.*`, `presence.*` (M09); `incident.*`, `status_update.posted`, `action.*`, `timeline.entry_added` (live detail refresh) |
| `dashboard` | any authenticated user | `service.status_changed`, `incident.declared`, `incident.state_changed`, `incident.severity_changed`, `incident.resolved` (summary payloads for M13) |

Publishing on `incident:{id}` of chat events is limited to M09; all server publishing is internal (clients cannot publish; chat posts go through M09 PostMessage).

**Client-facing protocol (transport-agnostic, e.g. WebSocket or SSE):**
- Connect: client presents a session credential (token) issued by M01. Invalid or expired: connection refused (unauthenticated). Server replies `connected {conn_id, server_time}`.
- `subscribe {channel, resume_from?}`: server authorizes via M01/M05 and replies `subscribed {channel, last_id}` or `error {code: forbidden|not_found}`.
- `unsubscribe {channel}`.
- `ping`/`pong` heartbeat every 25 s; connection dropped after 60 s without heartbeat.
- Server pushes envelopes. Client acknowledges nothing per message; it tracks the highest `id` per channel.

**Server-side API (used by M09, M11, M05, M04, M07, M06):**
- `Publish(channel, event, payload)`: returns envelope id; fire-and-forget with at-least-once attempt to currently connected subscribers.
- `GetPresence(channel)`: connected distinct users on `incident:{id}`.
- `DisconnectUser(user_id, reason)`: used by M01 when a session is revoked, user deactivated or role changed.

**Consumes:** M01 (token validation, permission check at subscribe, revocation), M05 (incident exists / access), domain events relayed by owning modules or by M11 (M10 itself does not interpret domain events beyond mapping to `dashboard` summaries).

**Emits (to modules):** `connection.opened` / `connection.closed` hooks consumed by M09 for presence (internal callbacks, not timeline events).

## 6. Business rules and permissions
- Authentication occurs on connect; no anonymous connections. Token expiry closes the connection with code `auth_expired`; client re-authenticates and resumes.
- Authorization is re-evaluated on each subscribe and when M01 signals a role change (existing subscriptions re-checked; invalid ones dropped).
- A client may not subscribe to another user's `user:*` channel.
- Maximum 20 concurrent subscriptions and 5 connections per user (assumption).
- Server never pushes data a user could not read via the equivalent API.
- Ordering is guaranteed per channel via `id`; no ordering across channels.
- Payloads are size-limited (16 KB); larger data is pushed as a reference and fetched through the owning module's API.

## 7. Events written to timeline / notifications triggered
None. M10 writes nothing to the timeline (M03) and triggers no notifications; it only transports events originated by M04/M05/M06/M07/M09/M11. Delivery and latency metrics are logged operationally.

## 8. UI touchpoints
M15 owns one connection per browser tab (single client module): auto-subscribes `user:{me}` and `dashboard`, adds `incident:{id}` on opening an incident room. Shows a "reconnecting..." banner when disconnected and a "live updates paused" state on failure; unread-badge and toasts driven by `user:` events; dashboard tiles updated from `dashboard` events (M13).

## 9. Non-functional notes
- Latency: publish-to-client p95 under 1 s and worst-case under 2 s on a single node (NFR-1).
- Reconnect: client backs off exponentially (1 s, 2 s, 4 s ... capped at 15 s, with jitter) and resumes with `resume_from=<last_id>`.
- Catch-up: if `resume_from` is within the replay buffer, missed envelopes are replayed in order; otherwise server replies `resync_required {channel}` and the client refetches via REST (M09 ListMessages, M11 ListNotifications, M13 dashboard snapshot). Persisted data in owner modules is the source of truth, so loss never means data loss.
- Delivery semantics: at-least-once to connected clients, with duplicates dropped by client using `id`.
- Single-node in MVP; fan-out abstraction keeps a pub/sub backplane addable later (NFR-8).
- Should not depend on the monitored systems (NFR-4, best effort).

## 10. Acceptance criteria
1. Given no or an invalid token, When a client connects, Then the connection is refused.
2. Given a valid user, When they subscribe to `user:{other_id}`, Then they receive `forbidden`.
3. Given two subscribers on `incident:42`, When M09 publishes `chat.message`, Then both receive it in the same order within 2 s.
4. Given a user disconnected for 20 s while 5 events were published, When they reconnect with `resume_from`, Then exactly the 5 events are replayed in order with no duplicates processed.
5. Given a disconnection longer than the replay buffer, When the user resumes, Then `resync_required` is returned.
6. Given a user's role changes from Responder to Viewer, When M01 signals it, Then existing subscriptions are re-evaluated and chat permissions are enforced by M09 (read-only) while subscriptions remain valid.
7. Given a deactivated user, When M01 calls DisconnectUser, Then all their connections close within 5 s.
8. Given a missed heartbeat for 60 s, Then the connection is dropped and `connection.closed` fires for presence.
9. Given a service status change, When M04 emits it, Then dashboard subscribers receive `service.status_changed` within 2 s.

## 11. Open questions
- WebSocket vs SSE choice deferred to stack decision (design phase).
- Replay buffer size/time and connection limits are assumptions.
- Whether Viewers get raw `incident:{id}` chat events or a filtered channel (ties to M09 open question on Viewer chat read access). Proposed alternative channel `incident:{id}:public` for status updates only.
- Whether M10 maps domain events to `dashboard` summaries itself or M13 does.

# M09: Incident Chat

Status: Draft v1
Layer: 3 - Real-time and communication

## 1. Purpose
Owns the per-incident chat room: persisted messages, presence, pinning/key-event marking and @mentions. It is the responder coordination channel; stakeholders never post here. Live delivery uses the M10 transport.

## 2. Requirements covered
- FR-12: each incident has a real-time chat room visible to its participants.
- FR-13: messages show author and timestamp and persist for later review.
- FR-14: a message can be pinned/marked as key event and is then added to the timeline.
- FR-15: users can see who is currently in the room.
- FR-16: @mention of a participant triggers a notification.
- FR-36: Viewer/Stakeholder cannot post in chat.
- NFR-1 (messages visible within ~2s), NFR-3, NFR-5 (validation), NFR-6, NFR-7.

## 3. Scope
**In scope:** room lifecycle (created with the incident), message post/list, pin/unpin, mention parsing, presence tracking, chat-log read access after resolution.
**Out of scope:** file uploads, reactions, threads, message edit/delete (text-only MVP, see Open questions), Slack/Teams mirroring, stakeholder-facing updates (M06), transport mechanics (M10), notification delivery (M11).

## 4. Data owned
**ChatRoom**: `id` (uuid), `incident_id` (uuid, unique), `created_at` (UTC), `status` (`open` | `archived`).

**Message**: `id` (uuid), `room_id`, `incident_id`, `seq` (int, monotonic per room, starts at 1), `author_id` (user id; null for system), `kind` (`user` | `system`), `body` (text, 1..4000 chars), `mentions` (list of user ids), `pinned` (bool), `pinned_by` (nullable), `pinned_at` (nullable UTC), `created_at` (UTC).

**Presence** (ephemeral, not persisted): `(room_id, user_id, connection_count, last_seen)`.

## 5. Interfaces
**Provides (operations):**

| Operation | Input | Output | Who may call |
|---|---|---|---|
| PostMessage | incident_id, body | Message | Admin, IC, Responder who is a participant (or any Admin/IC) |
| ListMessages | incident_id, after_seq? / before_seq?, limit (default 50, max 200) | ordered Message list, `has_more` | Any authenticated role with incident read access (incl. Viewer) |
| PinMessage | message_id, note? | Message | IC, Admin, Responder participant |
| UnpinMessage | message_id | Message | IC, Admin, or the original pinner |
| GetPresence | incident_id | list of `{user_id, name, role}` | Any authenticated role with read access |
| ListPinned | incident_id | Message list | Any authenticated role with read access |

**Real-time contract (published via M10 on channel `incident:{id}`):**
- `chat.message` payload: full Message.
- `chat.pinned` / `chat.unpinned` payload: `{message_id, pinned_by, pinned_at}`.
- `presence.joined` / `presence.left` payload: `{user_id, name}`; `presence.snapshot` sent on subscribe with the current list.

**Domain events emitted:**
- `message.pinned`: `{incident_id, message_id, pinned_by, excerpt (first 200 chars), author_id}`; M03 records it (FR-14).
- `message.mentioned`: one per mentioned user `{incident_id, message_id, mentioned_user_id, author_id, excerpt}`; M11 notifies (FR-16).

**Consumes:**
- `incident.declared` (M05): create ChatRoom and a system message "Incident declared".
- `incident.state_changed`, `incident.severity_changed`, `incident.commander_changed`, `participant.added` (M05): append `system` messages (not mention-capable).
- `incident.resolved`: set room to `archived` (read-only for new messages from Responders; IC/Admin may still post for wrap-up).
- M10 presence hooks (connect/disconnect on `incident:{id}`).
- M01 for authentication and permission checks; M05 for participant list.

## 6. Business rules and permissions
- Only Admin, IC and Responder may post. Viewer/Stakeholder calls to PostMessage, PinMessage, UnpinMessage are rejected as forbidden (FR-36), regardless of client.
- A Responder must be an incident participant to post; Admin and IC are implicitly allowed. Posting by a non-participant Responder is rejected with a hint to join (FR-10 via M05).
- Body is trimmed; empty or whitespace-only rejected; max 4000 chars; stored and rendered as plain text (escape on output, NFR-5).
- `seq` is assigned server-side at persist time; ordering is by `seq`, display time by `created_at`.
- Mention syntax: `@<handle>` where handle is resolved server-side against incident participants (case-insensitive on user handle/email local part). Unresolved or non-participant handles are left as plain text and generate no event. A user mentioning themselves generates no event. Max 20 mentions per message generate events (excess ignored).
- Pinning is idempotent: pinning an already pinned message returns it unchanged and emits no second `message.pinned`. Unpinning does not delete the timeline entry (FR-28); it only clears the flag and emits `chat.unpinned` on the channel.
- System messages cannot be pinned by default (open question).
- Messages are immutable once persisted in MVP.
- Posting is rate-limited per user (assumption: 20 messages per 10 s) to protect the transport.

## 7. Events written to timeline / notifications triggered
| Trigger | Domain event | Timeline (M03) | Notification (M11) |
|---|---|---|---|
| Message pinned | `message.pinned` | Yes: type `message.pinned`, actor = pinner, payload includes message_id, excerpt, author | Optional (default: none; see M11 table) |
| @mention | `message.mentioned` | No | Yes: mentioned user (FR-16, FR-19) |
| Ordinary message | none | No (avoid timeline noise) | No |

## 8. UI touchpoints
Incident room page (M15): message list with author, local-time stamp, pin icon; composer disabled with explanatory text for Viewers and for non-participant Responders; participants/presence sidebar; pinned-messages panel; @mention autocomplete from participants; "load earlier" pagination; chat log read-only on past incidents (FR-35, M14).

## 9. Non-functional notes
- Persist first, then publish to M10; a message is never broadcast unless stored (NFR-6). Target persist-to-delivery under 2 s (NFR-1).
- Catch-up after reconnect uses `ListMessages(after_seq=last_seen_seq)`; clients detect gaps via `seq`.
- Presence is derived from M10 connections; a user with several tabs counts once; removed after 30 s grace on last disconnect.
- All timestamps stored in UTC, displayed in local time zone (NFR-7).

## 10. Acceptance criteria
1. Given an incident is declared, When M09 receives `incident.declared`, Then exactly one room exists for it with a system message.
2. Given a Responder participant, When they post "checking db", Then the message is persisted with author, UTC time and next `seq`, and subscribers on `incident:{id}` receive `chat.message` within 2 s.
3. Given a Viewer, When they attempt PostMessage, Then it is rejected as forbidden and nothing is persisted or broadcast.
4. Given a message, When an IC pins it, Then `pinned=true`, `message.pinned` is emitted and a timeline entry of type `message.pinned` appears with actor = IC.
5. Given a pinned message, When it is pinned again, Then no additional event is emitted.
6. Given participant "asha", When a message contains "@asha", Then one `message.mentioned` is emitted for asha and none if asha is not a participant.
7. Given a user disconnects and reconnects after 3 missed messages, When they call ListMessages with their last `seq`, Then they receive exactly the 3 missed messages in order.
8. Given a Viewer opens an incident, When they list messages, Then they can read history but see no composer.
9. Given a body of 4001 characters, When posted, Then it is rejected with a validation error.
10. Given two tabs open for the same user, When one closes, Then presence still lists the user.

## 11. Open questions
- Should message edit/delete be allowed? Assumed no for auditability.
- Should Viewers see the responder chat at all (read-only), or only the M06 status view? FR-36/37 imply chat posting is blocked; read access to chat is assumed allowed here but FR-21 suggests a "no chat noise" view. Needs confirmation.
- Can system messages be pinned?
- Rate limit values are assumptions.
- Should posting after resolution be permitted for all Responders (assumed: archived room allows IC/Admin only)?

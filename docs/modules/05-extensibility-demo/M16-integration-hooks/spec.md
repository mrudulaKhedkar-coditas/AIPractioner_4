# M16: Integration Hooks

Status: Draft v1
Layer: Extensibility and demo

## 1. Purpose
Defines the extension contracts: an `IncidentSource` interface for future incident creators (such as monitoring webhooks) and a channel registry through which `NotificationChannel` implementations are registered and enabled. Only the interfaces and the registry are built in the MVP.

## 2. Requirements covered
- FR-38: notification delivery and incident creation sit behind interfaces so Slack/Teams and monitoring webhooks can be added later without changing core logic; no such integrations are built in the MVP.
- FR-19, FR-39: M12 email is the one registered channel in MVP (the registry only wires it).
- NFR-5: any future source must be authenticated and validated.

## 3. Scope
**In scope:** `IncidentSource` contract (inputs, validation, authentication requirements, result), channel registry (register, lookup, enable by configuration), error handling rules, documentation of how to add an integration.
**Out of scope (explicitly not built in MVP):** any webhook endpoint, monitoring adapters (Datadog, Prometheus, PagerDuty), Slack/Teams channels, source-management UI, alert deduplication, escalation or on-call, SMS or push.

The in-app channel (M11/M10) and email (M12) are the only channel implementations. A built-in "manual declaration" path in M05 uses the same internal creation operation but is not required to be an `IncidentSource` implementation.

## 4. Data owned
- `ChannelRegistration` (in-memory, built at startup): `channelId` (unique, lowercase string e.g. `email`, `in_app`), `displayName`, `enabled` (boolean from config), `implementation` reference.
- Configuration: `channels.<channelId>.enabled` and channel-specific settings owned by that channel's module. Default: `in_app` and `email` enabled.
- No database entities in MVP.

## 5. Interfaces
**Provides:**

`IncidentSource` contract (what a future source supplies):

| Field | Required | Rule |
|---|---|---|
| sourceId | yes | Registered source identifier, lowercase |
| externalId | no | Source-side alert id, max 200; used for idempotency (same sourceId + externalId must not create a second incident) |
| title | yes | 1 to 200 chars after trim |
| severity | yes | SEV1, SEV2, SEV3 |
| serviceIds | yes | At least 1; each must be an existing, non-archived service |
| description | no | Max 5000 chars |
| serviceStatus | no | Operational/Degraded/Outage; default Degraded |
| occurredAt | no | UTC timestamp, not in the future |

- Output: `{incidentId}` on success, or a validation/authorization error list. Creation is delegated to the same M05 declare operation as manual declaration, with actor = a system principal named after the source (marked non-human in the timeline).
- Authentication requirement: every source call must carry a credential identifying a registered source (for example a per-source secret or token), verified before any validation; sources never use a human session. Credentials come from configuration and are never logged.
- Source authorization: a source can only declare incidents; it cannot read or change anything else.

`ChannelRegistry` operations:
- `register(channelId, implementation)`: fails if channelId already registered or implementation does not satisfy `NotificationChannel` (defined by M11).
- `get(channelId)`: returns the implementation or a "not found" result.
- `listEnabled()`: returns enabled implementations, used by M11 for fan-out.
- `isEnabled(channelId)`: boolean from configuration.

**Consumes:** M11 (`NotificationChannel` interface definition), M05 (declare operation, for sources), M01 (system principal), configuration.

## 6. Business rules and permissions
- Registration happens at startup only; there is no runtime API and no end-user permission for it (Admin changes config, then restarts).
- A disabled channel is never called; M11 skips it silently, and in-app delivery is unaffected.
- An enabled channel id in configuration with no registered implementation: startup logs a clear error and continues without it (see Q1).
- One channel failing must not block others or the originating action (failure isolation; recorded by M11).
- Adding a new channel or source requires no change to M05, M03 or M11 logic, only registration and configuration.

## 7. Events written to timeline / notifications triggered
- None emitted by the registry itself.
- Incidents created through a future source emit the normal `incident.declared` event (and the timeline entry records the source as actor). No new event names.

## 8. UI touchpoints
None in MVP. M15 does not show source or channel configuration. The outbox viewer (M12) remains the only visible channel artifact.

## 9. Non-functional notes
- Interfaces are stable and documented so a new adapter is a self-contained addition.
- Registry lookup has negligible cost (in-memory).
- Secrets for future sources must come from configuration, not code or data.

## 10. Acceptance criteria
1. Given the MVP build, when the registry lists enabled channels, then it contains `in_app` and `email` and nothing else.
2. Given `channels.email.enabled=false`, when an incident is declared, then email is not invoked and in-app notifications still arrive.
3. Given a test channel implementing `NotificationChannel`, when registered and enabled by config, then M11 delivers events to it with no change in M05 or M11 code.
4. Given a duplicate `channelId`, when registered, then registration is rejected.
5. Given a hypothetical test source with a valid credential and valid payload, when it submits, then one incident is created through M05 and an `incident.declared` event follows.
6. Given the same sourceId and externalId submitted twice, then only one incident exists and the second call returns the first incidentId.
7. Given a missing or wrong credential, then the call is rejected before validation and nothing is created.
8. Given an unknown serviceId or empty title, then a validation error is returned and no incident is created.
9. Given the MVP build, then no HTTP or webhook endpoint for incident sources exists.

## 11. Open questions
- Q1: Should startup fail hard when config enables an unregistered channel? Assumed log and continue.
- Q2: Idempotency window for sourceId + externalId (forever vs time-limited) is unspecified; assumed forever.
- Q3: Credential scheme for future sources (shared secret vs signed payload) is left to the future design.

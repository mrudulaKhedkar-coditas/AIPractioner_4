# M13: Dashboard

Status: Draft v1
Layer: Discovery and presentation

## 1. Purpose
Provides the read model behind the landing page: every non-archived service with its current status, plus the active (non-Resolved) incidents. It owns no data and stays current through M10 pushes.

## 2. Requirements covered
- FR-3: dashboard shows all services with current status and any active incidents.
- FR-36, FR-37: Viewer/Stakeholder can see it read-only.
- NFR-1: live changes appear within about 2 seconds.
- NFR-7: timestamps are returned in UTC (M15 converts to local time).

## 3. Scope
**In scope:** dashboard summary query; per-service active incident links; live-update subscription contract; overall health summary (counts by status).
**Out of scope:** editing services (M04), declaring or changing incidents (M05), history and search (M14), MTTR or trend analytics (out of MVP), public status page.

## 4. Data owned
None persisted. Read model returned by `GetDashboard`:

| Field | Type | Source |
|---|---|---|
| services[] | list | M04 (non-archived only) |
| services[].id, name, owningTeam | string | M04 |
| services[].status | Operational / Degraded / Outage | M04 |
| services[].statusChangedAt | UTC timestamp | M04 status history |
| services[].activeIncidents[] | list of `{incidentId, title, severity, state}` | M05, via IncidentService links |
| activeIncidents[] | list | M05, state != Resolved |
| activeIncidents[].id, title, severity, state, commander (id, name), declaredAt, affectedServiceIds[] | mixed | M05 |
| summary | `{operational, degraded, outage, activeIncidentCount}` | derived |

## 5. Interfaces
**Provides:**
- `GetDashboard` (input: none; output: the read model above; callers: any authenticated role).
- Live channel `dashboard` on M10 that any authenticated user may subscribe to.

**Consumes:**
- M04: list services and statuses.
- M05: list active incidents and links to services.
- M10: publish/subscribe transport.
- M01: authentication.
- Events subscribed to (via M10 fan-out): `service.status_changed`, `incident.declared`, `incident.state_changed`, `incident.severity_changed`, `incident.commander_changed`, `incident.resolved`.

## 6. Business rules and permissions
- All roles (Admin, IC, Responder, Viewer) see identical data; the dashboard has no write operations.
- Archived services are excluded.
- Active incident = state in Investigating, Identified, Monitoring.
- Services are sorted worst status first (Outage, Degraded, Operational), then by name.
- Active incidents are sorted by severity (SEV1 first), then newest declared.
- A service with no active incident still appears, with an empty incident list.
- Each live event carries enough data to patch the view (changed entity id and new values). If the client misses events or reconnects, it calls `GetDashboard` again.

## 7. Events written to timeline / notifications triggered
None written or emitted. M13 only subscribes to events that other modules emit.

## 8. UI touchpoints
- M15 Dashboard screen (route `/`): service status grid or list, active incidents panel, summary counts, "Declare incident" entry point (hidden for Viewer), each incident card links to the incident room (or stakeholder status view for Viewer).
- Connection indicator when live updates are disconnected.

## 9. Non-functional notes
- Live change appears within about 2 seconds (NFR-1).
- Read model is a single query, with no per-service N+1 calls, expected to stay responsive for tens of services and dozens of active incidents.
- M13 must not fail if M10 is down; the screen still works with manual refresh.

## 10. Acceptance criteria
1. Given 5 services and 2 active incidents, when any authenticated user calls `GetDashboard`, then all 5 services are returned with status and the 2 incidents appear under their affected services.
2. Given an archived service, when the dashboard loads, then it is not listed.
3. Given an open dashboard, when a Responder declares an incident affecting service X (set to Outage), then within about 2 seconds X shows Outage and the new incident appears, without a page refresh.
4. Given an active incident, when it is resolved and services restored, then the incident disappears from the active list and the services show restored status live.
5. Given a Viewer, when the dashboard loads, then data is identical to a Responder's and no write actions are offered.
6. Given the live connection drops and returns, when reconnected, then the client reloads the read model and shows current state.
7. Given a SEV2 and a SEV1 incident, then SEV1 is listed first.
8. Given an unauthenticated caller, then `GetDashboard` is rejected.

## 11. Open questions
- Should Resolved incidents from the last 24 hours show on the dashboard? Assumed no; they are in M14 history.
- Should the dashboard live channel be limited to dashboard-relevant events only, or reuse general broadcast? Assumed a dedicated channel, to be confirmed with M10.

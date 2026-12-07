# M04: Service Catalog and Status

Status: Draft v1
Layer: Core domain

## 1. Purpose
Owns the catalog of services and the current status (Operational, Degraded, Outage) of each, plus the history of every status change. It answers "what is affected and how badly?" and is the only module allowed to write a service's status.

## 2. Requirements covered
- FR-1: Admins create, edit and archive services (name, description, owning team).
- FR-2: A service has a current status: Operational, Degraded or Outage.
- FR-3 (data side): the dashboard (M13) reads all services with status and active incidents; M04 supplies the service half.
- FR-4: Every status change is recorded with who, when and why.
- NFR-3, NFR-7: actor and UTC timestamp on every change.

## 3. Scope
**In scope:** service CRUD and archive; current status; status-change history; read queries for the dashboard and the incident declare form.
**Out of scope:** incident-to-service links (M05); dashboard layout (M13); monitoring-driven status (M16, future); public status page; service dependencies.

## 4. Data owned
**Service**
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| name | string, 1-100 | unique among non-archived services (case-insensitive) |
| description | string, 0-1000 | optional |
| owning_team | string, 1-100 | free text in MVP |
| status | enum Operational / Degraded / Outage | default Operational |
| status_changed_at | UTC timestamp | |
| archived | boolean | default false |
| created_at, updated_at | UTC timestamp | |

**ServiceStatusChange** (append-only history)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| service_id | uuid | |
| from_status, to_status | enum | must differ |
| reason | string, 1-500 | required |
| actor_id | user id | actor, or the acting user on behalf of M05 |
| incident_id | uuid, nullable | set when caused by an incident |
| changed_at | UTC timestamp | |

## 5. Interfaces
**Provides (operations):**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| createService | name, description?, owning_team | Service | Admin |
| updateService | id, name?, description?, owning_team? | Service | Admin |
| archiveService / unarchiveService | id | Service | Admin |
| listServices | include_archived? (default false), status? | Service[] | any authenticated user |
| getService | id | Service + recent history | any authenticated user |
| setServiceStatus | service_id, to_status, reason, incident_id? | Service, ServiceStatusChange | Admin directly; IC of the linked incident or Responder participant when incident_id is given (called by M05 or from the incident UI) |
| bulkSetServiceStatus | list of (service_id, to_status), reason, incident_id | results per service | internal, called by M05 on declare and resolve |
| getStatusHistory | service_id, date range?, paging | ServiceStatusChange[] | any authenticated user |

**Events emitted:** `service.status_changed` (service_id, from, to, reason, actor, incident_id?), `service.created`, `service.updated`, `service.archived` (new, defined here; written to audit only, not to an incident timeline).

**Consumes:** M01 (authorization, actor identity); M05 calls `bulkSetServiceStatus` on declare and resolve; M03 receives `service.status_changed` as a timeline entry for each incident linked via incident_id.

## 6. Business rules and permissions
- Only Admin manages the catalog (create, edit, archive). Viewers and Responders have read access only.
- Status changes outside an incident are Admin-only. Within an incident, the IC (or Admin) may change status of services linked to that incident; Responders may propose via chat but not set (assumption, see Open questions).
- `reason` is mandatory for every status change; M05 supplies system reasons (for example "Incident INC-12 declared").
- Setting a status equal to the current one is a no-op: no history row, no event.
- Archived services cannot be selected in a new incident and cannot have status set; they remain visible in history and past incidents. An archived service with an active incident cannot be archived (rejected).
- Archiving does not delete status history.
- Status history rows are immutable.

## 7. Events written to timeline / notifications triggered
| Event | Timeline entry (M03) | Notification (M11) |
|---|---|---|
| `service.status_changed` with incident_id | Yes, in that incident's timeline (FR-26), payload: service, from, to, reason | Covered by the incident-level events of M05; no separate email in MVP |
| `service.status_changed` without incident_id | No incident timeline; stored in service history and audit log | In-app live update to the dashboard via M10 only |
| `service.created/updated/archived` | Audit log only | None |

## 8. UI touchpoints
- Admin catalog page: list, create/edit form, archive toggle.
- Service detail: current status, history list.
- Service picker in the declare-incident form (non-archived only, shows current status).
- Status badges consumed by M13 and M15.

## 9. Non-functional notes
- Status change and its history row are written atomically (NFR-6).
- Status change visible on the dashboard within about 2 seconds (NFR-1).
- Seed (M17) creates the demo services.

## 10. Acceptance criteria
1. Given an Admin, when they create a service with name "Payments API", then it exists with status Operational and a `service.created` audit entry.
2. Given a Responder, when they call createService, then it is rejected as forbidden.
3. Given an existing non-archived service "Payments API", when an Admin creates another with name "payments api", then it is rejected as duplicate.
4. Given a service at Operational, when M05 sets it to Outage with reason "INC-12 declared" and incident_id, then status is Outage, one history row exists with actor, UTC time, reason and incident_id, and `service.status_changed` is emitted.
5. Given a service at Outage, when a change to Outage is requested, then nothing is written or emitted.
6. Given a status change request with an empty reason, then it is rejected with a validation error.
7. Given a service linked to an active incident, when an Admin archives it, then the request is rejected.
8. Given an archived service, when a user opens the declare form, then it is not offered; when a user opens a past incident that used it, then it still displays.
9. Given a Viewer, when they call setServiceStatus, then it is rejected as forbidden.

## 11. Open questions
1. May Responders set service status directly during an incident, or only the IC? Spec assumes IC and Admin only, consistent with Section 5 of requirements.md.
2. Is owning_team free text or a managed list? Assumed free text for MVP.
3. Should status restore warn if another active incident still affects the service? Defined in M05 resolve flow; M04 only applies what it is told.

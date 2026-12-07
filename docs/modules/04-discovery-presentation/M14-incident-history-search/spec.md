# M14: Incident History and Search

Status: Draft v1
Layer: Discovery and presentation

## 1. Purpose
Provides a read-only, paginated, newest-first list of all incidents with filtering by service, severity, state and date range plus title text search, and defines the links into each incident's detail.

## 2. Requirements covered
- FR-33: history lists all incidents, newest first.
- FR-34: filter by service, severity, state, date range; search by title text.
- FR-35: each entry links to timeline, chat log, actions and postmortem.
- FR-36, FR-37: read-only for Viewer; Viewer sees only published postmortems.
- NFR-6: past data remains queryable.
- NFR-7: dates in UTC at the API; M15 localises.

## 3. Scope
**In scope:** `SearchIncidents` query contract, filter semantics, sorting, pagination, result shape, detail link targets.
**Out of scope:** full-text search over chat, timeline or postmortem bodies (title only in MVP), saved searches, export, analytics (MTTR), sorting options other than newest first.

## 4. Data owned
None persisted. Reads from M05 (incidents, IncidentService links), M04 (service names), M08 (postmortem status), M03/M07/M09 via detail links only.

Query input:

| Param | Type | Rule |
|---|---|---|
| serviceIds | list of service ids | Optional. Match incidents affecting any of them (OR). Archived services are still filterable. |
| severities | list of SEV1/SEV2/SEV3 | Optional, OR within the list |
| states | list of Investigating/Identified/Monitoring/Resolved | Optional, OR within the list |
| declaredFrom, declaredTo | UTC date-time | Optional, inclusive; compared to `declaredAt`; from <= to or error |
| titleQuery | string, max 200 | Optional; case-insensitive substring match on title; trimmed; blank means no filter |
| page, pageSize | integers | Defaults 1 and 25; pageSize 1..100 |

Different filters combine with AND.

Result item: `id, title, severity, state, commanderName, declaredAt, resolvedAt (nullable), affectedServices[{id,name}], hasPostmortem, postmortemStatus (None/Draft/Published), links{}`. Envelope: `items[], page, pageSize, totalCount, totalPages`.

## 5. Interfaces
**Provides:**
- `SearchIncidents` (input above; output: envelope; callers: all authenticated roles).
- `links` per result, as route references resolved by M15: `detail`, `timeline`, `chat`, `actions`, `postmortem` (present only if one exists and the caller may see it).

**Consumes:**
- M05 incident list; M04 service names; M08 postmortem existence/status; M01 permission checks.
- No domain events emitted or subscribed to; queries read current state.

## 6. Business rules and permissions
- Sort is fixed: `declaredAt` descending, tie-break by id descending, giving stable pages.
- An empty result returns an empty `items` with `totalCount` 0, not an error.
- Out-of-range page returns empty items with the correct totals.
- Invalid enum value, bad date, from > to, or oversize title: validation error naming the field.
- Viewer: can search all incidents; `postmortem` link and `postmortemStatus` of Draft are hidden (shown as None) because only published postmortems are visible (FR-37). The `chat` link is omitted for Viewer (FR-36 read-only status view only); the `detail` link targets the stakeholder status view.
- Admin, IC, Responder see all links.
- Search text is treated as a literal, never as a pattern or query syntax (injection safety, NFR-5).

## 7. Events written to timeline / notifications triggered
None.

## 8. UI touchpoints
- M15 History screen (`/incidents`): filter bar (service multi-select, severity, state, date range, title box), results table, pagination, clear-filters action, active filters shown as chips. Filter state kept in the URL for sharing.
- Each row opens the incident detail; secondary quick links to timeline, actions, postmortem.

## 9. Non-functional notes
- Must remain responsive with thousands of incidents; indexes on declaredAt, severity, state and service link are expected (design phase).
- Results reflect committed data at query time; no live push required.
- Pagination is count-based (page/pageSize) for MVP.

## 10. Acceptance criteria
1. Given 30 incidents, when searching with no filters, then 25 are returned newest first, totalCount 30, totalPages 2.
2. Given incidents across services, when filtering serviceIds=[A], then only incidents affecting A (including those also affecting others) are returned.
3. Given filters severity=SEV1 and state=Resolved, then only incidents matching both are returned.
4. Given declaredFrom and declaredTo, then incidents declared exactly at either bound are included.
5. Given titleQuery "database", then "Primary Database failover" matches and "Login errors" does not.
6. Given titleQuery "%", then it matches only titles containing a literal "%".
7. Given declaredFrom later than declaredTo, then a validation error is returned and no results.
8. Given a Viewer and an incident with a Draft postmortem, then the result shows postmortemStatus None and no postmortem link.
9. Given a Responder and a resolved incident with a published postmortem, then all five links are present.
10. Given a filter matching nothing, then an empty list with totalCount 0 is returned.

## 11. Open questions
- Assumed "date range" filters on declaration time; should it include "active during range"? Confirm.
- Should Viewer see incidents with no stakeholder-visible updates? Assumed yes, since FR-37 grants incident status visibility.

# M08: Postmortem

Status: Draft v1
Layer: Core domain

## 1. Purpose
Owns the postmortem document for each resolved incident: it is created as a draft pre-filled from incident and timeline data, edited by the team, published by the IC or an Admin, and exportable. It turns the timeline into cheap documentation.

## 2. Requirements covered
- FR-29: after resolution a postmortem is created, pre-filled with summary, impact, duration, affected services and timeline.
- FR-30: editable sections: root cause, what went well, what went wrong, lessons learned, follow-up actions.
- FR-31: status Draft or Published; only IC or Admin publishes; published ones visible to all including stakeholders.
- FR-32: export as Markdown or print-friendly view.
- FR-25 (link side): follow-up actions tracked in M07 are shown in the postmortem.
- FR-37: stakeholders see published postmortems.

## 3. Scope
**In scope:** Postmortem entity, auto-creation on resolve, pre-fill, section editing, publish, unpublish (see Open questions), export, visibility rules.
**Out of scope:** incident resolution (M05); action storage (M07); timeline storage (M03); comments or review workflows; templates beyond the fixed sections; PDF generation (print-friendly view only).

## 4. Data owned
**Postmortem** (one per incident, 1:1)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| incident_id | uuid | unique |
| status | enum Draft / Published | default Draft |
| summary | text | pre-filled, editable |
| impact | text | pre-filled, editable |
| duration_seconds | integer | pre-filled from declared_at to resolved_at; system field, read-only |
| affected_services | list of service id and name snapshot | pre-filled; read-only snapshot |
| timeline_snapshot | list of timeline entries | pre-filled snapshot at creation; see rules |
| root_cause | text | editable, empty initially |
| what_went_well | text | editable |
| what_went_wrong | text | editable |
| lessons_learned | text | editable |
| version | integer | increments per save, for concurrency |
| created_at | UTC timestamp | at resolution |
| last_edited_by, last_edited_at | user id, UTC | |
| published_by, published_at | user id, UTC, nullable | |

Follow-up actions are not copied: the section renders live from M07 `listActions(kind=FollowUp)`.

## 5. Interfaces
**Provides (operations):**
| Operation | Input | Output | Who may call |
|---|---|---|---|
| getPostmortem | incident_id | Postmortem (+ follow-ups, live timeline) | Draft: IC, Responder, Admin. Published: any authenticated user, including Viewer |
| updatePostmortem | incident_id, any of summary, impact, root_cause, what_went_well, what_went_wrong, lessons_learned, base_version | Postmortem | Responder (participants), IC, Admin; only while Draft |
| refreshPrefill | incident_id, sections[] | Postmortem | IC, Admin, Responder; only while Draft; overwrites only the chosen sections |
| publishPostmortem | incident_id | Postmortem | IC of the incident, Admin |
| exportPostmortem | incident_id, format (markdown or print) | document | same visibility as getPostmortem |
| listPostmortems | filters: status?, service? | summaries | Draft ones: IC, Responder, Admin; Published: all |

**Events emitted:** `postmortem.created`, `postmortem.published`, `postmortem.updated` (new, audit and timeline).
**Consumes:** `incident.resolved` from M05 (trigger creation); M05 `getIncident`; M03 `getTimeline(incident_id)`; M07 `listActions`; M04 service names; M01.

## 6. Business rules and permissions
**Creation (FR-29):** on `incident.resolved`, M08 creates exactly one Draft (idempotent; a duplicate event creates nothing). Pre-fill:
- summary: "<title> (<severity>) affected <service names> from <declared_at> to <resolved_at>." plus incident description if present.
- impact: list of affected services with the worst status each reached (from M04 history for this incident), and the duration in human form.
- duration: resolved_at minus declared_at.
- timeline: the full incident timeline as of creation, rendered chronologically in UTC with actor and type. The live timeline remains available and later notes appear in export.
- root cause, what went well, what went wrong, lessons learned: empty.
**Editing (FR-30):** only the five narrative sections plus summary and impact are editable; duration, services and timeline are system data. Edits use optimistic concurrency on `version`; a stale save is rejected with the current content. Last editor and time are stored.
**Publishing (FR-31):** only the IC of that incident or an Admin. Preconditions: incident is Resolved, status is Draft, and root_cause is non-empty (assumption; see Open questions). Publish sets status, published_by, published_at and freezes the narrative sections.
**Published rules:** content is read-only while Published. Follow-up actions (M07) stay editable because they live outside the document. Reverting to Draft is an Open question.
**Visibility:** Draft postmortems are hidden from Viewers (they receive 404-equivalent). Published ones are visible to all authenticated users.
**Export (FR-32):** Markdown contains title, status, summary, impact, duration, services, timeline, the narrative sections and follow-up actions with owner and status. Print format is a clean HTML view with no navigation. Drafts are exported with a visible "DRAFT" marker; Viewers can export only Published.

## 7. Events written to timeline / notifications triggered
| Event | Timeline type | Notification |
|---|---|---|
| `postmortem.created` | same | in-app to IC and participants ("draft ready") |
| `postmortem.updated` | audit only (avoid timeline noise) | none |
| `postmortem.published` | same | in-app and email to all users, subject to preferences, including Viewers |

## 8. UI touchpoints
- Postmortem editor on the incident page: section textareas, system fields displayed read-only, follow-up actions panel (add via M07), save and "refresh pre-fill" buttons, Publish button visible to IC and Admin only.
- Published read-only view with Export menu (Markdown, Print).
- Postmortem link from incident history entries (FR-35, via M14).

## 9. Non-functional notes
- Pre-fill must complete within a few seconds even for incidents with hundreds of timeline entries.
- Markdown export is deterministic for the same stored data.
- Text input validated and escaped (NFR-5); max 20000 characters per section.
- Seed (M17) includes one published postmortem.

## 10. Acceptance criteria
1. Given an incident is resolved, then exactly one Draft postmortem exists containing summary, impact, duration, affected services and timeline, and `postmortem.created` is emitted.
2. Given `incident.resolved` is delivered twice, then still one postmortem exists.
3. Given a Draft, when a Responder participant updates root_cause, then it is saved with last editor and timestamp and version increments.
4. Given two editors with the same base_version, when the second saves, then it is rejected as a conflict.
5. Given a Responder, when they call publishPostmortem, then it is rejected as forbidden.
6. Given the IC of the incident with a non-empty root_cause, when they publish, then status is Published, published_by and published_at are set, and `postmortem.published` is emitted.
7. Given a different incident's IC (not Admin), when they publish this one, then it is rejected.
8. Given a Published postmortem, when anyone tries updatePostmortem, then it is rejected.
9. Given a Draft, when a Viewer requests it, then it is not returned; once Published, then the Viewer can read and export it.
10. Given follow-up actions exist, when exporting Markdown, then they are listed with owner and status.
11. Given a Draft, when exporting Markdown, then the output begins with a DRAFT marker.

## 11. Open questions
1. Must root_cause be filled before publishing? Assumed yes; confirm.
2. May an Admin or IC unpublish or amend a Published postmortem? Assumed no in v1 (an addendum field could be added).
3. Should the timeline be a frozen snapshot or live? Spec stores a snapshot and shows live entries in export; confirm.
4. Is a postmortem required for every incident, or can IC mark it "not needed" (for example SEV3)? Assumed always created.
5. If an incident can be reopened (M05 Open question 1), the Draft must be reopened or regenerated.

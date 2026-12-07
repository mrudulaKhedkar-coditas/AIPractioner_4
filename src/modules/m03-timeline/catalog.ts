/**
 * M03 event catalog: accepted types and their required payload keys.
 * Keys marked optional in the spec (reason?, due_at?) are not listed.
 */
export const TIMELINE_EVENTS: Record<string, readonly string[]> = {
  "incident.declared": ["title", "severity", "state", "service_ids", "commander_id"],
  "incident.state_changed": ["from_state", "to_state"],
  "incident.severity_changed": ["from_severity", "to_severity"],
  "incident.commander_changed": ["from_user_id", "to_user_id"],
  "incident.resolved": ["resolved_at", "duration_seconds"],
  "participant.added": ["user_id", "added_by"],
  "participant.removed": ["user_id", "removed_by"],
  "incident.service_linked": ["service_id", "service_name", "status_set"],
  "incident.service_unlinked": ["service_id", "service_name"],
  "service.status_changed": ["service_id", "service_name", "from_status", "to_status", "reason", "via"],
  "status_update.posted": ["status_update_id", "text", "state_at_update", "audience"],
  "action.created": ["action_id", "title", "owner_id"],
  "action.assigned": ["action_id", "from_owner_id", "to_owner_id"],
  "action.status_changed": ["action_id", "from_status", "to_status"],
  "message.pinned": ["message_id", "author_id", "body_excerpt", "key_event"],
  "timeline.note_added": ["text"],
  "postmortem.created": ["postmortem_id"],
  "postmortem.published": ["postmortem_id"],
};

/** Application-level audit types: stored with incident_id = null. */
export const AUDIT_EVENTS: readonly string[] = [
  "auth.login_failed",
  "auth.account_locked",
  "user.created",
  "user.updated",
  "user.role_changed",
  "user.deactivated",
  "user.reactivated",
  "user.preferences_updated",
  "service.created",
  "service.updated",
  "service.archived",
  "service.unarchived",
];

/** Incident-scoped types that are rejected once an incident is resolved (spec rule 6). */
export const BLOCKED_AFTER_RESOLVE: readonly string[] = [
  "incident.state_changed",
  "incident.severity_changed",
  "incident.commander_changed",
  "incident.declared",
  "incident.resolved",
  "participant.added",
  "participant.removed",
  "incident.service_linked",
  "incident.service_unlinked",
];

/** Types that may be written with a null incident_id. */
export function allowsNullIncident(type: string): boolean {
  return AUDIT_EVENTS.includes(type) || type === "service.status_changed";
}

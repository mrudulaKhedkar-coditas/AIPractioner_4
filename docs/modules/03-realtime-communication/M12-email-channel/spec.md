# M12: Email Channel

Status: Draft v1
Layer: 3 - Real-time and communication

## 1. Purpose
Implements the M11 `NotificationChannel` interface for email. By default it runs in sandbox/log mode, storing every email in a viewable outbox instead of sending. Real SMTP delivery is switched on through configuration only. It also owns the email templates.

## 2. Requirements covered
- FR-19: email for incident declared, severity/status change, assignment, @mention, resolution (plus stakeholder updates per section 3 decisions).
- FR-39: sandbox/log mode by default with viewable outbox; SMTP via configuration.
- FR-38: implements `NotificationChannel`, registered via M16.
- NFR-5 (no secrets exposed, output escaping), NFR-7 (times rendered with UTC label).

## 3. Scope
**In scope:** channel implementation (`name = email`), mode selection, template catalog and rendering, outbox storage and viewer API, SMTP delivery and error mapping, retry-ability signalling.
**Out of scope:** routing and preference filtering (M11), registry (M16), HTML design system, attachments, inbound email, bounce processing, unsubscribe links (preferences live in app via M02), other channels.

## 4. Data owned
**EmailRecord** (the outbox): `id` (uuid), `notification_id` (idempotency key, unique), `to_user_id`, `to_address`, `from_address`, `subject`, `body_text`, `body_html` (rendered, stored as text), `template_id`, `event_type`, `incident_id` (nullable), `mode` (`sandbox` | `smtp`), `status` (`captured` | `sent` | `failed`), `provider_ref` (nullable), `error` (nullable), `attempts`, `created_at`, `sent_at` (UTC, nullable).

**Configuration** (not stored in outbox; read from environment/config):
- `EMAIL_MODE` = `sandbox` (default) | `smtp`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_TLS` (on/off), `EMAIL_FROM`, `APP_BASE_URL` (for links).
- Credentials never appear in outbox, logs or API responses.

## 5. Interfaces
**Provides:**
- `NotificationChannel` implementation: `name=email`; `supports(event_type)` true for events in the template list below; `send(NotificationMessage)`; `health()`.
  - Sandbox mode: render, persist EmailRecord with `status=captured`, return `sent` (so M11 treats it as delivered), log one line.
  - SMTP mode: render, persist with `pending`, submit to SMTP, then `sent` or `failed`. Connection/timeouts/4xx map to `retryable=true`; 5xx permanent (bad address) map to `retryable=false`.
  - Idempotent on `notification_id`: a repeat call returns the existing result without resending.
  - Startup validation: `EMAIL_MODE=smtp` with missing host/from fails health check (`down`) and falls back to returning `failed` (never silently switches to sandbox).
- Outbox operations:

| Operation | Input | Output | Who |
|---|---|---|---|
| ListOutbox | filters `to_user_id?`, `event_type?`, `incident_id?`, `status?`, date range, `before_id?`, limit (default 30, max 100) | EmailRecord summaries | Admin |
| GetOutboxEmail | id | full EmailRecord (text and rendered preview) | Admin; a user may view only emails addressed to them |
| GetEmailMode | none | `{mode, from_address, health}` (no secrets) | Admin |
| ResendOutboxEmail (SMTP mode only) | id | new delivery attempt | Admin |

**Consumes:** M11 `send` calls; M16 registration; configuration; M01 for authorization of outbox operations. M11 supplies recipient and incident context, so M12 does not read other modules.

**Emits:** no domain events.

## 6. Business rules and permissions
- Default mode is sandbox; changing to smtp needs configuration and restart/reload (no in-app toggle, to avoid accidental real sends in demo).
- Outbox is visible to Admin in full. Non-admins can see only their own emails (supports demo by logging in as a recipient). Viewers can see their own outbox emails but cannot resend.
- Subject length max 150 chars; recipient address must be syntactically valid else `failed` non-retryable.
- All dynamic values are escaped in the HTML body; plain-text body is always generated alongside.
- Timestamps in emails are shown in UTC with label (e.g. "14:32 UTC"), since recipient time zone is unavailable at send time (NFR-7).
- Links use `APP_BASE_URL` + `link` from the message.
- Subject prefix: `[IncidentHub]` (placeholder product name) followed by `[SEV{n}]` where severity applies.
- Outbox retention: kept for the life of the demo data; no purge in MVP.

## 7. Events written to timeline / notifications triggered
M12 writes nothing to the timeline and triggers no notifications. It is invoked only by M11 after routing and preference filtering. Delivery results are returned to M11, which records them as DeliveryRecord.

### Template catalog (FR-19)
Common fields in every email: recipient name, incident title, incident id, severity, current state, affected services, actor name, occurred-at (UTC), deep link, footer "You receive this because of your notification preferences" with link to preferences.

| Template id | Event | Subject | Key fields (beyond common) |
|---|---|---|---|
| `incident_declared` | `incident.declared` | `[IncidentHub][SEV{n}] Incident declared: {title}` | declared by, commander, affected services with status, description (if any) |
| `incident_state_changed` | `incident.state_changed` | `[IncidentHub][SEV{n}] {title}: now {new_state}` | previous state, new state, changed by |
| `incident_severity_changed` | `incident.severity_changed` | `[IncidentHub] Severity changed {old} to {new}: {title}` | old/new severity, reason (if given), changed by |
| `action_assigned` | `action.assigned` / `action.created` with owner | `[IncidentHub] Action assigned to you: {action_title}` | action title, due time (UTC, or "none"), incident, assigned by |
| `message_mentioned` | `message.mentioned` | `[IncidentHub] {author} mentioned you in {incident title}` | message excerpt (<=200 chars), author, link to message |
| `incident_resolved` | `incident.resolved` | `[IncidentHub] Resolved: {title}` | duration, resolved by, resolution summary, restored services, link to postmortem draft |
| `stakeholder_update` | `status_update.posted` (stakeholder-facing) | `[IncidentHub][SEV{n}] Update: {title}` | update text, state at time of update, posted by |

Additional optional templates (used only if M11 enables them via preference): `incident_commander_changed`, `action_status_changed`, `postmortem_published` (subject `[IncidentHub] Postmortem published: {title}`; key fields: summary, link).

## 8. UI touchpoints
Outbox viewer page (M15, Admin menu "Email outbox"): table with time, recipient, subject, event, status, mode badge; detail drawer with rendered preview and plain-text tab; filters; banner "Sandbox mode: emails are not sent" when applicable; own-emails view for non-admins ("Sent to me"). Resend action only in SMTP mode and for failed items.

## 9. Non-functional notes
- Rendering plus capture must finish well under 1 s; SMTP send timeout 10 s (matches M11 channel contract).
- Email dispatch is asynchronous relative to in-app notifications (NFR-1 applies to in-app only).
- Templates versioned in the repository; a missing template for a supported event fails the send with non-retryable `failed` and a clear error.
- No third-party provider lock-in; SMTP only (NFR-8).

## 10. Acceptance criteria
1. Given default configuration, When M11 sends an `incident_declared` email, Then an EmailRecord with `status=captured`, `mode=sandbox` exists, no network call is made, and `send` returns `sent`.
2. Given `EMAIL_MODE=smtp` with valid settings, When a message is sent, Then the SMTP server receives it with the template subject and `status=sent` plus `sent_at`.
3. Given SMTP unreachable, When sending, Then result is `failed` with `retryable=true`, record `status=failed`, and no exception reaches M11.
4. Given invalid recipient address, Then result is `failed`, `retryable=false`.
5. Given `send` is called twice with the same `notification_id`, Then one EmailRecord exists and only one email is sent.
6. Given a Responder, When they call ListOutbox, Then it is rejected; Given an Admin, Then all emails are listed and filterable by event type.
7. Given a Viewer opens an email addressed to another user, Then access is denied.
8. Given a message body containing `<script>`, Then the HTML output shows it escaped.
9. Given SMTP password configured, Then no API response, outbox record or log line contains it.
10. Given each template in the catalog and sample data, Then rendering yields the listed subject and contains every listed key field.
11. Given missing SMTP host in smtp mode, Then `health()` returns `down` and `GetEmailMode` reports it without leaking secrets.

## 11. Open questions
- Product name in subject prefix ("IncidentHub") is a placeholder.
- Should non-admins be allowed to view their own sandbox emails (assumed yes, for demo)?
- Whether to add per-user time-zone rendering in emails (would require M02 time-zone setting).
- Optional templates beyond FR-19 depend on M11 default decisions.
- Outbox retention/purge policy.

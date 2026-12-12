# Phase 3 driver actions

Queue-first trip actions, incident reports and requests share the existing scoped SQLite outbox.

## Integration

`downloadDriverActionOptions(tripName: string, expectedScope: string | null): Promise<void>`
is called only during authorized trip-package download. It persists scoped incident options/history and request choices.
Material setup uses `get_mobile_trip_offline_action_setup` version 1 and respects server policy, completeness/partial flags, purposes and row limits.
MDCU additionally intersects material choices with the existing nl_vms configured-item search subset.
MDCU fuel choices use the existing bounded empty-string search and remain explicitly partial.
No screen performs arbitrary server item searches or accepts free-text item codes.

A usable restricted/partial download is cached and returns informational notes; it does not make delivery data incomplete.
The work package stores these as `action_notes`. Actual incident/request-option download failures are stored separately
as `action_issues` and show `Check options`; delivery, stop and proof failures still make `data_complete: false`.
Authorization, catalogue bounds and posting validation remain unchanged. Authentication/owner changes still abort the download.

`saveDriverAction(type, tripName, payload, photo?)` first reuses the scoped active operation for that action/trip.
Otherwise it validates downloaded choices, records time/GPS, durably copies any photo, enqueues, then calls `synchronizeOfflineOperation`.
Types are `report_incident`, `create_material_request`, and MDCU-only `create_fuel_request`.
Queue payload is `{tripName, occurredAt, payload, photoUri?, photoFilename?}`.
The nested payload contains `occurred_at` and `device_location`. Sync supplies the operation ID as stable `payload.request_id`.
There is no dependency on a trip return value.

Network, authentication and dependency failures stay saved/Awaiting Sync. Server validation errors show Needs Attention.
Saved payloads are immutable: review never changes content under an existing request ID, including uncertain server responses.

## Review routes

Append `?operationId=<outbox operationId>` to the existing trip incident/material routes or MDCU fuel route.
`reviewDriverAction(operationId, type, tripName)` verifies scoped existence, type and trip; invalid links never create a new submission.
The result panel shows original saved values/time, status/error and a Sync Center link.
Approval, fuel issuance and incident resolution cannot be performed offline. Pending fuel capture is not Pending Approval or a Fuel Authorization Card.

## Incident evidence

Optional Take photo / Choose photo uses Expo 58 ImagePicker and the contextual ImageManipulator API.
The image is resized to at most 1280 pixels on the long edge, JPEG-compressed at 0.5, and rejected above 700 KiB.
This conservatively bounds base64 below the backend's 1 MiB limit.
The repository copies the prepared image through `persistPODPhoto` before enqueue.

The sync handler reads the persisted file and adds:
`payload.attachment = {filename, content, content_encoding: 'base64'}`.
This is the implemented backend decoder contract (it supersedes the earlier proposed `payload.photo` name).
Keep that file on network/auth/validation/dependency failure and delete only after successful acknowledgement.
No photo bytes or temporary camera URI are required in the outbox JSON.

## Verification and limits

Focused runtime tests cover scoped downloads, partial-choice warnings, policy validation, original evidence,
queue-first sync, repeated taps/revisits, immutable review, owner changes, durable photos and failed enqueue cleanup.
MDCU also tests the separate fuel operation and Full Tank semantics.
Native camera/library permissions, rendering and real-device restart/reconnect still require device testing.

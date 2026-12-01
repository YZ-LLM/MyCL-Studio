# Shipment Tracking REST API with SQLite Persistence

## Scope

Build a Flask REST API, unauthenticated and single-user, for tracking shipments and their status history, persisted in SQLite. Includes: creating a shipment (recipient name, address, weight as a plain number), adding a status update (preparing, in transit, delivered) with the rule that a delivered shipment cannot receive further status updates, listing a shipment's full status history in chronological order with timestamps, listing all shipments not yet delivered, and deleting a shipment with cascade deletion of its status history. Standard REST error handling: 404 for unknown shipment IDs, 400 for invalid status values or malformed input. Excludes any UI, authentication, pagination, filtering beyond what's listed, and any performance/scale/security hardening beyond basic correctness.

## Acceptance Criteria

- **AC1**: Creating a shipment persists it with recipient name, address, and weight.
  - _Given:_ a POST request with valid recipient name, address, and numeric weight
  - _When:_ the create-shipment endpoint is called
  - _Then:_ a new shipment record is persisted in SQLite with an initial status and the response returns the created shipment with a 201 status and its assigned ID
- **AC2**: Adding a status update is restricted to valid status values and blocked once delivered.
  - _Given:_ an existing shipment whose current status is not 'delivered'
  - _When:_ a status update request is sent with one of preparing, in transit, or delivered
  - _Then:_ the new status is appended to the shipment's status history with a timestamp and returned as the current status; if the shipment's current status is already 'delivered', the request is rejected with 400 and no new status row is added; if the status value is not one of the three allowed values, the request is rejected with 400
- **AC3**: Status history is returned in chronological order with timestamps.
  - _Given:_ a shipment that has received multiple status updates over time
  - _When:_ the status history endpoint is called for that shipment ID
  - _Then:_ the response lists all status entries ordered from earliest to latest, each including its status value and timestamp
- **AC4**: Listing non-delivered shipments excludes delivered ones.
  - _Given:_ a mix of shipments where some have a current status of 'delivered' and others do not
  - _When:_ the list-non-delivered-shipments endpoint is called
  - _Then:_ the response includes only shipments whose current status is not 'delivered', excluding any delivered shipment
- **AC5**: Deleting a shipment removes it and its status history.
  - _Given:_ an existing shipment with at least one status history entry
  - _When:_ the delete-shipment endpoint is called with that shipment's ID
  - _Then:_ the shipment record and all of its associated status history rows are removed from SQLite, and a subsequent lookup of that shipment ID returns 404
- **AC6**: Unknown shipment IDs return 404 across relevant endpoints.
  - _Given:_ a shipment ID that does not exist in the database
  - _When:_ a status-update, status-history, or delete request is made using that ID
  - _Then:_ the response status code is 404

## Out of Scope

- Any UI or frontend component
- Authentication or multi-user access control
- Pagination or filtering beyond listing non-delivered shipments
- Editing or deleting individual status history entries
- Performance, scale, or security hardening beyond standard REST error codes

## Risks

### Current-status derivation
The API needs a way to determine a shipment's 'current status' (e.g., most recent history entry vs. a stored field) to enforce the delivered-immutability rule and the non-delivered list; this detail is left to implementation but must be consistent across endpoints.

### Initial status on creation
The intent does not state whether a newly created shipment starts with a status entry (e.g., 'preparing') or with no history until the first status update; this affects AC1 and AC4 behavior for brand-new shipments.

## Assumptions (kullanıcı açıkça belirtmedi — yanlışsa itiraz et)

- **A newly created shipment is assigned an initial status of 'preparing' (recorded as the first status history entry) rather than having no status until the first explicit status update.** — The intent doesn't specify a starting state, but the non-delivered list and status-history endpoints need a defined status immediately after creation to be testable.
- **'Current status' for immutability and the non-delivered list is the most recent entry in the status history (chronologically latest), not a separately maintained field.** — The intent describes status as a history log, so deriving current status from the latest history entry is the simplest interpretation consistent with the stated endpoints.

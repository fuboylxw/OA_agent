# Database ERD Plan

## Current State

- Database: `uniflow_oa`
- User tables in `public`: `52`
- Empty tables: `24`
- Core problem: tables are not "too many to use", but they span several domains and historical stages.

Do not draw all tables in one ERD first. Draw:

1. one overview ERD
2. several domain ERDs
3. one appendix for legacy or low-usage tables

## Recommended Split

### 1. Core Business Overview

Keep only the tables that explain the main business chain:

- `tenants`
- `users`
- `connectors`
- `process_templates`
- `process_drafts`
- `submissions`
- `submission_events`

This should be the first page.

### 2. Bootstrap / Discovery / IR

- `bootstrap_jobs`
- `bootstrap_sources`
- `bootstrap_reports`
- `bootstrap_artifacts`
- `bootstrap_task_runs`
- `bootstrap_repair_attempts`
- `flow_irs`
- `field_irs`
- `rule_irs`
- `permission_irs`
- `adapter_builds`
- `replay_cases`
- `replay_results`
- `drift_events`
- `parse_jobs`
- `extracted_processes`

This is a separate technical domain. Do not mix it into the overview diagram.

### 3. Connector / Auth / Capability

- `connectors`
- `connector_capabilities`
- `connector_secret_refs`
- `auth_bindings`
- `auth_session_assets`
- `user_delegated_credentials`

This is the connector runtime and authentication domain.

### 4. Process Publication / Tool Registry

- `process_templates`
- `mcp_tools`
- `tool_registries`
- `tool_versions`
- `verification_ledgers`
- `invocation_journals`
- `api_upload_jobs`
- `api_upload_attempts`

This is the "publish and executable tool" domain.

### 5. Sync / Remote / Reference Data

- `remote_processes`
- `reference_datasets`
- `reference_items`
- `sync_cursors`
- `sync_jobs`
- `sync_logs`
- `webhook_inboxes`
- `submission_statuses`

This is the synchronization and runtime status domain.

### 6. Chat / Attachment / Audit

- `chat_sessions`
- `chat_messages`
- `attachment_assets`
- `attachment_bindings`
- `audit_logs`

This is the user interaction and traceability domain.

### 7. Legacy / Candidate Appendix

Put these in an appendix instead of the main diagrams:

- `process_steps`
- `ui_action_graphs`
- `parse_tasks`

Reason:

- `process_steps` and `ui_action_graphs` currently look like the strongest legacy candidates
- `parse_tasks` is not obviously active in current runtime flow

## Drawing Rules

### Rule 1

The overview ERD should contain no more than `7-10` tables.

### Rule 2

Show only:

- primary key
- foreign key
- business identifier

Do not put every column into the ERD. Put full columns into a data dictionary table instead.

### Rule 3

Use domain colors or tags:

- business
- bootstrap
- auth
- tooling
- sync
- interaction
- legacy

### Rule 4

For noisy leaf tables like `audit_logs`, `chat_messages`, `bootstrap_artifacts`, avoid putting them in the overview.

### Rule 5

If a table has zero rows, do not delete it based only on that fact. Mark it as:

- `active but empty`
- `reserved`
- `legacy candidate`

## Suggested Drawing Order

1. Overview
2. Connector/Auth
3. Process Publication/Tool Registry
4. Bootstrap/IR
5. Sync/Reference
6. Chat/Attachment/Audit
7. Legacy appendix

## Starter Mermaid: Overview

```mermaid
erDiagram
    tenants ||--o{ users : has
    tenants ||--o{ connectors : owns
    tenants ||--o{ process_templates : owns
    tenants ||--o{ process_drafts : owns
    tenants ||--o{ submissions : owns

    connectors ||--o{ process_templates : publishes
    users ||--o{ process_drafts : edits
    users ||--o{ submissions : submits

    process_templates ||--o{ process_drafts : based_on
    process_templates ||--o{ submissions : based_on
    submissions ||--o{ submission_events : emits
```

## Practical Advice

- Do not aim for "one final perfect ERD".
- First make a readable architecture map.
- Then make domain ERDs.
- Then add a small appendix for legacy candidates.

For this repository, that is the only sane way to make the schema readable.

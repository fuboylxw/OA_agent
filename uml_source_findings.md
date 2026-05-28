# UML Source Findings

This file records source-code findings for later UML diagrams.

## Repository Overview

The repository is a pnpm monorepo for an OA intelligent assistant system.

Runtime units:

- `apps/api`: NestJS HTTP API process. Entry is `apps/api/src/main.ts`; module root is `apps/api/src/app.module.ts`.
- `apps/worker`: independent Nest application context for Bull queue processors. Entry is `apps/worker/src/main.ts`; module root is `apps/worker/src/worker.module.ts`.
- `apps/web`: Next.js App Router frontend. Root layout is `apps/web/src/app/layout.tsx`.
- `packages/*`: shared runtime libraries used by API, worker, and web.
- `prisma/schema.prisma`: PostgreSQL domain model and relationships.

Important boundary finding:

- `apps/api/src/worker.module.ts` is explicitly deprecated and says bootstrap processing is unified under `apps/worker`. Do not use it as an active runtime component in UML.

## Runtime Entrypoints

### API Process

Source: `apps/api/src/main.ts`, `apps/api/src/app.module.ts`

- Sets `APP_RUNTIME=api`.
- Registers runtime diagnostics via `registerRuntimeDiagnosticsProcessHandlers('api')`.
- Fails fast on missing auth session secret.
- Creates Nest app with custom body parser so raw request body is preserved on `req.rawBody`.
- Global behavior: Helmet security headers, compression, JSON/urlencoded parsers, `ValidationPipe`, `AllExceptionsFilter`, `LoggingInterceptor`, CORS, `/api/v1` global prefix, Swagger under `/api/docs` when allowed.
- Imports core modules: bootstrap, discovery, IR normalizer, adapter compiler/runtime, process library, audit, permission, assistant, rule, submission, status, dashboard, auth, MCP, attachment, sync, webhook, api-parse.
- Registers Bull queues in API process: `bootstrap`, `parse`, `submit`, `status`, `sync`, `webhook`. API uses these mostly as producers/orchestrators; active long-running bootstrap work is in worker.
- Registers global guards: `GlobalAuthGuard` and `ThrottlerGuard`.

### Worker Process

Source: `apps/worker/src/main.ts`, `apps/worker/src/worker.module.ts`

- Sets `APP_RUNTIME=worker`.
- Creates Nest application context, not HTTP server.
- Registers the same Redis-backed Bull queues with timeout/attempt policies.
- Imports `PrismaModule` and `BootstrapRuntimeModule`.
- Provides active queue processors: `BootstrapProcessor`, `SyncProcessor`, `WebhookProcessor`.
- Provides operational services: `BootstrapWatchdogService`, `WorkerHeartbeatService`.

### Web Process

Source: `apps/web/src/app/layout.tsx`

- Next.js App Router frontend with root layout wrapping all pages in `AuthBootstrap`, `ResponsiveAppHeader`, `AppViewport`, `MobileBottomNav`, and desktop footer.
- UI is Chinese-facing (`lang="zh-CN"`) and branded as UniFlow OA intelligent office assistant.

## Common API Infrastructure

Source: `apps/api/src/modules/common/*`

- `CommonModule` is global and exports:
  - `PrismaService`
  - `ChatSessionProcessService`
  - `TenantUserResolverService`
  - `RequestAuthService`
  - `SessionBlacklistService`
  - `ChatRetentionService`
- `PrismaService` extends `PrismaClient`, connects on module init, disconnects on destroy, and warns on queries slower than 200ms.
- `GlobalAuthGuard` checks `@Public()` metadata, extracts an auth session token from Bearer header, query `token` (for SSE), or `auth_session` cookie, verifies it using `@uniflow/shared-types`, checks blacklist, and attaches `authClaims` plus `sessionToken` to the request.
- `RequestAuthService` resolves tenant/user identity either from verified session token or from request fields / fallback tenant. This is the common bridge from HTTP requests to tenant-scoped domain operations.
- `ChatSessionProcessService` syncs a `Submission` status back to its owning `ChatSession` through `ProcessDraft.sessionId`. It updates chat metadata with current template, process code/name/category, form data, submission id, OA submission id, process status, and may create assistant status messages.

UML implications:

- Component diagram should show `CommonModule` as a global infrastructure module depended on by most API modules.
- Sequence diagrams involving authenticated requests should include `GlobalAuthGuard -> SessionBlacklistService -> RequestAuthService` as separate auth resolution from business services.
- Chat/submission sequence should include `Submission -> ProcessDraft -> ChatSession` relationship and `ChatSessionProcessService` state propagation.

## Domain Model / Prisma Schema

Source: `prisma/schema.prisma`

### Root Multi-Tenant Model

- `Tenant` is the aggregate root for most persisted data.
- `User` belongs to `Tenant` and owns drafts, submissions, chat sessions, auth bindings, and delegated credentials.
- Nearly every business table carries `tenantId`; UML class/ER diagrams should put `Tenant` at the top and show tenant scoping rather than drawing a flat database.

### Bootstrap / Discovery / IR Cluster

Main entities:

- `BootstrapJob`: central bootstrap pipeline record. Stores status, queue job id, source URLs/files, auth config, recovery counters, connector link, creator user id, and lifecycle timestamps.
- `BootstrapSource`, `BootstrapReport`, `BootstrapArtifact`, `BootstrapTaskRun`: job inputs, assessment output, runtime artifacts, and worker task tracking.
- `FlowIR`, `FieldIR`, `RuleIR`, `PermissionIR`: intermediate representation extracted/normalized from OA systems.
- `AdapterBuild`, `ReplayCase`, `ReplayResult`, `DriftEvent`, `BootstrapRepairAttempt`: compilation, validation, drift, and repair records.

Relationships:

- `Tenant 1..* BootstrapJob`
- `BootstrapJob 1..* BootstrapSource/Report/Artifact/TaskRun/IR/AdapterBuild/ReplayCase/RepairAttempt/DriftEvent/ParseJob`
- `Connector 0..* BootstrapJob`; connector deletion sets `BootstrapJob.connectorId` to null.

State fields worth using in state diagrams:

- `BootstrapJob.status`: `CREATED`, `DISCOVERING`, `PARSING`, `AUTH_PROBING`, `VALIDATING`, `SELF_HEALING`, `REVALIDATING`, `NORMALIZING`, `COMPILING`, `PUBLISHED`, `PARTIALLY_PUBLISHED`, `VALIDATION_FAILED`, `FAILED`, `CONNECTOR_DELETED`.
- `BootstrapTaskRun.status`: pending-style task run state for worker runtime.
- `BootstrapArtifact.status`: active etc.

### Connector / Auth / Capability Cluster

Main entities:

- `Connector`: OA integration endpoint. Contains type/vendor/version/baseUrl/auth/health/OCL/FAL/status/sync strategy/status mapping.
- `ConnectorSecretRef`: one-to-one secret pointer for a connector.
- `ConnectorCapability`: one-to-one capability flags for discovery, schema/reference sync, status pull, webhook, cancel, urge, delegate, supplement, realtime permission, idempotency.
- `AuthBinding`: user/service binding to connector auth mode.
- `AuthSessionAsset`: encrypted auth payload/token/cookie/browser session/jump ticket under an auth binding.
- `UserDelegatedCredential`: per-user connector token/credential.
- `RemoteProcess`, `ReferenceDataset`, `ReferenceItem`: remote OA process catalog and reference/dictionary data.

Relationships:

- `Tenant 1..* Connector`
- `Connector 1..1 ConnectorSecretRef?`
- `Connector 1..1 ConnectorCapability?`
- `Connector 1..* AuthBinding`, `AuthBinding 1..* AuthSessionAsset`
- `User 0..* AuthBinding`, `User 0..* UserDelegatedCredential`
- `Connector 1..* RemoteProcess`, `RemoteProcess 0..* ProcessTemplate`
- `Connector 1..* ReferenceDataset`, `ReferenceDataset 1..* ReferenceItem`

### Process Library / Runtime Work Cluster

Main entities:

- `ProcessTemplate`: versioned published/draft process definition. Contains schema, rules, permissions, UI hints, FAL level, source hash/version, review status, and self-reference supersession.
- `ProcessDraft`: user draft tied to a template and optionally a chat session.
- `Submission`: idempotent submission record tied to tenant/user/template and optionally draft/session. Tracks OA submission id, local status, submit result/error, sync metadata, status category, and retention/restore metadata.
- `SubmissionStatus`: historical status query records.
- `SubmissionEvent`: normalized event stream from OA pull/webhook/user/internal source.

Relationships:

- `Connector 1..* ProcessTemplate`
- `RemoteProcess 0..* ProcessTemplate`
- `ProcessTemplate 0..* ProcessTemplate` via `supersedes/supersededBy`
- `User 1..* ProcessDraft`
- `ProcessTemplate 1..* ProcessDraft`
- `ProcessTemplate 1..* Submission`
- `Submission 1..* SubmissionStatus`
- `Submission 1..* SubmissionEvent`
- `Submission` has unique `(tenantId, idempotencyKey)`.

### Chat / Assistant / Attachment Cluster

Main entities:

- `ChatSession`: tenant/user conversation, status, archive/retention/recovery metadata, arbitrary `metadata`.
- `ChatMessage`: message role/content/metadata under session.
- `AttachmentAsset`: uploaded object metadata and preview status.
- `AttachmentBinding`: connects an asset to `ChatSession`, `ProcessDraft`, or `Submission`, with field/scope/phase/version.

Relationships:

- `User 1..* ChatSession`
- `ChatSession 1..* ChatMessage`
- `ChatSession 0..* AttachmentBinding`
- `ProcessDraft 0..* AttachmentBinding`
- `Submission 0..* AttachmentBinding`
- `AttachmentAsset 1..* AttachmentBinding`

Important inferred workflow:

- Chat can create/update `ProcessDraft`.
- Submission can link back to a draft/session.
- Status updates are propagated back to chat session metadata and assistant messages by `ChatSessionProcessService`.

### Tool / MCP / Verification Cluster

Main entities:

- `MCPTool`: direct tool schema and API mapping for connector endpoints.
- `ToolRegistry`: higher-level tool registry tied to connector and optionally process template.
- `ToolVersion`: versioned runtime bundle for a tool registry.
- `VerificationLedger`: validation/check records for registry/version/template.
- `InvocationJournal`: runtime invocation log with payloads, status, error, trace id.

Relationships:

- `Connector 1..* MCPTool`
- `Connector 1..* ToolRegistry`
- `ToolRegistry 1..* ToolVersion`
- `ToolRegistry 0..1 activeVersion`
- `ToolRegistry/ToolVersion 1..* VerificationLedger`
- `ToolRegistry/ToolVersion 1..* InvocationJournal`

### API Parsing / Sync / Webhook Cluster

Main entities:

- `ApiUploadJob` and `ApiUploadAttempt`: API document parsing/repair/generation history.
- `ParseJob` and `ExtractedProcess`: bootstrap-linked document parsing and extracted process candidates.
- `SyncCursor`, `SyncJob`, `SyncLog`: synchronization state and logs.
- `WebhookInbox`: deduplicated inbound webhook events.

Relationships:

- `ApiUploadJob` belongs to tenant and connector and has attempts.
- `ParseJob` belongs to tenant and bootstrap job and has extracted processes.
- `SyncCursor` is unique per `(connectorId, syncDomain)`.
- `WebhookInbox.dedupeKey` is globally unique.

### UML Diagram Candidates From Schema

- ER/class diagram split into clusters: multi-tenant root, bootstrap pipeline, connector/auth, process/submission, chat/attachment, tool registry, sync/webhook.
- State diagram for `BootstrapJob.status`.
- State diagram for `Submission.status` plus status category/restore fields.
- Sequence diagram for "chat-driven submission and status sync": `User -> Web -> Assistant API -> ProcessDraft -> Submission -> Delivery/Adapter -> OA -> Sync/Webhook -> ChatSessionProcessService`.

## API Modules Read So Far

### Auth and Auth Binding

Sources:

- `apps/api/src/modules/auth/auth.controller.ts`
- `apps/api/src/modules/auth/auth.service.ts`
- `apps/api/src/modules/auth-binding/auth-binding.controller.ts`
- `apps/api/src/modules/auth-binding/auth-binding.service.ts`

Findings:

- Local username/password login is intentionally disabled; `AuthService.login()` throws `ForbiddenException`.
- Unified OAuth2 login flow:
  - `AuthController.oauth2/start` redirects to provider authorization URL.
  - `AuthService` signs local OAuth state with HMAC.
  - `AuthController.oauth2/exchange` exchanges code for token, fetches provider user profile, upserts local `User`, seeds delegated credentials, and issues a local auth session token.
- `AuthBindingService` manages connector execution credentials:
  - Creates/list/gets/defaults `AuthBinding`.
  - Stores encrypted `AuthSessionAsset` payloads.
  - Resolves execution auth by explicit binding, user default/latest binding, then service binding.
  - Supports delegated OAuth with PKCE. Pending delegated challenge is stored in `ChatSession.metadata.pendingDelegatedAuth`.
  - On successful binding/asset update, it calls `BootstrapRecoveryService.resumeAuthPendingBootstrapJobs`.

UML implications:

- Auth sequence: `Web -> AuthController -> AuthService -> OAuth Provider -> Prisma(User) -> SharedTypes(issueAuthSessionToken)`.
- Delegated connector auth sequence: `AssistantService -> AuthBindingService.beginDelegatedAuth -> ChatSession.metadata pending challenge -> external provider -> ConnectorController callback -> AuthBinding/AuthSessionAsset -> BootstrapRecoveryService`.

### Connector

Sources:

- `apps/api/src/modules/connector/connector.controller.ts`
- `apps/api/src/modules/connector/connector.service.ts`

Findings:

- Direct connector creation endpoint is disabled and tells users to use initialization center.
- Listing/getting connectors filters to connectors with at least one `BootstrapJob`.
- Connector update can upsert/delete `ConnectorSecretRef` and upsert inferred `ConnectorCapability`.
- Health check creates an adapter through `AdapterRuntimeService.createAdapterForConnector()` and calls `healthCheck()`.
- Deleting connector relies on cascade relationships noted in comments; `BootstrapJob.connectorId` uses `SetNull`.
- Delegated auth endpoints live on connector controller and delegate to `AuthBindingService`.

UML implications:

- Use case diagram should show "Create connector" through Bootstrap Center, not direct Connector API.
- Component diagram: `ConnectorController -> ConnectorService -> AdapterRuntimeService` for health checks, and `ConnectorController -> AuthBindingService` for delegated auth.

### Bootstrap API Side

Sources:

- `apps/api/src/modules/bootstrap/bootstrap.controller.ts`
- `apps/api/src/modules/bootstrap/bootstrap.service.ts`
- `apps/api/src/modules/bootstrap/bootstrap-recovery.service.ts`
- `apps/api/src/modules/bootstrap/worker-availability.service.ts`
- `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
- `apps/api/src/modules/bootstrap/bootstrap-runtime-learning.service.ts`

Findings:

- `BootstrapController` exposes:
  - internal loopback-only runtime validation endpoint;
  - create/list/get/report/reactivate/delete bootstrap job endpoints.
- `BootstrapService.createJob()` checks worker availability before creating a job.
- Bootstrap input modes:
  - `backend_api` -> `api_only`
  - `direct_link` -> `page_flow_only`
  - `text_guide` -> `page_flow_only`
  - legacy/internal modes: `api_only`, `page_flow_only`, `hybrid`
- API doc URLs are fetched after SSRF-pattern blocking.
- Page-flow/text-guide content is compiled through `process-library-authoring.util` and can use `TextGuideLlmParserService` as fallback.
- Job creation persists `BootstrapJob` and `BootstrapSource` records, then calls `BootstrapRecoveryService.enqueueBootstrapJob()`.
- `BootstrapRecoveryService.enqueueBootstrapJob()` assigns a UUID queue job id, updates job status/currentStage/heartbeat fields, and adds Bull job `bootstrap:process`.
- `WorkerAvailabilityService` reads Redis heartbeat key `BOOTSTRAP_WORKER_HEARTBEAT_KEY` and queue counts before allowing job creation.
- `BootstrapRuntimeProbeValidationService` validates a runtime path by resolving the process runtime definition, auth readiness, safe completion kind, test data, then exercising either API runtime or page-flow runtime through `DeliveryOrchestratorService`.
- `BootstrapRuntimeLearningService` writes runtime-learning patches into `BootstrapArtifact` based on delivery probe evidence.
- `bootstrap.state-machine.ts` is a simplified/older state machine and does not cover the full schema status set.

UML implications:

- Async sequence: `BootstrapController.createJob -> BootstrapService -> WorkerAvailabilityService -> Prisma(BootstrapJob/Source) -> BootstrapRecoveryService -> Bull bootstrap queue -> Worker BootstrapProcessor`.
- State diagram should be built from schema/service statuses, not only `bootstrap.state-machine.ts`.
- Runtime validation sequence should include `BootstrapRuntimeProbeValidationService -> DeliveryOrchestratorService -> DeliveryAgent -> BootstrapRuntimeLearningService/ProcessToolRegistryService`.

### Process Library and Tool Registry

Sources:

- `apps/api/src/modules/process-library/process-library.controller.ts`
- `apps/api/src/modules/process-library/process-library.service.ts`
- `apps/api/src/modules/process-library/process-tool-registry.service.ts`

Findings:

- Process library lists only published templates whose connector belongs to same tenant and has at least one bootstrap job.
- Non-admin/non-flow-manager users are filtered by connector `identityScope` against user `identityType`.
- Manual template creation/update:
  - requires flow-manager/admin roles;
  - parses manual page-flow/API definitions;
  - upserts `RemoteProcess`;
  - creates a new versioned `ProcessTemplate`;
  - archives previous published templates with same connector/processCode;
  - updates `RemoteProcess.latestTemplateId`;
  - registers/updates `ToolRegistry` and creates a `ToolVersion`;
  - schedules asynchronous system validation.
- `ProcessToolRegistryService` converts a published process template into a process tool schema/runtime bundle and records verification/invocation journals.
- Runtime validation results are synced back to active `ToolVersion.validationState` and `VerificationLedger`.

UML implications:

- Class/component diagram should show `ProcessLibraryService` as coordinator and `ProcessToolRegistryService` as publishing side effect.
- Sequence: `ProcessLibraryController.create -> ProcessLibraryService.publishManualProcessTemplate -> RemoteProcess/ProcessTemplate/ToolRegistry/ToolVersion -> scheduleAutoValidation -> BootstrapRuntimeProbeValidationService -> ToolRegistry validation sync`.

### Assistant / Chat Orchestration

Sources:

- `apps/api/src/modules/assistant/assistant.controller.ts`
- `apps/api/src/modules/assistant/assistant.service.ts`
- `apps/api/src/modules/assistant/delivery-capability.router.ts`

Findings:

- `AssistantController` exposes chat, session list/messages/delete/restore/reset, pending form field update, and file upload endpoints.
- `AssistantService.chat()` orchestration:
  1. create or load `ChatSession`;
  2. persist user message;
  3. normalize/bind attachments if collecting parameters;
  4. handle pending action/connector/flow selections;
  5. detect intent if no active process;
  6. branch to create submission, query status, cancel, urge, supplement, delegate, or service request.
- Create-submission path:
  - calls `ProcessLibraryService.list`;
  - uses `FlowAgent` to match process and `ConnectorRouter` to select connector if multiple;
  - checks `PermissionService`;
  - loads `ProcessTemplate`;
  - uses `FormAgent.extractFields`;
  - pre-fills from shared context;
  - may call `ensureDelegatedAuthorization`;
  - stores active process state in `ChatSession.metadata`.
- Confirmation path:
  - `generateConfirmation()` creates a `ProcessDraft` with status `ready`;
  - syncs draft attachment bindings;
  - stores `pendingDraftId` and `PENDING_CONFIRMATION` state in session metadata.
- Execute-submission path:
  - `TaskPlanAgent.buildSubmitTaskPacketFromDraft()` chooses selected delivery path and fallback policy.
  - `SubmissionService.submit()` creates the `Submission` and queues execution.
  - Assistant waits briefly for non-pending result, maps submission status to chat process status, then updates `ChatSession.metadata`.
- `DeliveryCapabilityRouter` inspects runtime manifest/UI hints and classifies available delivery paths: `api`, `url`, `vision`, including health and fallback order.

UML implications:

- Assistant should be represented as a stateful conversation orchestrator, not a simple CRUD service.
- Use state diagram for `ChatProcessStatus`: auth required, parameter collection, pending confirmation, executing/submitted/draft saved/rework/completed/failed/cancelled.
- Split chat sequence diagrams into:
  - start application and route process;
  - collect/confirm form;
  - delegated auth challenge;
  - submit and status propagation.

### Submission and Status

Sources:

- `apps/api/src/modules/submission/submission.controller.ts`
- `apps/api/src/modules/submission/submission.service.ts`
- `apps/api/src/processors/submit.processor.ts`
- `apps/api/src/modules/status/status.controller.ts`
- `apps/api/src/modules/status/status.service.ts`

Findings:

- `SubmissionService.submit()`:
  - checks `(tenantId, idempotencyKey)` for existing submission;
  - loads ready `ProcessDraft` and template/connector;
  - checks permission and rules;
  - prepares attachment payload;
  - creates `Submission` as `pending`;
  - creates `SubmissionEvent(created)`;
  - syncs submission attachment bindings;
  - marks draft as `submitted`;
  - adds Bull job `submit:execute`.
- `SubmitProcessor` handles `submit:execute` by calling `SubmissionService.executeSubmission()`.
- `executeSubmission()`:
  - prepares attachments;
  - calls `DeliveryOrchestratorService.submit()`;
  - learns process tool projection on success;
  - maps result to `draft_saved`, `submitted`, or `failed`;
  - updates `Submission`, creates `SubmissionEvent`, pushes SSE event, and syncs chat session.
- `SubmissionController.events` exposes SSE from `SubmissionService.statusUpdates$`.
- `StatusService.queryStatus()`:
  - loads `Submission`;
  - if OA id exists, calls `DeliveryOrchestratorService.queryStatus()`;
  - interprets external status into local status;
  - creates deduplicated `SubmissionEvent` and `SubmissionStatus`;
  - updates `Submission` restore/retention state;
  - syncs chat session when needed;
  - returns timeline.
- Cancel/urge/supplement/delegate use adapter lifecycle actions from `AdapterRuntimeService.createAdapterForConnector()`.

UML implications:

- Sequence: `Assistant -> SubmissionService.submit -> Prisma(Submission/Event/Draft) -> Bull submit queue -> SubmitProcessor -> DeliveryOrchestrator -> DeliveryAgent -> OA -> Prisma update -> ChatSessionProcessService -> SSE`.
- Status query sequence: `StatusController -> StatusService -> DeliveryOrchestrator.queryStatus -> Prisma(SubmissionStatus/Event) -> ChatSessionProcessService`.

### Delivery Runtime and Adapter Runtime

Sources:

- `apps/api/src/modules/delivery-runtime/delivery-orchestrator.service.ts`
- `apps/api/src/modules/delivery-runtime/delivery-path-resolver.ts`
- `apps/api/src/modules/delivery-runtime/api-delivery.agent.ts`
- `apps/api/src/modules/delivery-runtime/url-delivery.agent.ts`
- `apps/api/src/modules/delivery-runtime/vision-delivery.agent.ts`
- `apps/api/src/modules/delivery-runtime/page-flow-delivery.service.ts`
- `apps/api/src/modules/delivery-runtime/api-delivery-bootstrap.service.ts`
- `apps/api/src/modules/delivery-runtime/url-delivery-bootstrap.service.ts`
- `apps/api/src/modules/adapter-runtime/adapter-runtime.service.ts`

Findings:

- `DeliveryOrchestratorService` registers exactly three agents: API, URL, Vision. It enforces no duplicate/missing delivery path registrations.
- For submit/status, it resolves runtime manifest/UI hints, determines available paths, builds execution order from selected path + fallback policy + available paths, and tries agents until success or fallback stops.
- `ApiDeliveryAgent` prepares an API adapter and calls `adapter.submit/queryStatus`.
- `UrlDeliveryAgent` prepares a page-flow context for direct-link/network submit/status and delegates to `PageFlowDeliveryService`.
- `VisionDeliveryAgent` prepares a page-flow context for step-based UI automation and delegates to `VisionDeliveryService`.
- `PageFlowDeliveryService` supports stub mode, external runtime endpoint, internal network submit/status, and local/browser page-flow executors.
- `UrlDeliveryBootstrapService` loads connector auth, page-flow definitions, issues platform tickets, handles backend login refresh, and resolves portal SSO bridge data.
- `AdapterRuntimeService` resolves connector credentials in layers:
  1. connector public auth config + secret ref/env/bootstrap secret;
  2. auth binding session assets;
  3. delegated credentials;
  4. backend login service.
- Adapter selection in `AdapterRuntimeService.createAdapterForConnector()`:
  - specific registered adapter from `@uniflow/oa-adapters`;
  - template-backed `GenericHttpAdapter`;
  - MCPTool-backed `GenericHttpAdapter`;
  - `PageFlowAdapter`;
  - `CapabilityRoutedAdapter` if both API and page-flow adapters exist;
  - `MockOAAdapter` fallback only if no real configuration exists.

UML implications:

- Delivery runtime is a Strategy/Chain-of-Responsibility hybrid:
  - strategy classes: `ApiDeliveryAgent`, `UrlDeliveryAgent`, `VisionDeliveryAgent`;
  - chain order: selected path -> fallback policy -> available paths.
- Adapter runtime is a Factory/Adapter composition:
  - `AdapterRuntimeService` creates `GenericHttpAdapter`, `PageFlowAdapter`, `CapabilityRoutedAdapter`, or registry adapter.

## Worker Modules

Sources:

- `apps/worker/src/main.ts`
- `apps/worker/src/worker.module.ts`
- `apps/worker/src/processors/bootstrap.processor.ts`
- `apps/worker/src/processors/sync.processor.ts`
- `apps/worker/src/processors/webhook.processor.ts`
- `apps/worker/src/services/bootstrap-watchdog.service.ts`
- `apps/worker/src/services/worker-heartbeat.service.ts`
- `apps/worker/src/bootstrap-runtime/*`

### Bootstrap Processor

Findings:

- `BootstrapProcessor` is the active consumer for Bull job `bootstrap:process`.
- `handleBootstrap()` loads the persisted `BootstrapJob`, checks queue/job guard data, starts heartbeat updates, optionally initializes bootstrap-runtime context, then drives the job through discovery, parsing, auth probing, validation, repair, normalization, runtime gate, compilation, and publication.
- Main status transitions observed in implementation:
  - `DISCOVERING`
  - `PARSING`
  - `AUTH_PROBING` for API/hybrid jobs
  - `VALIDATING`
  - `SELF_HEALING`
  - `REVALIDATING`
  - `NORMALIZING`
  - `COMPILING`
  - terminal states such as `PUBLISHED`, `PARTIALLY_PUBLISHED`, `VALIDATION_FAILED`, `AUTH_PENDING`, `FAILED`
- Watchdog/recovery paths can also move jobs through `AUTO_RECOVERING`, `AUTO_RECONCILING`, and `MANUAL_REVIEW`.
- `runDiscovery()` reads upload/API-doc/inline source or fetches a source URL, and can enrich discovery with live form data when cookie/backend login information is available.
- `runParsing()` uses API analyzer behavior for API sources and page-flow definitions for direct-link/text-guide modes.
- `runValidation()` deep-validates API processes and writes evidence.
- `runSelfHealing()` calls bootstrap repair logic, records `BootstrapRepairAttempt`, revalidates repaired candidates, and adopts a repair only when it improves validation.
- `runNormalization()` persists `FlowIR` and `FieldIR`, while appending evidence/report details.
- `runCompiling()` is the publishing transaction. It upserts/creates:
  - `Connector`
  - `ConnectorCapability`
  - `ConnectorSecretRef`
  - `MCPTool`
  - `RemoteProcess`
  - `ProcessTemplate`
  - `ToolRegistry` / `ToolVersion`
  - `AdapterBuild`
  - final `BootstrapJob` status and connector link

UML implications:

- Bootstrap sequence should cross process boundaries: `API BootstrapService -> Bull bootstrap queue -> Worker BootstrapProcessor -> Prisma`.
- Bootstrap state diagram should include implementation-only recovery states in addition to schema-visible pipeline states.
- Publishing should be drawn as a transaction-like cluster because a single compile step materializes connector, process, tool, and adapter records together.

### Bootstrap Runtime Subsystem

Sources:

- `apps/worker/src/bootstrap-runtime/bootstrap-runtime.module.ts`
- `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
- `apps/worker/src/bootstrap-runtime/bootstrap-artifact.service.ts`
- `apps/worker/src/bootstrap-runtime/bootstrap-task.service.ts`
- `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`
- `apps/worker/src/bootstrap-runtime/agents/*`

Findings:

- `BootstrapRuntimeModule` owns the model-driven bootstrap runtime used by the worker, including task/artifact storage, plan/modeling/runtime/critic agents, policy, publisher, and supporting tools.
- `BootstrapOrchestratorService.initializeContext()` creates a source bundle, plan, and modeling artifacts before the classic processor pipeline proceeds.
- `evaluateRuntimeValidationGate()` creates runtime validation tasks, runtime patches/evidence, critic reports, and a validation decision.
- `runRuntimeValidationRound()` builds a `BootstrapRuntimeContract` through `BootstrapPublisherService` and returns publishable/blocked flow codes.
- `recordRuntimeOutcome()` persists the final validation decision artifact.
- `BootstrapTaskService` records `BootstrapTaskRun` lifecycle.
- `BootstrapArtifactService` persists redacted `BootstrapArtifact` payloads and tolerates a missing artifact table by failing gracefully.
- Agent roles:
  - `PlanAgent`: LLM plan with deterministic fallback.
  - `ModelingAgent`: builds material map, flow artifacts, flow definitions, draft flow models, semantic audits, and runtime hypotheses.
  - `RuntimeAgent`: converts validation output into runtime patches/evidence and completeness-gated process findings.
  - `CriticAgent`: marks flows publishable only when runtime passed, risk is not high, completeness is high enough, and no blocking reasons exist.
  - `BootstrapPublisherService`: packages publishable/blocked flow codes and runtime contract data.

UML implications:

- Component diagram should separate worker pipeline (`BootstrapProcessor`) from bootstrap-runtime intelligence (`BootstrapOrchestratorService` and agents).
- Class diagram can model runtime agents as strategy-like services under `BootstrapRuntimeModule`.
- Sequence diagram for runtime gate: `BootstrapProcessor -> BootstrapOrchestratorService -> BootstrapTaskService/ArtifactService -> RuntimeAgent -> CriticAgent -> BootstrapPublisherService`.

### Worker Sync and Webhook Processors

Sources:

- `apps/worker/src/processors/sync.processor.ts`
- `apps/worker/src/processors/webhook.processor.ts`

Findings:

- `SyncProcessor` handles `sync:run` jobs.
- Schema sync discovers remote flows and may create draft versioned templates when drift is detected.
- Reference sync upserts `ReferenceDataset` and `ReferenceItem`.
- Status sync polls active submissions and creates `SubmissionStatus` / `SubmissionEvent` records.
- `WebhookProcessor` maps inbox payloads to submissions, uses runtime judgment to map external status, creates deduplicated event/status records, updates the submission, and marks webhook inbox rows processed or failed.

UML implications:

- Sync/webhook should be separate asynchronous sequence diagrams because they update the same submission/status model without going through chat.
- Class/component diagram should show `SyncCursor`, `SyncJob`, `SyncLog`, and `WebhookInbox` as integration-state objects rather than user-facing workflow entities.

### Worker Operations

Sources:

- `apps/worker/src/services/bootstrap-watchdog.service.ts`
- `apps/worker/src/services/worker-heartbeat.service.ts`
- `apps/worker/src/prisma/prisma.service.ts`

Findings:

- `WorkerHeartbeatService` publishes a Redis heartbeat key consumed by API-side `WorkerAvailabilityService`.
- `BootstrapWatchdogService` periodically scans active bootstrap jobs, detects stalled jobs using heartbeat/queue state, requeues recoverable jobs, and eventually moves exhausted jobs to manual review.
- Worker-side `PrismaService` is a simple Nest wrapper around `PrismaClient` for connect/disconnect.

UML implications:

- Deployment diagram should include Redis not only as Bull transport but also as worker availability heartbeat storage.
- Bootstrap job state diagram should include watchdog-triggered transitions from active states to auto recovery/reconciliation/manual review.

## Shared Packages

### Shared Types and Shared Schema

Sources:

- `packages/shared-types/src/index.ts`
- `packages/shared-types/src/auth-session.ts`
- `packages/shared-types/src/bootstrap-runtime.ts`
- `packages/shared-types/src/runtime-field-contracts.ts`
- `packages/shared-types/src/worker-heartbeat.ts`
- `packages/shared-types/src/sync-utils.ts`
- `packages/shared-types/src/probe-utils.ts`
- `packages/shared-types/src/process-name.ts`
- `packages/shared-types/src/field-presentation.ts`
- `packages/shared-schema/src/index.ts`

Findings:

- `@uniflow/shared-types` defines the cross-runtime vocabulary used by API, Worker, Web, and packages:
  - `OCLLevel`: OA compatibility level from `OCL0` to `OCL5`.
  - `FALLevel`: flow automation level from `F0` to `F4`.
  - `BootstrapJobStatus`: includes normal pipeline states plus recovery/review states such as `AUTO_RECOVERING`, `AUTO_RECONCILING`, `AUTH_PENDING`, `MANUAL_REVIEW`.
  - `BootstrapSourceType`, `OAType`, `AuthType`.
  - IR interfaces: `FlowIR`, `FieldIR`, `RuleIR`, `PermissionIR`.
  - process/submission/chat interfaces and `ChatIntent`.
  - page-flow runtime types: page steps, locators, field roles, semantic metadata, verification metadata, and request patches.
- `auth-session.ts` implements the local auth session token format:
  - token is `base64url(JSON claims).HMAC-SHA256 signature`;
  - claims include user, tenant, roles, identity type, issue/expiry time;
  - `GlobalAuthGuard` in API verifies these shared tokens.
- `bootstrap-runtime.ts` defines the canonical bootstrap status groups:
  - queue pending: `CREATED`, `AUTO_RECOVERING`, `AUTO_RECONCILING`;
  - processing: `DISCOVERING`, `PARSING`, `AUTH_PROBING`, `VALIDATING`, `SELF_HEALING`, `REVALIDATING`, `NORMALIZING`, `COMPILING`;
  - terminal: `PUBLISHED`, `PARTIALLY_PUBLISHED`, `AUTH_PENDING`, `VALIDATION_FAILED`, `FAILED`, `MANUAL_REVIEW`, `CONNECTOR_DELETED`.
  It also defines heartbeat, stall, queue timeout, transaction timeout, and auto recovery/reconcile limits.
- `worker-heartbeat.ts` defines Redis heartbeat key `uniflow:workers:bootstrap:heartbeat` and payload shape consumed across API and Worker.
- `runtime-field-contracts.ts` converts browser/preflight evidence into normalized runtime field contracts and verification summaries. Evidence can come from DOM bindings, request bindings, upload bindings, option bindings, filled fields, field outcomes, and request captures.
- `sync-utils.ts` provides stable hashing and flow change summaries used by sync/drift paths.
- `probe-utils.ts` normalizes endpoint probe status and URL/path extraction helpers.
- `process-name.ts` and `field-presentation.ts` provide human-friendly normalization for process names and assistant field labels.
- `@uniflow/shared-schema` provides Zod schemas for API request/agent contracts: bootstrap job creation/report, discovery, intent, flow match, form extraction, rule, permission, submit, status, and parser outputs.

UML implications:

- State diagrams should use status groups from `bootstrap-runtime.ts`, not only Prisma enum comments or controller responses.
- Component diagram should show `shared-types` and `shared-schema` as dependency packages used by both API and Worker, with `shared-types/auth-session` on the API auth path.
- Runtime field verification can be a small class diagram: `PageFieldBinding -> PageFieldVerificationMetadata -> RuntimeFieldContract -> RuntimeControlVerificationSummary`.

### OA Adapters

Sources:

- `packages/oa-adapters/src/index.ts`
- `packages/oa-adapters/src/registry.ts`
- `packages/oa-adapters/src/token-header-adapter.ts`
- `packages/oa-adapters/src/cookie-session-adapter.ts`
- `packages/oa-adapters/src/oauth2-refresh-adapter.ts`
- `packages/oa-adapters/src/soap-xml-adapter.ts`
- descriptor files under `packages/oa-adapters/src/*-descriptor.ts`

Findings:

- `OAAdapter` is the common external system interface: `discover`, `healthCheck`, `submit`, `queryStatus`, optional reference data, cancel, urge, delegate, and supplement operations.
- `AdapterRegistry` is a singleton registry of `AdapterDescriptor`.
- `AdapterDescriptor` combines adapter metadata, supported auth types, declared capabilities, scoring-based match function, and factory function.
- `AdapterFactory` registers built-in descriptors and delegates adapter creation to `AdapterRegistry`.
- `AdapterLifecycle` is optional; adapters can expose `init`, `destroy`, and `refreshAuth`.
- Built-in adapters:
  - `TokenHeaderAdapter`: token or login-derived token in custom header; supports discovery, submit, status, reference data, cancel, urge.
  - `CookieSessionAdapter`: username/password login, `Set-Cookie` session, automatic retry on `401`, form-code/field mapping, base64 attachments, cancel/supplement.
  - `OAuth2RefreshAdapter`: app key/secret token retrieval, automatic refresh before expiry, OAuth-style submit/status/reference data, urge fallback.
  - `SoapXmlAdapter`: SOAP envelope construction, WSDL operation discovery, XML response extraction, SOAP cancel.
  - `MockOAAdapter`: test/development fallback with all main lifecycle operations mocked.
- Descriptor match scores drive selection:
  - SOAP with WSDL wins strongly.
  - Cookie auth with login path outranks generic cookie.
  - OAuth2 with app key/secret outranks generic OAuth2.
  - Token-header requires explicit header/token signals.
  - Mock has lowest fallback score.

UML implications:

- Class diagram should show `OAAdapter` interface, `AdapterDescriptor`, `AdapterRegistry`, `AdapterFactory`, and concrete adapters.
- Adapter selection is Strategy + Registry + Factory. API-side `AdapterRuntimeService` wraps this package and adds database/auth binding/delegated credential resolution.

### Compatibility Engine

Sources:

- `packages/compat-engine/src/ocl-calculator.ts`
- `packages/compat-engine/src/fal-calculator.ts`
- `packages/compat-engine/src/capability-detector.ts`
- `packages/compat-engine/src/system-inference.ts`
- `packages/compat-engine/src/runtime-judgement.ts`
- inference helper files under `packages/compat-engine/src/*`

Findings:

- `calculateOCL()` scores OA capabilities and maps them to `OCL0` through `OCL5`.
  - Inputs include API/auth/read/submit/callback/idempotency/lifecycle capabilities.
  - `OCL5` requires stable submit, callback/idempotency, and richer lifecycle actions.
- `calculateFAL()` gates automation level on OCL plus permission, field coverage, rule coverage, recent submit success rate, and audit completeness.
  - Auto-submit requires `F3` or above.
- `detectCapabilities()` reads explicit OpenAPI/HAR/HTML signals and returns capability booleans plus detected endpoints/forms. It relies mainly on explicit metadata such as `x-uniflow-purpose`.
- `SystemInferenceEngine` infers auth type and system shape from API docs, processes, user auth hints, and optional LLM support:
  - outputs preferred auth type, auth candidates, login endpoints, no-auth probe targets, OA type, interaction model, portal bridge suspicion, evidence signals.
  - merges heuristic output with LLM output conservatively.
- `RuntimeJudgementEngine` maps runtime evidence into internal submit/status meanings:
  - submit outcome: `submitted`, `draft`, `failed`, `unknown`;
  - status mapping: `draft_saved`, `pending`, `submitted`, `approved`, `rejected`, `cancelled`, `failed`;
  - can use LLM if configured, but heuristic judgement is the fallback.
- Other inference helpers repair browser steps, infer upload locators, choice request patches, navigation targets, attachment field bindings, and option value bindings.

UML implications:

- Compatibility engine is a pure/domain-service package; use dependency arrows from API/Worker discovery, validation, sync, webhook, and runtime status paths.
- State mapping diagram for external status should include `RuntimeJudgementEngine` as the translator from OA-specific status to internal `Submission.status`.
- Bootstrap component diagram should include OCL/FAL/capability detection as assessment services rather than persistence modules.

### Agent Kernel

Sources:

- `packages/agent-kernel/src/index.ts`
- `packages/agent-kernel/src/llm-client.ts`
- `packages/agent-kernel/src/runtime-diagnostics.ts`

Findings:

- `BaseAgent` validates input with Zod, runs subclass logic, validates output, and returns a timed `AgentResult`.
- `AgentRegistry` stores named agent instances; `globalAgentRegistry` is a package-level registry.
- `LLMClientFactory` and provider clients support OpenAI-compatible, Anthropic, Azure OpenAI, Ollama, and custom providers.
- LLM calls support tool definitions/tool calls and write diagnostics through `recordRuntimeDiagnostic()`.
- Runtime diagnostics are JSONL events under `.logs/current/diagnostics/runtime-diagnostics.jsonl` by default. Sensitive fields such as token, secret, password, authorization, cookie, api key are redacted.
- API and Worker entrypoints call `registerRuntimeDiagnosticsProcessHandlers()` so uncaught exceptions/unhandled rejections are logged without breaking the main flow.

UML implications:

- Component diagram should show `agent-kernel` as shared AI/diagnostics infrastructure used by API agents, worker bootstrap-runtime agents, and compat-engine LLM fallbacks.
- Sequence diagrams with LLM branches should mark LLM as optional/fallback-capable instead of mandatory.

## Web App

Sources:

- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/lib/api-client.ts`
- `apps/web/src/app/lib/client-auth.ts`
- `apps/web/src/app/components/AuthBootstrap.tsx`
- `apps/web/src/app/components/AuthGuard.tsx`
- `apps/web/src/app/login/page.tsx`
- `apps/web/src/app/login/callback/page.tsx`
- `apps/web/src/app/logout/page.tsx`
- `apps/web/src/app/chat/page.tsx`
- `apps/web/src/app/bootstrap/BootstrapContent.tsx`
- `apps/web/src/app/connectors/ConnectorsContent.tsx`
- `apps/web/src/app/process-library/page.tsx`
- `apps/web/src/app/processes/ProcessesContent.tsx`
- `apps/web/src/app/submissions/SubmissionsContent.tsx`
- `apps/web/src/app/api-upload/page.tsx`
- detail pages under `apps/web/src/app/bootstrap/[id]` and `apps/web/src/app/connectors/[id]`

### Web Runtime and Auth Boundary

Findings:

- `layout.tsx` wraps all pages with `AuthBootstrap`, `ResponsiveAppHeader`, `AppViewport`, `MobileBottomNav`, and a desktop footer.
- `api-client.ts` creates an Axios client with base URL `${NEXT_PUBLIC_API_URL or same-origin}/api/v1`.
- Browser API calls attach `Authorization: Bearer <sessionToken>` from local storage or `auth_session` cookie.
- Axios and `authFetch()` both redirect to `/login?returnTo=...` on missing token or `401`.
- `client-auth.ts` stores session token and user profile in local storage; it also reads `auth_session` cookie as fallback.
- `apps/web/src/app/api/session/route.ts` is a Next server route used only to set/delete the `auth_session` cookie after OAuth exchange or logout.
- `AuthBootstrap` redirects unauthenticated users, calls `/api/v1/auth/me` when a token exists but local profile is missing, then persists user profile.
- `AuthGuard` enforces page-level role checks with client-side snapshots.
- Visible management routes are role-gated:
  - normal users: `/`, `/chat`, `/submissions`;
  - `flow_manager`: process-library/processes management;
  - `admin`: bootstrap, connectors, API upload, auth-bindings route.
- `auth-bindings/page.tsx` currently shows a disabled notice; the older `AuthBindingsContent.tsx` still exists but is not the active page.

UML implications:

- Web component diagram should separate browser-local auth state, Next cookie route, and API auth guard.
- Login sequence should include two local session writes: API returns session token; Web calls Next `/api/session` to set cookie; Web local storage stores the same token/profile.
- Use-case diagram should mark admin and flow-manager permissions distinctly.

### OAuth Login / Logout Pages

Findings:

- `/login` auto-redirects to `/api/v1/auth/oauth2/start`, preserving safe relative `returnTo`.
- `/login/callback` posts OAuth `code/state` to `/api/v1/auth/oauth2/exchange`, receives user/session data, sets the browser cookie through `/api/session`, persists local profile, then redirects to API-provided `redirectTo`.
- `/logout` deletes the local Next session cookie, clears browser local storage/cookies, triggers `/api/v1/auth/oauth2/logout`, waits briefly, then redirects to login.

UML implications:

- OAuth sequence: `User -> Web Login -> API AuthController.start -> OAuth Provider -> Web Callback -> API AuthController.exchange -> Web /api/session -> localStorage/cookie -> Home`.

### Chat Workbench

Findings:

- `/chat` is the main user workflow page.
- API calls:
  - `GET /assistant/sessions`
  - `GET /assistant/sessions/:id/messages`
  - `POST /assistant/chat`
  - `POST /assistant/sessions/:id/form`
  - `POST /attachments/upload`
  - `POST /assistant/sessions/:id/reset`
  - `DELETE /assistant/sessions/:id?mode=archive|purge`
  - process deep-link prefetch: `GET /process-library/id/:templateId` or `GET /process-library/:flowCode?connectorId=...`
- Deep-link start:
  - `/chat?flow=...&templateId=...&connectorId=...` loads process metadata and silently sends a user-intent message such as "我要办理...".
- Chat request timeout is longer than regular CRUD requests because a chat turn can include LLM and server orchestration.
- Chat page is stateful:
  - sessions sidebar;
  - message list;
  - process cards with action buttons;
  - field editing;
  - pending attachments;
  - delegated auth popup;
  - resume prompt when returning from submissions.
- Attachment flow:
  - upload files to `/attachments/upload` with optional `sessionId`, `fieldKey`, and `bindScope`;
  - returned attachment records are included in the next `/assistant/chat` request.
- Delegated auth flow:
  - assistant message can contain `authChallenge`;
  - Web opens `challenge.startUrl` in popup and appends session token as query parameter;
  - Web polls `challenge.statusUrl` through API until `bound`, `failed`, or `expired`;
  - success sends silent marker `__ACTION_AUTHORIZED__` to `/assistant/chat`.
- Chat polling:
  - `shouldPollChatSession()` polls every 3 seconds only when active process card stage is `executing`.
  - Poll reloads session messages and session list rather than directly polling submission status.

UML implications:

- Chat sequence should be split:
  - process deep-link to chat intent;
  - ordinary message to assistant orchestration;
  - attachment upload then message submission;
  - delegated auth challenge;
  - executing-stage polling from Web to Assistant session.
- Chat state diagram should show Web-visible stages: collecting, confirming, executing, draft/submitted/completed/failed/cancelled/rework/auth-required.

### Bootstrap Center

Findings:

- `/bootstrap` is admin-only.
- API calls:
  - `GET /bootstrap/jobs`
  - `GET /connectors`
  - `POST /bootstrap/jobs`
  - `POST /bootstrap/jobs/:id/reactivate`
  - `DELETE /bootstrap/jobs/:id`
  - detail: `GET /bootstrap/jobs/:id`, `GET /bootstrap/jobs/:id/report`
- Frontend access modes:
  - `backend_api` -> legacy `bootstrapMode=api_only`;
  - `direct_link` -> legacy `bootstrapMode=page_flow_only`;
  - `text_guide` -> legacy `bootstrapMode=page_flow_only`.
- Create modal can create a new connector or import into an existing connector.
- API document and page-flow/text-guide files are read in browser as text and sent inside the JSON payload; the Web page does not upload them as multipart files.
- Non-terminal bootstrap jobs are polled every 5 seconds.
- Re-activation supports `reuse` historical material or `new` material.
- Published jobs with connector still attached are not deleted from bootstrap center; UI tells the user to delete connector first.
- `/bootstrap/[id]` shows sources, IR counts, repair attempts, report JSON, queue token, heartbeat and recovery counters.

UML implications:

- Admin bootstrap sequence begins on Web but the durable workflow is `API BootstrapService -> Bull -> Worker`.
- Bootstrap detail page is useful for an activity/state diagram because it exposes current stage, heartbeat, queue id, recovery counts, and repair attempts.

### Connector Management

Findings:

- `/connectors` is admin-only.
- API calls:
  - `GET /connectors`
  - `POST /connectors/:id/health-check`
  - `DELETE /connectors/:id`
  - detail: `GET /connectors/:id`
- List cards show connector status, OA type, OCL/FAL, access mode, identity scope, base URL, and health state.
- Access mode displayed in Web is resolved from template `uiHints` and connector `authConfig` through shared access-mode helpers.
- Detail page shows connector base info, capability matrix, and published templates with FAL/access/execution-mode/page-flow-definition signals.

UML implications:

- Connector management use case should be read-only/health/delete oriented; creation path is bootstrap center.
- Connector detail class diagram can use `Connector -> ConnectorCapability -> ProcessTemplate`.

### Process Library and Process Browsing

Findings:

- `/process-library` is admin/flow-manager-only and manages published process templates.
- API calls:
  - `GET /process-library`
  - `GET /connectors` for managers;
  - `POST /process-library/preview`;
  - `POST /process-library`;
  - `PUT /process-library/id/:id`;
  - `DELETE /process-library/id/:id`.
- Manual authoring flow:
  - manager selects connector, FAL, access mode (`url`, `rpa`, `api`), input method (`manual` or `file`);
  - text template content is previewed after debounce;
  - preview auto-fills process name, description, and process code unless user has manually overridden name/description;
  - create/update publishes a new template version through API service.
- `/processes` is also role-gated to admin/flow-manager and offers a card-style browse view that links to `/chat?flow=...&templateId=...&connectorId=...`.
- Normal user-facing process entry also appears through home featured processes and chat quick actions.

UML implications:

- Manual process publishing sequence should include preview and final publish as separate API calls.
- Use-case diagram should separate "manage process templates" from "start a process application".

### Submissions / My Applications

Findings:

- `/submissions` is authenticated for all users.
- API calls:
  - `GET /submissions`
  - `GET /submissions/events?token=...` through SSE;
  - `POST /assistant/sessions/restore`.
- The page merges visible records from actual submissions and restorable drafts, using `sourceType` to distinguish them.
- Status buckets:
  - processing: `editing`, `draft_saved`, `pending`, `submitted`;
  - completed: `approved`;
  - failed: `rejected`, `failed`, `cancelled`.
- Refresh behavior:
  - loads `/submissions` initially;
  - refreshes every 60 seconds;
  - refreshes on window focus / visibility change;
  - listens to SSE and updates matching submission status in place.
- Restore conversation flow:
  - sends session/submission/draft id to `/assistant/sessions/restore`;
  - navigates to `/chat?sessionId=...&resumePrompt=1`;
  - Chat page then asks whether to continue with or reset the restored context.

UML implications:

- Submission status sequence should include both push (`SSE`) and pull (`GET /submissions`) paths.
- Restore conversation sequence links `Submission/ProcessDraft -> Assistant restore endpoint -> ChatSession -> Web Chat`.

### API Upload Page

Findings:

- `/api-upload` is admin-only and uses the MCP/API upload path rather than the bootstrap center.
- API calls:
  - `GET /connectors`;
  - `POST /mcp/upload-api-job`;
  - `GET /mcp/upload-api-job/:id?tenantId=...`.
- The page reads selected API file content in browser, posts job payload with connector id, OA URL, auth config, auto-validate flag, auto-generate-MCP flag, and max repair attempts.
- It polls the upload job every 1.5 seconds until terminal `SUCCEEDED` or `FAILED`.

UML implications:

- API upload is a separate admin workflow from bootstrap. It belongs in a secondary sequence diagram if MCP tool generation is in scope.

## UML Candidate Diagrams

### Highest-Value Diagrams

1. Deployment/component diagram:
   - Web/Next app
   - API/Nest HTTP app
   - Worker/Nest queue app
   - PostgreSQL/Prisma
   - Redis/Bull queues and worker heartbeat
   - OAuth provider
   - external OA systems
   - object storage/uploads if attachment storage is shown

2. Backend module component diagram:
   - API modules: auth, common, bootstrap, connector, process-library, assistant, submission, status, delivery-runtime, adapter-runtime, attachment, sync/webhook/MCP.
   - Worker modules: bootstrap processor/runtime, sync processor, webhook processor, watchdog, heartbeat.
   - Shared packages: shared-types/schema, oa-adapters, compat-engine, agent-kernel.

3. Domain ER/class diagrams split by clusters:
   - Tenant/User root.
   - Bootstrap/IR/Artifact/Repair.
   - Connector/AuthBinding/Capability/RemoteProcess/ReferenceData.
   - ProcessTemplate/ProcessDraft/Submission/SubmissionEvent/SubmissionStatus.
   - ChatSession/ChatMessage/AttachmentAsset/AttachmentBinding.
   - MCPTool/ToolRegistry/ToolVersion/VerificationLedger/InvocationJournal.
   - Sync/Webhook/ApiUpload.

4. Bootstrap sequence:
   - `Admin -> Web Bootstrap -> API BootstrapController/Service -> WorkerAvailabilityService -> Prisma(BootstrapJob/Source) -> BootstrapRecoveryService -> Bull bootstrap queue -> Worker BootstrapProcessor -> BootstrapRuntime -> Prisma publish records`.

5. Chat-driven submission sequence:
   - `User -> Web Chat -> AssistantController/Service -> ProcessLibrary/FlowAgent/FormAgent/Permission -> ProcessDraft -> SubmissionService -> Bull submit queue -> SubmitProcessor -> DeliveryOrchestrator -> DeliveryAgent/Adapter/OA -> Submission/Event -> ChatSessionProcessService -> Web polling/SSE`.

6. OAuth login sequence:
   - `Web Login -> API OAuth start -> OAuth Provider -> Web Callback -> API OAuth exchange -> Prisma(User/Credential) -> issueAuthSessionToken -> Web cookie/localStorage -> AuthBootstrap /auth/me`.

7. Delegated connector auth sequence:
   - `AssistantService -> AuthBindingService.beginDelegatedAuth -> Web auth popup -> Connector delegated callback/status -> AuthBinding/AuthSessionAsset -> BootstrapRecoveryService resume AUTH_PENDING jobs -> Web sends __ACTION_AUTHORIZED__`.

8. Runtime delivery strategy sequence:
   - `SubmissionService/StatusService -> DeliveryOrchestrator -> DeliveryPathResolver -> ApiDeliveryAgent | UrlDeliveryAgent | VisionDeliveryAgent -> AdapterRuntime/PageFlow/Vision -> OA`.

9. Status update sequence:
   - Pull: `Web/Submissions or StatusController -> StatusService -> DeliveryOrchestrator.queryStatus -> RuntimeJudgementEngine -> SubmissionStatus/Event -> ChatSessionProcessService`.
   - Push: `OA Webhook -> WebhookInbox -> Worker WebhookProcessor -> RuntimeJudgementEngine -> SubmissionStatus/Event -> Submission -> Web SSE refresh`.

10. Manual process publishing sequence:
    - `Flow manager -> Web ProcessLibrary preview -> ProcessLibraryService preview parser -> Web create/update -> ProcessLibraryService -> RemoteProcess/ProcessTemplate versioning -> ToolRegistry/ToolVersion -> auto validation`.

### State Diagrams

- `BootstrapJob.status`:
  - queue pending, processing, recovery/reconciliation, auth pending, review, published/partial/failed/deleted.
- `Submission.status`:
  - `pending -> submitted -> approved/rejected/cancelled/failed`, plus `draft_saved`.
- Chat process state:
  - no active process, collecting, auth required, pending confirmation, executing, submitted, draft saved, rework, completed, failed, cancelled.
- Auth binding/session asset state:
  - active, stale, expired, revoked, pending challenge if delegated auth is shown.
- API upload job state:
  - created/queued/running/parsing/analyzing/validating/succeeded/failed.

### Notes for Drawing

- Do not draw `apps/api/src/worker.module.ts` as active; worker runtime is `apps/worker`.
- Connector creation should be represented through bootstrap center, not direct connector create API.
- LLM branches are optional/fallback paths in compat-engine and runtime agents.
- Adapter runtime is a registry/factory/strategy combination; delivery runtime is strategy plus fallback chain.
- Web never directly executes OA calls; it only calls API endpoints and reacts to polling/SSE.

# UML Source Reading Progress

## 2026-05-18

- Started a fresh UML-oriented source reading pass.
- Confirmed repository is a pnpm monorepo with `apps/api`, `apps/web`, `apps/worker`, and shared packages under `packages`.
- Created dedicated reading files instead of overwriting existing large `task_plan.md`, `findings.md`, and `progress.md`.
- Environment note: `rg` is unavailable; using standard shell tools.
- Read API, worker, and web entry points.
- Recorded that API is the HTTP runtime and Worker is the active queue-processing runtime; deprecated API-side `WorkerModule` should not appear as active runtime.
- Read global API infrastructure: Prisma service, auth guard, request auth resolver, and chat session/submission sync service.
- Read full Prisma schema and organized entities into UML-oriented clusters: tenant/user, bootstrap/IR, connector/auth/capability, process/draft/submission, chat/attachment, tool registry/MCP, API parsing/sync/webhook.
- Read high-impact API modules: auth/auth-binding, connector, bootstrap, process-library/tool-registry, assistant, submission/status, delivery-runtime, adapter-runtime.
- Captured active async chains: bootstrap queue and submit queue.
- Captured delivery strategy model: API/URL/Vision agents under `DeliveryOrchestratorService`.
- Read worker bootstrap/sync/webhook/runtime implementation and recorded queue processor responsibilities, bootstrap state transitions, runtime gate agents, watchdog recovery, and heartbeat dependency.
- Moved source reading to Phase 5: shared packages and cross-runtime domain contracts.
- Read shared packages: `shared-types`, `shared-schema`, `oa-adapters`, `compat-engine`, and `agent-kernel`.
- Captured shared status contracts, auth token format, adapter registry/factory model, OCL/FAL/capability/runtime judgement services, and LLM diagnostics infrastructure.
- Moved source reading to Phase 6: Web routes, API client, and UI-to-API workflows.
- Read Web auth/bootstrap/session infrastructure, main pages, admin pages, user workflow pages, and route helper utilities.
- Captured frontend-to-API workflows for OAuth login/logout, chat, attachments, delegated auth, bootstrap center, connectors, process library, submissions/SSE, restore conversation, and API upload.
- Completed consolidation with UML candidate diagram list, priority sequences, state diagrams, and drawing caveats.

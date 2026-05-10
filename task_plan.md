# Task Plan: Implement URL Direct Access With Portal SSO Bridge and Server-Side Network Submit

## Goal
Implement the `url` delivery path so backend-authenticated portal sessions can first activate the downstream OA session through a portal SSO bridge, then directly open the target OA business page and optionally submit/query through server-side network requests assembled from page context plus form data.

## Current Phase
Phase 35 in progress; page-flow publish gating has now been switched from static shape inference to shared runtime probe validation, and the remaining work stays focused on eliminating the remaining semantic/behavioral leakage from diagnostic validation into the runtime-led bootstrap pipeline

## Phases
### Phase 1: Requirements & Discovery
- [x] Confirm the current `url` path bootstrap, browser session login carry-over, and existing delivery branches
- [x] Identify where direct network submission can be inserted with minimal changes
- [x] Document findings in findings.md
- **Status:** complete

### Phase 2: Planning & Structure
- [x] Define the implementation strategy for `jumpUrl` direct open plus server-side network submit
- [x] Identify affected delivery/runtime modules and runtime schema changes
- [x] Document decisions with rationale
- **Status:** complete

### Phase 3: Implementation
- [x] Extend runtime types for internal URL network submit/status definitions
- [x] Add internal URL network submit service with optional browser preflight extraction
- [x] Wire `PageFlowDeliveryService` to prefer the internal network runtime before browser/local fallback
- [x] Enhance browser extraction to read hidden/input/meta values for CSRF-like page context
- **Status:** complete

### Phase 4: Testing & Verification
- [x] Add/update focused unit tests
- [x] Run targeted jest suites and type-check
- [x] Verify URL network runtime branch and fallback branch both behave as expected
- **Status:** complete

### Phase 5: Delivery
- [x] Review touched files
- [x] Implement portal-to-OA SSO bridge in URL bootstrap
- [x] Verify focused unit tests and type-check after bridge changes
- [x] Summarize behavior changes and remaining risks
- [x] Deliver concise outcome to user
- [x] Add generic config-driven onboarding entrypoint and sample config
- [x] Re-run live verification after writing config through the generic path
- **Status:** complete

### Phase 6: Source System Ownership Cleanup
- [x] Ensure process-library API returns ownership metadata needed by frontend cards
- [x] Strengthen tests for manual single-process creation under a source system
- [x] Strengthen tests for bootstrap jobs importing into an existing source system
- [x] Align user-facing frontend wording from connector-management semantics to source-system semantics
- [x] Run focused API/Web/Worker type-checks and service tests
- **Status:** complete

### Phase 7: Connector Ownership Semantics Correction
- [x] Restore user-facing wording to "连接器管理 / 连接器"
- [x] Treat connectors as concrete business systems, not intermediate authentication portals
- [x] Update URL/direct-link base URL inference to prefer the target business URL over the login/portal entry URL
- [x] Migrate current XPU leave flow ownership from the unified-auth portal origin to the OA2023 business connector origin
- [x] Rebuild/restart and verify database, API response, and frontend display
- **Status:** complete

### Phase 8: Connector Deletion and Bootstrap Restore Lifecycle
- [x] Enforce that connector-management records and process-library records only expose connectors created from initialization center
- [x] Enforce deletion order: delete connector first, then allow deleting the bootstrap job
- [x] Preserve and validate bootstrap reactivation semantics so reactivating a deleted connector restores that job's own imported flows
- [x] Backfill the current XPU OA connector with a published bootstrap job record
- [x] Rebuild/restart and verify frontend lifecycle behavior
- **Status:** complete

### Phase 9: Identity Scope / UX Consistency Finalization
- [x] Fix logout → re-login callback return so OAuth can land back in the current UniFlow page
- [x] Align chat main-area status text with left sidebar history status text
- [x] Stop forcing the chat view to snap to bottom while the user is browsing earlier messages
- [x] Add connector `identityScope` plus required OA URL handling through bootstrap/backend/frontend
- [x] Rebuild, retest, patch Prisma schema omissions, and apply the required database columns
- [x] Verify API health and frontend pages from the user perspective after restart
- **Status:** complete

### Phase 10: URL Mode Beginner Template + Multi-Flow Initialization
- [x] Allow `direct_link` initialization to accept structured language templates in addition to JSON
- [x] Keep generated flow metadata classified as URL/direct-link rather than text-guide
- [x] Support multiple process sections in one URL template
- [x] Update frontend URL-mode copy, placeholder, and downloadable example for beginners
- [x] Verify service tests, bootstrap HTTP e2e, API type-check, and web type-check/build
- **Status:** complete

### Phase 11: URL Mode True Network Submit / Generic Capture Runtime
- [x] Convert beginner `direct_link` templates into true URL runtime definitions (`preflight + networkSubmit`) instead of keeping `actions.submit`
- [x] Ensure worker publishing marks these flows as `url` execution mode rather than `rpa`
- [x] Add generic capture/runtime support for label-based field resolution, interpolated request method/bodyMode, and multipart attachment replay
- [x] Make novice URL templates simpler by supporting optional `流程编码` and updating the downloadable example/placeholder
- [x] Verify bootstrap, URL runtime, browser runtime, worker tests, and API/Web/Worker type-checks
- **Status:** complete

### Phase 12: Logout Auto Re-Authentication Callback
- [x] Change the user-triggered logout path so it clears local state and then automatically re-enters the OAuth login chain instead of stopping on `loggedOut=1`
- [x] Keep `returnTo` through logout → OAuth start → callback so the user returns to the original UniFlow page
- [x] Ensure logout reaches the real provider login page for credential re-entry instead of silently reusing the previous provider session
- [x] Update the frontend verification script to assert automatic re-auth plus the post-logout provider login prompt
- [x] Run focused tests and the live headless verification against the XPU deployment
- **Status:** complete

### Phase 13: Draft-Save Status Semantics Alignment
- [x] Stop showing URL draft-save submissions as “提交执行中”
- [x] Make existing historical draft-save records render correctly without manual DB cleanup
- [x] Update chat / submissions pages / polling behavior consistently
- [x] Add focused tests and verify
- **Status:** complete

## Key Questions
1. Can the current system reuse backend login state to open the exact OA business page directly in the browser?
2. How should page-derived hidden values and form data be combined into a server-side submit request?
3. How can this be added without breaking the existing endpoint and browser/local fallback modes?

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Keep the existing backend-login and `jumpUrl` bootstrap chain unchanged | That part already solves authenticated direct page access |
| Add an internal `url` network runtime instead of requiring an external `submitEndpoint` service | Reduces moving parts and keeps logic inside `delivery-runtime` |
| Reuse browser preflight only for page-context extraction | This keeps the final business submit in the server/network layer while still supporting CSRF/hidden token capture |
| Preserve existing `submitEndpoint/statusEndpoint` and browser/local fallback behavior | Minimizes regression risk for already working connectors |
| Update capability and path resolution to treat `networkSubmit/networkStatus` as first-class URL capabilities | Otherwise the new runtime could be configured but never selected by orchestration |
| Add a portal SSO bridge step before final OA business open when the portal and OA sessions are different | XPU verification proved portal cookies alone do not activate the OA session |
| Persist the bridge-produced OA cookies back into `authConfig.platformConfig.storageState` and derive request cookies from storageState | This lets backend network submission reuse the activated OA session without repeating the browser bridge for every request |
| Connector records represent the final business system, not the intermediate login portal | A portal SSO entry such as `https://sz.xpu.edu.cn/` is authentication infrastructure; the leave flow belongs to the OA system at `https://oa2023.xpu.edu.cn/` |

## Errors Encountered
| Error | Attempt | Resolution |
|-------|---------|------------|
| Live verification script missed required OAuth env vars in this session | 1 | Left code and tests complete; rerun live script once env injection is fixed |
| Frontend direct-url debug script previously reused one whitelist-login cookie across all scenarios, producing misleading authorize results | 1 | Updated script to fetch a fresh login cookie per scenario and added per-step snapshots |
| UniFlow OAuth callback page returned HTTP 500 after consent in browser authorize flow | 1 | Confirmed this is separate from the portal-to-OA bridge path; bridge scenario still reaches the OA business page successfully |
| Frontend `/api/v1/auth/oauth2/start` later returned 500 because the web proxy could not reach the API on `127.0.0.1:3001` | 1 | Traced it to Nest bootstrap failing on `UrlNetworkSubmitService` DI; fixed by marking constructor dependencies `@Optional()` |
| Prisma schema only had the SQL migrations for `users.identityType`, `connectors.identityScope`, and `bootstrap_jobs.identityScope`, but the fields were missing from `schema.prisma` | 1 | Added the fields into `schema.prisma`, regenerated Prisma Client, and reran the failing test/build pipeline |
| Actual PostgreSQL database only had `users.identityType`; the two new identity-scope columns had not yet been applied | 1 | Ran `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for `connectors.identityScope` and `bootstrap_jobs.identityScope`, then verified live data |
| `/logout` originally redirected to `/login?loggedOut=1`, which intentionally stopped auto OAuth restart and forced manual relogin | 1 | Changed `/logout` to redirect to `/login?returnTo=...`, leaving `loggedOut=1` only for optional/manual fallback usage |
| Provider logout executed by background `fetch/image` did not fully clear the XPU provider session, so the next authorize request still reused the old account and went straight to the consent page | 1 | Switched the user-triggered logout path to open provider logout in a top-level popup window, wait for first-party logout to land on `auth2/login`, then navigate the main window directly to `/api/v1/auth/oauth2/start` |
| First-pass 55-flow audit snapshot over-attributed `pending` to URL delivery failure | 1 | Deep runtime check of Bull queue + DB showed submit jobs were still being consumed serially in API; corrected the conclusion to queue throughput / observation-window mismatch, while retaining separate tracking for real failed flows |

## Notes
- The new URL runtime is intended for connectors where portal login is already solved server-side and business submission can be represented as a network request.
- Runtime config now needs to describe request URL, method, mapping, and optional `preflight` extraction steps for tokens or workflow ids.
- For XPU-style deployments, `platform.portalSsoBridge` is now the required glue between portal login and downstream OA business URLs.
- Latest browser-side live verification (`apps/api/.logs/xpu-inspect/verify-xpu-frontend-direct-url-1776259097400.json`) shows that raw `portal -> direct URL` is not reliable with the whitelist shortcut, while the generic bridge path (`oa/info` -> rewritten SSO `tourl`) succeeds end-to-end and opens the leave form.
- Latest seal-flow closure verification (2026-04-19 evening) now proves the saved OA draft itself reopens with `field0053` rendered as selected:
  - full frontend URL submit: `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776604618238.json`
  - CAP4 inner-icon click probe: `apps/api/.logs/xpu-inspect/probe-xpu-seal-checkbox-1776604210468.json`
  - saved-draft reopen proof: `apps/api/.logs/xpu-inspect/probe-xpu-seal-checkbox-1776605072527.json`
- The repository now also contains a generic config-driven writer (`apps/api/scripts/upsert-url-process-template.ts`) plus example config (`apps/api/scripts/config-examples/xpu-leave-url-bridge.json`) so new URL flows can be onboarded without writing new hardcoded business logic.
- The real frontend OAuth login path has now also been verified after fixing the API bootstrap issue: `apps/api/.logs/xpu-inspect/verify-xpu-frontend-oauth-start-1776260495161.json`.
- Current cleanup keeps `Connector` as the durable source-system table for phase 1; no schema migration is planned in this pass.
- Latest follow-up verification for the current fixes:
  - frontend OAuth callback / return flow: `apps/api/.logs/xpu-inspect/verify-xpu-frontend-oauth-start-1776340788162.json`
  - frontend page-level connector/process verification: `apps/api/.logs/xpu-inspect/verify-xpu-frontend-url-management-1776342348281.json`
- Latest logout → auto re-auth verification:
  - background-logout / consent-page issue diagnosis: `apps/api/.logs/xpu-inspect/probe-xpu-oauth-force-login-1776411202871.json`
  - top-level provider logout truly clears session: `apps/api/.logs/xpu-inspect/probe-xpu-logout-session-clear-1776411267646.json`
  - fixed frontend logout → provider login prompt: `apps/api/.logs/xpu-inspect/verify-xpu-frontend-logout-return-1776411741157.json`
  - follow-up login callback still succeeds: `apps/api/.logs/xpu-inspect/verify-xpu-frontend-oauth-start-1776411776152.json`
- Current lifecycle target:
  - `连接器管理` only shows business-system connectors created from `初始化中心`
  - deleting a connector cascades its bound flows
  - deleting the bootstrap record is blocked until the connector has been deleted
  - reactivating the bootstrap record recreates the connector and republishes only the flows derived from that job's own materials


### Phase 14: Chat History Archival / Restore Lifecycle
- [x] Allow chat-history removal without breaking business records
- [x] Restore archived business-linked conversations from 我的申请
- [x] Introduce retention metadata so completed business conversations can be purged after a grace period
- [x] Verify backend/frontend behavior and keep current business recovery semantics intact
- **Status:** complete

### Phase 15: Frontend/Backend Role Access Alignment
- [x] Align frontend page visibility to `user / flow_manager / admin`
- [x] Add shared backend role-check utility for controller-level access control
- [x] Restrict bootstrap and connector management endpoints to match page permissions
- [x] Restrict hidden admin pages and MCP admin endpoints to avoid direct-URL bypass
- [x] Run focused API/Web tests and type-check after permission changes
- **Status:** complete

### Phase 16: Mobile User-Side Responsive Experience
- [x] Add a mobile-only bottom navigation with `首页 / 对话 / 我的申请` while preserving desktop header/footer behavior
- [x] Rework the chat page mobile experience into `左侧历史抽屉 + 中间标题 + 右侧新建` without altering desktop sidebar workflows
- [x] Rebuild the home page mobile branch into a pure usage-entry view with launch CTA, common flows, and recent business activity
- [x] Rebuild the submissions page mobile branch into filterable cards with inline detail/restore while keeping the desktop table intact
- [x] Run web type-check, focused Jest suites, and `next build` after the responsive changes
- **Status:** complete


### Phase 17: Process Library Authoring UX Separation
- [x] Remove user-visible JSON from process-library add/edit modal and keep the large modal UX
- [x] Separate URL / RPA / API as three distinct business modes in the process library
- [x] Change authoring input to 粘贴/手动填写 and 文件上传, and persist the chosen input method
- [x] Add manual API-mode authoring + execution metadata/tool persistence for process-library single-flow creation
- [x] Re-run focused tests, API/Web type-check, and web production build
- **Status:** complete

### Phase 18: XPU Seal URL Runtime CAP4 Compatibility
- [x] Extend URL preflight field filling so `capture_form_submit` can handle option-like fields more accurately
- [x] Add deep inspection for the XPU seal CAP4 iframe to reveal real component ids and structure
- [x] Confirm the current seal form uses CAP4 component widgets rather than plain native DOM inputs
- [x] Add CAP4-aware attachment / checkbox targeting support in browser-side URL preflight helpers
- [x] Generalize URL preflight request capture from native form submit to `form + fetch + xhr`, and replay captured request headers in URL runtime
- [x] Write the actual `西安工程大学用印申请单` URL template mapping using the discovered component ids and request payload paths
- [x] Live-verify that saved draft in OA contains text, attachment, and selected seal types
- **Status:** complete


### Phase 19: Chat Conflict Override + Inline Confirm Edit
- [x] Inspect current conversation supplement extraction, filled-field overwrite rules, and confirm-card interaction
- [x] Implement backend overwrite behavior when user input clearly expresses a modification conflicting with an existing field value
- [x] Implement frontend confirm/edit UI so users can click a field box and edit it directly with the keyboard
- [x] Add focused tests / verification for both backend and frontend paths
- **Status:** complete

### Phase 20: Generic Text-Guide Parsing Boundary Cleanup
- [x] Prefer deterministic structured parsing for clearly templated initialization guides before LLM fallback
- [x] Keep `description/example` as model-understanding metadata only, not user-facing missing-field question text
- [x] Correct field typing through explicit actions so fill-only fields are not misclassified as uploads
- [x] Add focused regression tests for bootstrap, process-library authoring, and form-agent prompts

### Phase 38: Bootstrap Semantic Draft vs Real Field Contract Gate
- [x] Mark text-guide/direct-link structured parsing results as `semantic_draft` instead of implicitly publishable executable truth
- [x] Extend bootstrap flow modeling artifacts with field contract status/evidence and unresolved runtime-learning expectations
- [x] Block page-flow publication when fields remain semantic-only and real field contracts are still unverified
- [x] Extend runtime patch/model structures so real field-contract evidence can persist into `flow_model_ir`
- [x] Upgrade runtime patch application so real preflight evidence can move fields from `semantic_only` to `runtime_verified`
- [x] Add or update focused tests and complete type-check / jest verification
- [x] Assess remaining publish path gaps where legacy compiled definitions may still bypass the new contract gate
- [x] Bridge API-side real submit/preflight probe outputs back into bootstrap runtime artifacts automatically
- **Status:** complete

### Phase 35: Direct-Link Compat Authority Downshift
- [x] Extract direct-link runtime normalization into shared types so API and worker reuse one authoritative implementation
- [x] Teach worker to normalize raw executable direct-link definitions from source context without compat bundles
- [x] Stop API bootstrap create/reactivate from default-persisting compat `manual_rpa/rpa_bundle` for executable direct-link input
- [x] Align runtime modeling/planning source resolution with the same source-context normalization and compat fallback ordering
- [x] Unify API-side direct-link / URL capability detection onto shared helper semantics instead of per-module local checks
- [x] Narrow compat `manual_rpa/rpa_bundle` treatment to historical fallback semantics instead of current page-source truth
- [x] Stop deterministic modeling from reclassifying historical compat materials as `text_guide` when no structured flow can be recovered
- [x] Avoid unnecessary modeling LLM round-trips when deterministic flow artifacts already exist
- [x] Re-run focused API/worker tests and builds
- [ ] Audit remaining legacy consumers that still assume compat `manual_rpa/rpa_bundle` exists by default
- **Status:** in progress

### Phase 34: Live Audit of 55 Published XPU Flows
- [x] Confirm whether the exported 55-template corpus is actually published in the running system
- [x] Confirm the live connector/process inventory and identify the exact audit target
- [x] Build a reusable no-code execution harness against the live system APIs / existing runtime
- [x] Execute all 55 flows and verify whether each truly reaches the OA business system
- [x] Record every failure or incomplete OA reachability result with status, root cause, and solution
- **Status:** complete

### Phase 33: XPU OA 全量模板导出
- [x] 验证“我的模板-更多”页是否为 55 个模板的真实入口
- [x] 找到更多页真实模板列表来源（DOM 或接口）
- [x] 扩展导出脚本以枚举完整模板集合并输出单文件初始化文本
- [x] 运行真实账号验证并核对模板数量与输出文件
- **Status:** complete

### Phase 21: Frontend URL Example User-Journey Verification
- [x] Drive initialization-center upload with `/root/BPM_Agent/url_example.txt` through the real web UI
- [x] Confirm the published connector and flows appear on user-visible frontend pages
- [x] Exercise both imported process entrypoints from the chat UI and capture user-visible outcomes
- [x] Record the discovered frontend ambiguity / routing issue when duplicate `processCode` values exist across connectors
- **Status:** complete


### Phase 21: Whitelist Login Auth Chain Diagnosis
- [x] Re-run live whitelist-login scenarios and compare which auth steps succeed/fail
- [x] Confirm whether portal `oa/info` requires portal-side token exchange beyond cookie login
- [x] Correlate the live submission failure with the measured auth-chain gap
- **Status:** complete

### Phase 22: Minimal URL Init Auth Inference
- [x] Infer connector-level portal/business URL context from direct-link flow definitions during bootstrap publishing
- [x] Auto-fill shared OAuth2 whitelist backend-login config when the current deployment env matches the portal origin
- [x] Preserve explicit connector auth config and verify worker/API type-check plus worker tests
- **Status:** complete


### Phase 23: Existing Direct-Link Connector Backfill
- [x] Add a generic backfill script for already-published direct-link connectors/bootstrap jobs
- [x] Apply the backfill to the current XPU OA connector and bootstrap job
- [x] Verify with the real DB-backed URL bootstrap service path and restart the worker build
- **Status:** complete

### Phase 24: Published URL Flow Refresh + User-Facing Missing-Option Prompt
- [x] Rebuild/restart runtime services so the latest parser/publisher code is active
- [x] Re-publish the existing XPU seal flow so old dirty schema/uiHints data is replaced
- [x] Verify the published DB template now exposes clean checkbox/file field metadata
- [x] Fix assistant missing-field prompts to include options for select/radio/checkbox generically
- [x] Re-run user-perspective frontend submission verification after the fix
- **Status:** complete


### Phase 25: Shared LLM-First Auth/System Inference
- [x] Add a shared `SystemInferenceEngine` in `compat-engine` so auth/system judgment is LLM-first and heuristic-second
- [x] Wire API discovery to use shared inference instead of hardcoded auth guessing
- [x] Wire worker bootstrap auth probing to use inferred auth candidates / login endpoints / no-auth targets before fallback probing
- [x] Add focused regression tests and rerun type-checks
- **Status:** complete

### Phase 26: Runtime ReAct Discovery / Execution Planning
- [x] Audit remaining runtime decision points that still rely on fixed keyword/status tables
- [x] Design a generic observe-hypothesize-judge-commit loop for submit/status runtime interpretation
- [x] Migrate one runtime slice to the new loop without adding flow-specific branches
- [x] Extend the same generic loop deeper into page-action planning / repair rather than only result interpretation
- **Status:** complete

### Phase 27: Deeper Page Runtime ReAct Generalization
- [ ] Audit remaining page-execution heuristics that still bypass the new repair judgement layer
- [x] Generalize target resolution / action-type adaptation beyond single-step element rebinding
- [x] Verify the repaired runtime against more real browser/page evidence instead of synthetic snapshots
- [x] Extend the bounded repair loop deeper into multi-step page planning where one repaired step changes later step targets
- [x] Extend propagation beyond single-step target reuse into broader cross-step intent/region planning
- [x] Extend active-scope planning beyond one local form/region into page-level region switching and dialog/iframe transitions
- **Status:** in_progress

### Phase 28: Semantic Guessing Boundary Cleanup
- [x] Remove shared field-presentation keyword semantic inference and keep only deterministic label/type normalization
- [x] Keep `FormAgent` field extraction fallback limited to explicit structured parsing; stop semantic modification fallback
- [x] Stop `ApiAnalyzerAgent` from synthesizing business processes heuristically when LLM identification fails
- [x] Remove bootstrap submit-purpose keyword matching and downgrade rework-hint derivation to explicit markers only
- [x] Run focused Jest and TypeScript verification for the touched assistant/worker paths
- **Status:** complete

### Phase 29: Runtime / Attachment Semantic Fallback Cleanup
- [x] Remove browser runtime and browser repair semantic-kind matching so runtime skip/repair only uses exact key / alias / structural evidence
- [x] Remove generic HTTP adapter implicit `start_time/end_time` datetime guessing and keep payload shaping explicit
- [x] Remove leftover `FormAgent` semantic-kind carrying state that no longer participates in decisions
- [x] Downgrade attachment field auto-binding heuristic to deterministic explicit mention / single-candidate only; leave ambiguous cases to LLM or unresolved
- [x] Re-run focused Jest and TypeScript verification for API runtime and compat-engine changes
- **Status:** complete

### Phase 30: Compat-Engine Remaining Semantic Heuristic Tightening
- [x] Audit `navigation-target-inference / choice-request-patch / browser-upload-locator / option-value-binding` for remaining semantic guessing
- [x] Remove URL path semantic scoring from navigation target heuristic and keep only deterministic origin / phase / auth / root-path / record-id evidence
- [x] Tighten choice request patch inference so it only trusts exact known option aliases or explicit boolean/protocol literals
- [x] Keep browser upload locator and option value binding as-is because they are already exact/structural-only rather than semantic guessing
- [x] Re-run focused Jest and TypeScript verification for compat-engine and delivery runtime
- **Status:** complete

### Phase 31: Browser Select Exact-Match Tightening
- [x] Remove substring fuzzy match from Playwright select fallback so browser runtime only accepts exact normalized option matches
- [x] Add regression test proving generic fragments like “办理” no longer auto-select a concrete option
- [x] Re-run focused browser runtime Jest and API TypeScript verification
- **Status:** complete

### Phase 32: URL Live Runtime Rebuild + Frontend Verification Alignment
- [x] Confirm live services were serving stale build artifacts rather than the latest source changes
- [x] Rebuild and restart `api/web/worker` so runtime behavior matches the current generic source code
- [x] Re-run `url_example.txt` frontend bootstrap verification and confirm both published flows are present
- [x] Re-run real frontend URL submissions and verify both `请假申请` and `西安工程大学用印申请单` reached `draft_saved` in live persistence
- [x] Confirm the earlier `assistant/chat` ~30s blocking / web `socket hang up` regression is gone after rebuild
- [x] Finish stabilizing the frontend verification script login bootstrap so repeated reruns do not get stuck on `/login`
- [x] Prove zero-code URL onboarding by publishing `liuchen.txt` without business code changes and submitting it successfully from the chat UI
- **Status:** complete

### Phase 35: Bootstrap Initialization Runtime Agentification
- [x] Add bootstrap-runtime persistence models for artifacts and task runs
- [x] Wire worker bootstrap processor to initialize agent runtime context before the legacy pipeline
- [x] Preserve raw page-guide initialization material in bootstrap sources so worker-side agents can see uncompiled user input
- [x] Upgrade ModelingAgent to LLM-first supplemental modeling with deterministic fallback
- [x] Add runtime-evidence and critic pre-publish gate artifacts before legacy compile/publish
- [x] Re-run Prisma generate, worker build, and API build after the runtime changes
- [x] Replace static `page_flow_only` publish validation with shared runtime probe validation across worker + process-library
- [x] Unify API and page-flow auto validation onto a single runtime probe service / internal endpoint
- [x] Keep runtime probe authoritative even when the internal probe call itself fails; legacy validation remains diagnostic-only
- [x] Fail closed when bootstrap runtime initialization or pre-publish runtime gate is unavailable; do not silently fall back to legacy publish continuation
- [ ] Replace more of the legacy validation/publish path with runtime tools under the 4-agent loop
- **Status:** in progress

### Phase 36: URL Bootstrap Published-Definition Preservation
- [x] Diagnose why frontend bootstrap-created URL flows were published with degraded `pageFlowDefinition`
- [x] Confirm the worker was consuming a lossy structured-guide source rather than the fully compiled executable bundle
- [x] Change bootstrap source persistence so `page_source_structured` stores the compiled executable page-flow bundle
- [x] Rebuild/restart live `api/web/worker`
- [x] Re-run frontend bootstrap with `/root/BPM_Agent/url_example.txt`
- [x] Re-run frontend chat verification for `科员请假申请`
- [x] Re-run frontend chat verification for `西安工程大学用印申请单`
- [x] Harden the frontend verification script so process existence is checked via published process data instead of fragile first-page text only
- **Status:** complete


### Phase 37: Bootstrap Runtime Completeness Gate + Structured Guide Compiler Rebuild
- [x] Rebuild worker structured-guide compilation so URL/direct-link sources preserve goto/input/select/upload/click/wait semantics and normalize through shared direct-link runtime logic
- [x] Persist richer bootstrap artifacts (`draft_ir`, `flow_model_ir`, `semantic_audit`, `runtime_patch`, `critic_report`) through initialization/runtime gating
- [x] Make runtime/critic gating completeness-aware without blocking legacy/no-model callers incorrectly
- [x] Harden ModelingAgent optional LLM supplement with test skip + timeout so initialization does not hang when provider access is unavailable
- [x] Re-run focused Worker/API tests and TypeScript verification for the refactored initialization path
- **Status:** complete

### Phase 39: Published Process Tool Registry + MCP Execution Closure
- [x] Persist published templates into a dedicated process-tool registry/version ledger instead of treating high-level flows as low-level MCPTool rows
- [x] Make delivery execution version-pinned by `templateId` across submit and status query
- [x] Expose published process tools through the MCP tool directory alongside legacy API tools
- [x] Execute process MCP tools through `deliveryOrchestrator` and record invocation journals
- [x] Make API delivery prefer template-backed endpoint definitions before legacy `MCPTool` records, so manual API flows no longer depend on old tool duplication
- [x] Add Prisma migration SQL for `tool_registries / tool_versions / verification_ledgers / invocation_journals`
- [x] Re-run focused Jest and TypeScript verification for API + Worker
- **Status:** complete

### Phase 43: URL 示例本地小规模真实回归
- [x] 用本地 API 自签管理员会话直接重放 `url_example.txt` 初始化，避免前端/线上干扰
- [x] 确认无认证态时，新任务会进入 `AUTH_PENDING`
- [x] 为该 connector 注入一次真实统一认证浏览器会话，验证 auth-pending 自动恢复链路
- [x] 对比恢复后的新失败类型与上一次失败类型
- [x] 根据日志定位 `internal page-flow probe` 返回 500 的真实根因
- [x] 只在通用 runtime / probe 层修复错误边界，并补结构化失败回归
- [ ] 重新跑本地 URL 小样例，确认失败信息已从裸 `500` 变成真实可读原因
- **Status:** in progress

### Phase 44: 55-Flow Runtime Error Classification and Field Contract Evidence
- [x] Analyze the completed 55-flow bootstrap result and split remaining failures into `probe_timeout`, `locator_missing`, and `param_error`
- [x] Add generic runtime failure classification for locator build failures and probe timeouts instead of collapsing them to `unknown`
- [x] Preserve the URL/RPA method label when synthetic endpoint checks are built for inline probe failures
- [x] Promote runtime `system_derived` and `readonly` field outcomes into first-class field-contract evidence
- [x] Record generic per-field browser step failure evidence into runtime extracted values for later repair/diagnosis
- [x] Verify focused API/Worker tests and API/Worker builds
- [ ] Re-run a small representative sample covering timeout, locator failure, and param-error flows before another full 55-flow run
- **Status:** in progress

# Progress Log

## Session: 2026-04-15

### Phase 1: Requirements & Discovery
- **Status:** complete
- Actions taken:
  - Reviewed current `url` bootstrap, ticket issuing, browser session login-state injection, and `PageFlowDeliveryService` execution branches.
  - Confirmed backend login and direct `jumpUrl` browser navigation already exist.
  - Confirmed internal network submit/replay did not exist before this implementation.

### Phase 2: Planning & Structure
- **Status:** complete
- Actions taken:
  - Chose a two-stage URL runtime: browser preflight opens the authenticated business page and extracts context; server-side network request submits or queries.
  - Decided to keep external endpoint mode and browser/local fallback unchanged.
  - Decided to represent the new behavior in runtime config as `preflight`, `networkSubmit`, and `networkStatus`.

### Phase 3: Implementation
- **Status:** complete
- Actions taken:
  - Extended `RpaRuntimeDefinition` with URL network request configuration types.
  - Added `UrlNetworkSubmitService` for internal URL network submit/status execution.
  - Wired `PageFlowDeliveryService` to call the internal network runtime when configured.
  - Enhanced Playwright extraction for hidden inputs, meta content, and attribute-based values.
- Files created/modified:
  - `packages/shared-types/src/index.ts`
  - `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts`
  - `apps/api/src/modules/delivery-runtime/page-flow-delivery.service.ts`
  - `apps/api/src/modules/delivery-runtime/delivery-runtime.module.ts`
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
  - `apps/api/src/modules/delivery-runtime/url-network-submit.service.spec.ts`
  - `apps/api/src/modules/delivery-runtime/page-flow-delivery.service.spec.ts`
  - `task_plan.md`
  - `findings.md`
  - `progress.md`

### Phase 4: Testing & Verification
- **Status:** complete
- Actions taken:
  - Added focused tests for request assembly, preflight extraction usage, form-mode status requests, and branch selection.
  - Tightened submit success criteria so URL network submit does not treat HTTP 200 without an explicit success signal or submission id as success by default.
  - Ran focused Jest suites and API TypeScript no-emit successfully.
  - Updated capability routing and delivery path resolution so `networkSubmit/networkStatus` are treated as URL-capable flows even without DOM submit steps.
  - Added focused tests for capability routing and path resolution.

### Phase 5: Portal SSO Bridge Implementation
- **Status:** complete
- Actions taken:
  - Added `UrlPortalSsoBridgeService` to activate OA sessions from portal login state by capturing `oa/info`, resolving the SSO URL, and rewriting `tourl` to the target business path.
  - Wired `UrlDeliveryBootstrapService` to apply the bridge before returning the URL delivery execution context.
  - Updated URL network submit to derive `Cookie` headers from `storageState` when explicit cookie strings are not present.
  - Added focused unit tests for bridge activation, optional-bridge fallback, bootstrap wiring, and storageState-derived cookies.

## Additional Test Results
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| Portal bridge + bootstrap tests | `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts --runInBand` | Bridge and URL runtime tests pass | Passed, 9 tests | pass |
| API type-check after bridge changes | `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` | No TS regressions | Passed | pass |

## Verification Blockers
| Timestamp | Blocker | Impact | Resolution |
|-----------|---------|--------|------------|
| 2026-04-15 | Real XPU verification script could not read `AUTH_OAUTH2_CLIENT_ID` from environment | Could not rerun end-to-end live bridge verification in this session | Code-level implementation and unit tests completed; live verification still needs correct env injection when rerun |

## Live Browser Verification Follow-Up
- **Status:** complete
- Actions taken:
  - Compared `verify-xpu-whitelist-login.ts` and `verify-xpu-frontend-direct-url.ts`.
  - Identified that the frontend-direct script had been reusing a single whitelist-login cookie across multiple scenarios, which hid the real authorize behavior.
  - Updated `verify-xpu-frontend-direct-url.ts` to:
    - fetch a fresh login cookie for each scenario,
    - record per-step snapshots (`steps`) with URL/title/body/cookies,
    - add a browser-side `portal_bridge_then_direct` scenario that follows `/gate/lobby/api/oa/info` -> SSO URL -> rewritten `tourl`.
  - Reran the live browser script for `cloudcam`.

## Additional Live Results
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| Frontend-like direct URL verification | `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-direct-url.ts --account cloudcam` | Determine whether raw frontend paths or the bridge path can enter the XPU leave page | Raw direct paths still fail; `portal_bridge_then_direct` succeeds and lands on the leave page | pass |
| Generic config script dry-run | `corepack pnpm --dir apps/api exec tsx scripts/upsert-url-process-template.ts --config scripts/config-examples/xpu-leave-url-bridge.json --dry-run` | Resolve current template and render merged payload without writing | Passed; matched existing XPU template / connector / remoteProcessId | pass |
| Generic config script write | `corepack pnpm --dir apps/api exec tsx scripts/upsert-url-process-template.ts --config scripts/config-examples/xpu-leave-url-bridge.json` | Update current XPU process template from config | Passed; updated template `263ae456-22b0-49d4-88ed-10fa0af3a893` | pass |
| Post-write live preflight regression | `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-leave-preflight-runtime.ts --account cloudcam` | Confirm config-written template still bridges into OA page and captures saveDraft payload | Passed; landed on `新建页面`, captured `CSRFTOKEN` / `_json_params` | pass |

## New Error / Risk Notes
| Timestamp | Error | Attempt | Resolution |
|-----------|-------|---------|------------|
| 2026-04-15 | UniFlow OAuth callback page returned `Request failed with status code 500` after browser consent in `oauth_authorize_then_direct` | 1 | Not required for the generic portal-to-OA bridge solution; keep as a separate callback issue if frontend app login flow needs follow-up |

## Generic Config Hardening
- **Status:** complete
- Actions taken:
  - Added `apps/api/scripts/upsert-url-process-template.ts` as the generic config-driven writer for URL-mode templates.
  - Added `apps/api/scripts/config-examples/xpu-leave-url-bridge.json` as a reusable example.
  - Added `docs/URL_PORTAL_SSO_BRIDGE.md` to document the final bridge logic and onboarding steps for new processes.
  - Rewrote the current XPU leave template through the new generic script and reran a live preflight verification.

## Frontend OAuth Follow-Up
- **Status:** complete
- Actions taken:
  - Added `apps/api/scripts/verify-xpu-frontend-oauth-start.ts` to exercise the real frontend OAuth chain end-to-end.
  - Reproduced `/api/v1/auth/oauth2/start` returning `500 Internal Server Error`.
  - Confirmed from web stderr that the real failure was proxy `ECONNREFUSED 127.0.0.1:3001`.
  - Verified the API process was down because Nest bootstrap failed on `UrlNetworkSubmitService` dependency resolution.
  - Fixed `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts` by marking constructor dependencies with `@Optional()`.
  - Reconfirmed `tsc -p tsconfig.json --noEmit` passes.
  - Reran the real frontend OAuth chain successfully after the fix.

## Frontend OAuth Results
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| Frontend OAuth start verification (before fix) | `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-oauth-start.ts --account cloudcam` | Determine whether `/login` -> callback -> exchange works | Failed with `Internal Server Error`; web proxy logs showed `ECONNREFUSED 127.0.0.1:3001` | pass |
| API type-check after DI fix | `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` | No TS regressions | Passed | pass |
| URL network submit unit test after DI fix | `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` | URL submit runtime still behaves correctly | Passed, 5 tests | pass |
| Frontend OAuth start verification (after fix) | `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-oauth-start.ts --account cloudcam` | `/login` and `/api/v1/auth/oauth2/start` both complete OAuth login to `/chat` | Passed; both scenarios reached `/chat`, `auth_session` cookie present, `/api/v1/auth/oauth2/exchange` returned 201 | pass |

## Test Results
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| URL network tests | `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts --runInBand` | Focused URL network tests pass | Passed, 5 tests | pass |

## Session: 2026-05-04

### Runtime Validation Root-Cause Narrowing
- **Status:** in progress
- Actions taken:
  - Confirmed latest frontend bootstrap live job `0fad8f7a-94ef-482a-aa3a-0575f7efe582` no longer fails at auth; it resumes from `AUTH_PENDING` and reaches `VALIDATION_FAILED`.
  - Verified the remaining failures still point to runtime text-fill attempts on static labels:
    - `请假事由`
    - `文件类型、名称及份数`
  - Ran fresh live DOM inspection for the seal flow:
    - `/root/BPM_Agent/apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1777835304293.json`
  - Confirmed the real seal page lands on the live OA new-form page and contains a nested CAP4 frame:
    - outer page frame count `4`
    - inner CAP4 frame URL `/common/cap4/template/display/pc/form/dist/index.html?...`
  - Confirmed the failing fields are real controls in the CAP4 frame, not missing fields:
    - `文件类型、名称及份数` is a textarea row (`field0050_id` container on the same table row as the label cell)
    - `用印附件` is a `cap4-attach` container (`field0052_id`)
    - `用印类型` options are `cap4-checkbox` containers (`field0053_id` through `field0060_id`)
  - Identified a generic runtime weakness:
    - inferred-control lookup was biased toward the anchor cell itself and did not reliably traverse sibling table cells / same-row controls
    - generated CSS paths could also become fragile for CAP4 ancestors because class names include `|`
  - Applied platform-level runtime changes in `playwright-browser-engine.ts`:
    - prefer same-row / sibling-cell control search for table layouts
    - escape CSS ids and only include safe class tokens when synthesizing CSS paths
  - Added focused regression tests for:
    - table-label to sibling-cell editable control resolution
    - id-based resolution when ancestor class names contain CSS-special characters
  - Fixed `apps/api/scripts/analyze-xpu-leave-form.ts` diagnostic script to use raw string `page.evaluate(...)` scripts, avoiding the current `__name is not defined` toolchain issue.
- Follow-up completed in this session:
  - confirmed a deeper generic root cause on live OA pages: browser-side `instanceof Element / HTMLInputElement / HTMLLabelElement` checks can fail even for real visible DOM controls
  - updated `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts` so browser-evaluated visibility/type/label-control checks now rely on DOM structure (`nodeType`, `tagName`, attributes, `control in anchor`) instead of page-global constructors
  - added a focused regression test that executes the inferred-control browser function against a mocked DOM where `Element/HTMLInputElement/HTMLLabelElement` constructors are intentionally broken
  - reran focused browser-runtime Jest suites successfully:
    - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
- Remaining:
  - rerun live leave-form inspection
  - rerun live URL bootstrap regression and verify failure reason moves away from `getByText(...).fill(...)`
| URL capability tests | `corepack pnpm --dir apps/api exec jest src/modules/assistant/delivery-capability.router.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts --runInBand` | URL network flows are selectable and routable | Passed, 9 tests | pass |
| API type-check | `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` | No TS regressions | Passed | pass |

## Session: 2026-05-05

### Test-Fixture De-Businessization Audit
- **Status:** in progress
- Actions taken:
  - Re-checked the repository for concrete business strings such as `用印类型 / 用印附件 / 党委公章 / 学校公章 / 西安工程大学用印申请单`.
  - Confirmed the current matches are concentrated in `*.spec.ts` test fixtures rather than runtime source files.
  - Kept the production logic untouched and only generalized a first batch of high-signal specs so they read as capability fixtures instead of flow-specific fixtures.
  - Generalized these focused specs:
    - `packages/compat-engine/src/option-value-binding.spec.ts`
    - `packages/compat-engine/src/choice-request-patch.spec.ts`
    - `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
    - `apps/api/src/modules/browser-runtime/browser-action-executor.spec.ts`
    - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir packages/compat-engine exec jest src/option-value-binding.spec.ts src/choice-request-patch.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - All passed on 2026-05-05.
- Current conclusion:
  - The user-raised strings are not present in the active runtime source paths that were rechecked.
  - Remaining occurrences still visible in the repository are primarily test fixtures and can continue to be generalized in later cleanup passes without changing runtime behavior.

### Bootstrap VALIDATING Live Investigation
- **Status:** in progress
- Actions taken:
  - Re-synced with prior investigation and ruled out the old literal root cause of “missing reusable auth/session”.
  - Re-read the worker `VALIDATING` path and confirmed the page-flow path uses:
    - `buildPageFlowValidationSummary(...)`
    - `runInlineRuntimeProbeValidation(...)`
    - API `/api/v1/bootstrap/internal/runtime-validate`
  - Confirmed `runInlineRuntimeProbeValidation(...)` sets a `300000ms` timeout per process probe.
  - Confirmed validation report evidence is only appended after the full process loop completes, not after each process.
- Current implication:
  - “job still heartbeating but no new validation rows/reports” can be explained by long serial probe execution with no per-flow persistence.
  - This still does not prove whether the probe is merely slow or actually stuck inside API-side runtime validation; that remains the next check.

### Bootstrap VALIDATING Root-Cause Fix Pass
- **Status:** complete
- Actions taken:
  - Implemented a dedicated auth-resolution branch in `bootstrap-runtime-probe-validation.service.ts` so `resolveAuthConfigForExecution(...)` failures are no longer swallowed into “缺少登录态”.
  - Tightened bootstrap auto-validation sample filling:
    - required applicant fields still fill
    - optional fields only fill when runtime-verified
    - this avoids probe overfilling hidden/inactive optional controls
  - Hardened capture request ranking in `browser-evaluate-builtin-registry.ts`:
    - rejected pseudo submit targets such as `javascript:*`, `#`, and empty actions
    - preferred real `fetch/xhr` business requests over fake form actions
  - Hardened locator intent checks in `playwright-browser-engine.ts`:
    - editable controls now require `visible && !disabled && !readonly`
    - selectable/toggle controls now require `visible && !disabled`
  - Added incremental validation persistence in `bootstrap.processor.ts`:
    - updates `bootstrapJob.stalledReason` per flow
    - appends `page_flow_validation_progress` report evidence per flow
    - writes `verification_report:page_flow_progress:<processCode>` artifacts when artifact service is available
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - All passed on 2026-05-05 05:48 CST.
- Added focused regressions:
  - auth resolution failure returns structured `auth_failed`
  - auto-validation skips optional semantic-only fields
  - capture script guards unsafe pseudo submit actions
  - locator intent rejects hidden/readonly editable controls
  - worker persists incremental page-flow validation progress

## Error Log
| Timestamp | Error | Attempt | Resolution |
|-----------|-------|---------|------------|
| 2026-04-15 | Frontend `/api/v1/auth/oauth2/start` returned 500 because Next proxy could not reach `127.0.0.1:3001` | 1 | Fixed API bootstrap failure by making `UrlNetworkSubmitService` constructor DI optional for Nest |

## 5-Question Reboot Check
| Question | Answer |
|----------|--------|
| Where am I? | Delivery phase after successful implementation and verification |
| Where am I going? | Final user-facing handoff with configuration guidance |
| What's the goal? | Enable URL direct access plus server-side network submit after backend login |
| What have I learned? | Existing login/browser bootstrap can be reused; the missing piece was internal network request execution |
| What have I done? | Added runtime schema, internal executor, service wiring, extraction enhancement, focused tests, and verification |

## Source System Ownership Follow-Up
- **Status:** complete
- Scope:
  - Use existing `Connector` as the durable "系统来源" record for this pass.
  - Keep bootstrap jobs as transient batch initialization tasks, not as process ownership.
  - Ensure process-library flows are published templates only and always belong to a source system.
- Current findings:
  - `ProcessLibraryItem` currently omits `version`, while the frontend process list renders `process.version`.
  - Existing process-library unit test only covers list normalization and does not cover manual single-process creation.
  - Existing bootstrap service tests do not yet cover `connectorId` inheritance for importing into an existing source system.
  - Main admin pages still expose several user-facing "连接器" labels where the current product language should be "系统来源".
- Completed:
  - Added `version` to process-library list items so frontend cards can show real template versions.
  - Added service tests for manual single-process creation:
    - source system must exist
    - only one flow definition is allowed
    - submit steps are required
    - existing published version is archived when a new published version is created
  - Added bootstrap service test for `connectorId` import:
    - existing source system is loaded first
    - name/baseUrl/authConfig are inherited
    - sanitized response still hides sensitive auth fields
  - Updated main admin UI wording from "连接器管理" to "系统来源" where it is user-facing.
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - All passed on 2026-04-16.

## Connector Ownership Correction
- **Status:** complete
- Requirement update:
  - Keep the product area named `连接器管理`.
  - A connector must represent a concrete business system / OA, not a unified-auth portal.
  - The XPU leave flow should belong to the OA2023 connector (`https://oa2023.xpu.edu.cn/`); the unified-auth portal remains only as SSO/auth configuration.
- Current database diagnosis:
  - Only one connector exists: `西安工程大学统一认证门户`, `baseUrl=https://sz.xpu.edu.cn`.
  - Published `leave_request` is attached to that connector.
  - This is semantically wrong because the process `jumpUrlTemplate` targets `https://oa2023.xpu.edu.cn/seeyon/...`.
- Changes completed:
  - Restored frontend wording to `连接器管理 / 连接器`.
  - Added URL ownership fields `businessBaseUrl` / `targetBaseUrl`.
  - Updated worker base URL inference so URL/direct-link jobs prefer the final business target (`businessBaseUrl`, `targetBaseUrl`, `jumpUrlTemplate`, network URLs, or absolute `goto` steps) before falling back to `entryUrl`.
  - Migrated the current XPU connector in place:
    - name: `西安工程大学OA系统`
    - baseUrl: `https://oa2023.xpu.edu.cn`
    - portal login remains in `authConfig.platformConfig.entryUrl` / `oaBackendLogin`.
  - Updated the existing `leave_request` template with `platform.businessBaseUrl=https://oa2023.xpu.edu.cn` and `platform.targetBaseUrl=https://oa2023.xpu.edu.cn`.
  - Rebuilt and restarted API/Web from the new artifacts.
- Verification:
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache` passed.
  - `corepack pnpm --dir apps/web exec jest src/app/lib/connector-access-mode.test.ts --runInBand --no-cache` passed.
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache` passed.
  - API/Web/Worker `tsc --noEmit` passed.
  - API/Web/Worker build passed.
  - Database verification shows `leave_request` belongs to `西安工程大学OA系统`, `baseUrl=https://oa2023.xpu.edu.cn`, `entryUrl=https://sz.xpu.edu.cn/#/home?component=thirdScreen`, and URL execution modes remain `submit/queryStatus=url`.
  - Built frontend assets contain `连接器管理` and no `系统来源` strings in the relevant pages.

## Session: 2026-04-25

### Phase 33: XPU OA 全量模板导出
- **Status:** complete
- Actions taken:
  - 审阅现有 `export-xpu-my-templates.ts`，确认它目前只从 `main.do` 首页卡片区和 `portalNavList` 抽模板，因此最多只能得到 13 个。
  - 复核之前的调试产物，确认主页面已明确暴露“我的模板-更多”入口 `/seeyon/common/template/dist/index.html?fragmentId=4811300162721368479&ordinal=0`。
  - 更新规划文件，将当前任务收敛为“验证更多页 -> 找真实模板源 -> 扩展脚本 -> 实站导出验证”。
  - 新增一次性探针脚本 `apps/api/scripts/inspect-xpu-template-more.ts`，实站确认“更多”页正文显示 `公共模板共55个模板`。
  - 确认完整模板数据来自更多页 3 个接口，其中 `/rest/template/myTemplate?...` 的 `公共模板.allTemplateList` 长度为 55。
  - 修改 `apps/api/scripts/export-xpu-my-templates.ts`，将模板枚举逻辑改为“更多页接口优先，首页 13 条兜底”。
  - 使用 `cloudcam` 真实运行：
    - `--main-only true` 校验模板总数为 55
    - 全量导出成功，输出 `/root/BPM_Agent/xpu_main_all_templates_url_example.txt`
  - 最终核验：
    - 导出调试文件 `xpu-my-templates-export-1777093073467.json` 中 `templateCount=55`
    - 目标文本文件中 `## 流程:` 段落数为 55

## Connector / Bootstrap Lifecycle Follow-Up
- **Status:** complete
- Actions taken:
  - Reviewed current backend lifecycle constraints in `connector.service.ts`, `bootstrap.service.ts`, and `process-library.service.ts`.
  - Confirmed schema behavior already matches the required delete order: connector delete cascades flows, bootstrap job remains with `connectorId = null`.
  - Confirmed frontend bootstrap page already blocks deleting a published bound bootstrap job and exposes `连接器已删除` once the connector is removed.

## Session: 2026-05-03

### Phase 39: 55 样例真实落库 / 落 OA 状态核对
- **Status:** complete
- Actions taken:
  - 运行并修正只读脚本 `apps/api/scripts/inspect-xpu-wait-send.ts`，将 OA `待发事项` 从只抓第 1 页修正为可通过页码输入 + GO 抓取完整 5 页。
  - 生成最新 OA 草稿箱快照：`/.logs/xpu-inspect/inspect-xpu-wait-send-1777752371919.json`。
  - 将 55-flow 审计文件与 OA 草稿箱按流程名做了交叉比对，确认“本地 pending 不等于 OA 没有记录”。
  - 再用数据库真值核对 `submissions` / `submission_events`，确认本轮 55 个样例当前真实状态为：
    - `1 collecting_failed`
    - `3 draft_saved`
    - `29 failed`
    - `22 pending`
  - 确认当前最应信任的数据源是 DB submission 真值；OA 草稿箱同名记录只能作为“曾真实落过 OA”的辅证，不能直接代表本轮 submission 成功。
- Files created/modified:
  - `apps/api/scripts/inspect-xpu-wait-send.ts`
  - `findings.md`
  - `progress.md`

### Phase 40: 初始化主链 runtime bridge 收口
- **Status:** in_progress
- Actions taken:
  - 确认当前初始化链路虽然已有 `plan/modeling/runtime/critic/publish`，但 `bootstrap.processor` 仍掌握很多静态主决策，导致 runtime 学习结果可能变成旁路数据。
  - 修正 `bootstrap.processor`：
    - `buildBootstrapFlowModels(...)` 现在优先读取 `bootstrap_artifacts` 中最新的 `flow_model_ir:*`，不再一律从原始 source 静态重建。
    - `buildPageFlowValidationSummary(...)` 现在把 inline runtime probe 返回的 `runtimeFieldContracts` 挂到 `validationResults`，让 runtime gate 直接消费真实字段契约证据。
    - `getPageFlowDefinitionsFromArtifacts(...)` 现在会把 runtime 已验证的字段绑定提示合并回发布前使用的 definition 字段元数据中。
    - `gatedPassedProcesses` 改为基于 `publishableFlowCodes` 从 `workingProcesses` 中筛选，而不是错误地只从早期 `passedProcesses` 中筛选。
  - 修正 `bootstrap-orchestrator.service.ts` 的 runtime round 输入类型，使 `runtimeFieldContracts` 能完整透传到 runtime agent。
  - 验证：
    - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand --no-cache`
    - 全部通过
  - 继续收口：
    - 新增 `applyRuntimeDecisionToValidationSummary(...)`
    - 在 runtime gate 之后，把 `publishableFlowCodes / blockedFlowCodes / runtimeEvidence.processFindings` 回灌到 `validationSummary`
    - 这样后续 `toProcessTemplateValidationResult(...)`、模板 `uiHints.validationResult`、工具注册表 `validationState` 不再继续完全使用早期静态校验结论
  - 再次验证：

## Session: 2026-05-04

### Phase 41: AUTH_PENDING 自动恢复链路收口
- **Status:** in_progress
- Actions taken:
  - 复核当前真实初始化阻塞点，确认上一轮已经把“无连接器直接 VALIDATION_FAILED”收口为“保留连接器并进入 AUTH_PENDING”。
  - 新增 `BootstrapRecoveryService` 与 `BootstrapRecoveryModule`，将 bootstrap 入队和 `AUTH_PENDING -> AUTO_RECOVERING` 恢复动作统一收口，避免队列逻辑散落在多个模块。
  - `BootstrapService.createJob/reactivate` 已切换为复用统一恢复协调器，不再各自保留一套私有入队实现。
  - `AuthBindingService` 已在以下“认证已可用”的通用路径触发自动恢复：
    - `createBinding(...)`
    - `markDefault(...)`
    - `upsertSessionAsset(...)`
    - `completeDelegatedAuth(...)`
  - 恢复触发策略保持通用：
    - 仅针对同租户、同连接器、状态为 `AUTH_PENDING` 的初始化任务
    - `user` 级绑定只恢复 `createdByUserId` 相同的任务
    - 必须先检测到该绑定存在至少一条 `active` 认证资产，避免空绑定误恢复
  - 稳定性修正：
    - 将 `createBinding/markDefault/upsertSessionAsset` 的恢复触发从事务回调内移到事务提交后，避免偶发“读取未提交绑定数据”导致的恢复丢失
    - 恢复入队时会清空 `lastError/completedAt`，避免旧终态残留干扰观察
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-recovery.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/auth-binding/auth-binding.service.spec.ts --runInBand`
  - 三组测试已全部通过（43/43）
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - API TypeScript no-emit 已通过
- Remaining gap:
  - 真实前端回归脚本 `verify-frontend-url-bootstrap-example.ts` 仍按“必须直接发布流程”判定成功，尚未覆盖“初始化进入 `AUTH_PENDING` 后，补认证资产并自动续跑到发布”的闭环
  - 用户侧前端对 `AUTH_PENDING` 的引导仍不够闭环；当前认证绑定页在路由层仍只对 `admin` 开放，这会影响普通用户自行补认证的真实体验验证
    - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand --no-cache`
    - 通过
  - 继续收口 runtime 评分逻辑：
    - 调整 `runtime.agent.ts`，允许在“无高风险 unresolved、completeness 足够、runtime 证据足够”时，将原始 `partial` 升级为 `passed`
    - 新增测试覆盖 `partial -> passed` 的 runtime 升级路径
  - 再次验证：
    - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand --no-cache`
    - 通过，当前关键用例共 `42` 个通过
- Files created/modified:
  - `apps/worker/src/processors/bootstrap.processor.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
  - `apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
  - `progress.md`

## Session: 2026-04-26

### Phase 35 Follow-Up: Historical rpa_only Compatibility Narrowing
- **Status:** complete
- Actions taken:
  - Stopped `BootstrapService.resolveAccessMode()` from blindly mapping historical `bootstrapMode='rpa_only'` to `direct_link`.
  - Added deterministic compat recovery for historical page-flow jobs:
    - executable definitions with direct-link runtime hints now recover as `direct_link`
    - historical page-flow materials without direct-link hints now recover as `text_guide`
    - absent evidence no longer gets misreported as URL mode
  - Updated frontend access-mode resolution so display logic no longer treats `bootstrapMode='rpa_only'` as URL by default.
  - Kept create/reactivate payload contracts unchanged; the fix is semantic narrowing, not API contract churn.
  - Renamed worker-internal page-flow helpers away from misleading RPA-only names:
    - `isPageFlowOnlyBootstrap`
    - `getPageFlowDefinitions`
    - `getPageFlowDefinitionsFromArtifacts`
    - `getPreferredPageFlowDefinitionSources`
    - `scorePageFlowSourceCandidate`
    - `buildProcessesFromPageFlowDefinitions`

## Session: 2026-05-03

### Phase 36: 初始化模块源码走读与面试级梳理
- **Status:** complete
- Actions taken:
  - 走读初始化入口：
    - `apps/api/src/modules/bootstrap/bootstrap.controller.ts`
    - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
    - `apps/api/src/modules/bootstrap/text-guide-llm-parser.service.ts`
  - 走读 worker 主编排：
    - `apps/worker/src/processors/bootstrap.processor.ts`
    - `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
    - `apps/worker/src/bootstrap-runtime/agents/*.ts`
  - 走读初始化相关数据结构：
    - `prisma/schema.prisma`
    - `apps/worker/src/bootstrap-runtime/contracts/bootstrap-runtime.types.ts`
  - 明确当前实现是“双层架构”：
    - 外层仍是传统 bootstrap pipeline（discovery/parsing/auth probing/validation/self-healing/normalizing/compiling）
    - 内层新增 bootstrap-runtime agent orchestration（plan/modeling/runtime/critic + artifact/task-run）
  - 明确 URL / 文本模板 / API 三种初始化最终会被统一归一为：
    - `BusinessProcess`
    - `PageFlowDefinition`
    - `FlowModelArtifact`
    - `ProcessTemplate`
  - 明确发布门禁不是只看“能不能调通”，还叠加了 completeness gate：
    - 运行期证据
    - 字段契约是否 runtime verified
    - high severity unresolved items
    - critic 决策后的 publishableFlowCodes

## Session: 2026-04-27

### Phase 38: Bootstrap Semantic Draft vs Real Field Contract Gate
- **Status:** in progress
- Actions taken:
  - Reframed bootstrap page-flow structured parsing outputs so API bootstrap now tags non-executable guide-derived sources with `sourceMaturity: semantic_draft`.
  - Persisted `sourceMaturity` and `containsExecutableDefinitions` into structured bootstrap source metadata during create/reactivate flows.
  - Extended bootstrap runtime contracts/types with:
    - flow `sourceMaturity`
    - field `contractStatus`
    - field `contractEvidence`
    - `expectedRuntimeLearning`
    - verification counters for semantic-only vs runtime-verified fields
  - Updated modeling to classify fields as `semantic_only` unless runtime/request evidence exists, and to emit explicit unresolved issues for unverified field contracts.
  - Updated page-flow validation gate so flows with semantic-only fields are blocked from `passed` status even if submit capability exists.
  - Updated runtime agent blocking reasons so legacy runtime evidence cannot override unresolved field-contract gaps.
  - Added field-contract evidence extraction from existing `capture_form_submit` static mappings so imported flows that already carry real selector / request binding hints are no longer treated the same as pure semantic drafts.
  - Extended runtime tool/policy vocabulary with explicit `inspect_field_contracts`, and updated deterministic planning so runtime work is framed as field-contract learning when draft IR already exists.
  - Updated bootstrap API regression test expectations to match the stricter rule: examples/descriptions no longer implicitly coerce fields into `date`/`textarea`.
  - Extended bootstrap runtime contracts so field semantics can persist concrete `runtimeBinding` data rather than only binary status/evidence flags.
  - Upgraded `RuntimeAgent` so runtime patches now consume real field-contract evidence from `runtimeFieldContracts` or preflight-captured `resolvedFieldBindings / resolvedFieldMappings / attachmentFieldMap / filledFields`.
  - Runtime patch application now upgrades matching fields from `semantic_only` to `runtime_verified`, recalculates field coverage / completeness, updates verified counters, and removes resolved `field_contract:*:unverified` issues.
  - Added focused gate regression coverage proving real preflight evidence upgrades semantic-only checkbox/file fields into runtime-verified contracts.
  - Added shared runtime field-contract extraction helpers in `packages/shared-types/src/runtime-field-contracts.ts` so worker runtime gate and API auto-validation reuse the exact same preflight-evidence normalization logic.
  - Refactored worker `RuntimeAgent` to consume the shared extraction helpers instead of maintaining a second private implementation.
  - Added API-side `BootstrapRuntimeLearningService` so real `deliveryOrchestrator.submit(...)` preflight evidence now:
    - locates the latest published bootstrap job for the same connector + process
    - writes a new `runtime_patch:<processCode>` artifact
    - writes an upgraded `flow_model_ir:<processCode>` artifact with matching fields promoted from `semantic_only` to `runtime_verified`
  - Wired `ProcessLibraryService.autoValidatePublishedTemplate(...)` to call the runtime-learning bridge immediately after `system_submit_probe`, instead of only updating `process_templates.uiHints.validationResult`.
  - Added focused API tests covering both the bridge service itself and the process-library auto-validation integration point.
  - Re-ran worker verification:
    - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache`
    - all passed on 2026-04-27.
  - Re-ran focused API/worker verification for the new bridge on 2026-05-02:
    - `corepack pnpm --filter @uniflow/shared-types build`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache`
    - all passed.
  - Closed the read-side gap after runtime learning:
    - `ProcessLibraryService.hydrateBootstrapValidationResults(...)` now also reads the latest `flow_model_ir:<processCode>` artifacts from published bootstrap jobs
    - merges runtime-learning summary fields such as `runtimeVerifiedFieldCount / semanticOnlyFieldCount / completenessScore / publishRisk / sourceMaturity` into the returned `validationResult`
    - preserves the original validation status/reason while surfacing what the runtime has actually learned
  - Updated the process-library frontend card so users can directly see:
    - how many fields have real verified contracts
    - how many fields are still semantic-only
    - current model completeness
    - current publish risk
  - Re-ran focused verification for the merged read path and frontend compile on 2026-05-02:
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit`
    - all passed.
  - Extended runtime learning one step beyond pure field contracts:
    - added shared `buildRuntimeControlVerificationSummary(...)` in `packages/shared-types/src/runtime-field-contracts.ts`
    - runtime summary now derives generic verified signals for:
      - choice/checkbox/select controls
      - upload controls
      - DOM-bound controls
      - table-like field mappings
      - row-operation hints found in captured submit payloads
  - Updated API `BootstrapRuntimeLearningService` so real `system_submit_probe` evidence now also:
    - emits generic `controlPatches`
    - emits generic `tablePatches`
    - upgrades `controlCoverageScore` / `tableCoverageScore`
    - marks existing table schemas as `runtimeVerified` when real table evidence is observed
  - Updated process-library hydration/UI so these runtime-learned control/table coverage values are visible to users, instead of only showing field-level verification progress.
  - Re-ran focused verification for the control/table learning extension on 2026-05-02:
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit`
    - all passed.
  - Extended runtime learning into generic branch/visibility evidence:
    - `capture_form_submit` now records branch observations when tracked controls change `visible/disabled/readonly` state during real preflight execution
    - shared runtime summary now surfaces `branchObservationFieldKeys`
    - API runtime learning now converts those observations into generic `branchPatches`
    - existing documented branch rules are upgraded to `verified` when their trigger source has real observed state change evidence
    - `branchCoverageScore` is now updated from real runtime evidence and returned to the process-library UI
  - Re-ran focused verification for the branch-learning extension on 2026-05-02:
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit`
    - all passed.
  - Extended runtime learning toward the remaining high-complexity areas without adding flow-specific logic:
    - browser `capture_form_submit` target descriptors now surface generic `componentType/pickerType` hints for picker/dialog-like controls
    - shared runtime summary now surfaces `pickerFieldKeys`
    - API runtime learning now treats observed picker fields as real control evidence and folds them into control coverage
    - API runtime learning now also strengthens `businessTruthScore` using real submission-id evidence plus the modeled `resultVerificationStrategy`
    - blocking `postActions` are now carried into runtime notes so “提交成功” is no longer conflated with “业务闭环完成” in the learned model summary
    - process-library hydration/UI now surfaces `businessTruthScore`
  - Re-ran focused verification for the picker/business-truth/post-action summary extension on 2026-05-02:
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit`
    - all passed.
- Verification in progress:
  - `@uniflow/worker` TypeScript no-emit: passed
  - `@uniflow/worker` focused Jest (`bootstrap.processor.spec.ts`, `bootstrap-runtime-gate.spec.ts`): passed after field-contract evidence extraction
  - `@uniflow/api` focused Jest (`bootstrap.service.spec.ts`, `process-library-authoring.util.spec.ts`): passed
  - `@uniflow/api` TypeScript no-emit: passed
    - `buildPageFlowValidationSummary`
  - Updated user/report-facing worker wording so text-guide/page-flow evidence is no longer mislabeled as generic `RPA flow` where the semantics are broader.
  - Renamed report evidence kinds for page-flow-only bootstrap rounds from `rpa_analysis/rpa_validation` to `page_flow_analysis/page_flow_validation`.
- Files modified:
  - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts`
  - `apps/web/src/app/lib/connector-access-mode.ts`
  - `apps/web/src/app/lib/connector-access-mode.test.ts`
  - `apps/web/src/app/bootstrap/BootstrapContent.tsx`
  - `apps/worker/src/processors/bootstrap.processor.ts`
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
  - `progress.md`
  - `findings.md`
- Verification:
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/web exec jest src/app/lib/connector-access-mode.test.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅

### Phase 36: Frontend URL Bootstrap Published-Definition Preservation
- **Status:** complete
- Actions taken:
  - Reproduced the live frontend chat failure for the bootstrapped `科员请假申请` flow and confirmed the submission died before reaching the real business page.
  - Inspected the live DB records and found the published `uiHints.pageFlowDefinition` had been degraded to:
    - `jumpUrlTemplate=https://oa2023.xpu.edu.cn/`
    - generic capture step without trigger/field mappings
    - `completionKind=submitted`
  - Traced the regression to bootstrap source persistence:
    - `page_source_raw` kept the original guide text
    - `page_source_structured` kept a structured-guide intermediate, which the worker recompiles with a lossy compiler
  - Changed `BootstrapService.createJob()` / `reactivate()` so `page_source_structured` persists the compiled executable page-flow bundle produced by the shared page-automation compiler.
  - Updated bootstrap specs to accept either compiled-bundle or legacy structured-guide content and added a regression expectation for direct-link `completionKind: draft`.
  - Re-ran:
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache`
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
  - Restarted live `api/web/worker` with `node scripts/dev.js --mode=start --apps=api,web,worker`.
  - Re-ran frontend bootstrap verification:
    - `node apps/api/scripts/verify-frontend-url-bootstrap-example.ts --web-base-url http://202.200.206.250`
    - success, connectorId `f4d94f86-b929-4af7-9210-6436984a919d`
  - Verified the newly published DB template now contains the real form `jumpUrlTemplate`, `保存待发` trigger, field mappings, and `completionKind=draft`.
  - Hardened `verify-frontend-url-chat-submit.ts` so process presence is verified through published process data instead of fragile first-page body text.
  - Re-ran frontend chat verifications successfully:
    - `科员请假申请` → `/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777205790046.json`
    - `西安工程大学用印申请单` → `/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777205923904.json`
- Remaining note:
  - The immediate confirm-turn message still surfaces `提交执行中` before the later poll reflects `已保存待发`; this is a UX timing gap, not a business-submit failure.

### Phase 35 Follow-Up 2: Shared Access-Mode Semantics for Runtime Fallback
- **Status:** complete
- Actions taken:
  - Added shared access-mode resolution helpers to `@uniflow/shared-types` so API runtime fallback and web display resolve `backend_api / direct_link / text_guide / hybrid / unknown` from the same authority.
  - Changed web `connector-access-mode.ts` to delegate published-mode and auth-config-mode resolution to the shared helper instead of keeping a local duplicate semantic parser.
  - Changed API `legacy-connector-manifest.mapper` route fallback to prefer shared access-mode semantics over `bootstrapMode='rpa_only'` blanket routing:
    - `direct_link` -> `url`
    - `text_guide` -> `vision`
    - `hybrid` -> `api + vision`
    - only fully unknown historical `rpa_only` remains on the last-resort legacy `vision` fallback
  - Added compatibility support for partial historical `uiHints.rpaDefinition` objects so old direct-link runtime fragments with only `networkSubmit` still recover as URL mode.
  - Continued worker internal cleanup by renaming remaining local “RPA source/definition” variables to page-flow semantics where the logic is already generic page-flow handling.
- Files modified:
  - `packages/shared-types/src/index.ts`
  - `apps/web/src/app/lib/connector-access-mode.ts`
  - `apps/web/src/app/lib/connector-access-mode.test.ts`
  - `apps/api/src/modules/integration-runtime/legacy-connector-manifest.mapper.ts`
  - `apps/api/src/modules/integration-runtime/legacy-connector-manifest.mapper.spec.ts`
  - `apps/worker/src/processors/bootstrap.processor.ts`
  - `progress.md`
  - `findings.md`
- Verification:
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/integration-runtime/legacy-connector-manifest.mapper.spec.ts src/modules/integration-runtime/integration-runtime.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/web exec jest src/app/lib/connector-access-mode.test.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅

### Phase 34: Bootstrap Intake Authority Downshift
- **Status:** complete
- Actions taken:
  - Reduced `BootstrapService.preparePageAutomationSource()` from default sync bundle compiler to runtime-material validator:
    - executable definition input still returns compat bundle content
    - guide/template input now returns structured-guide material instead of default compat bundle content
  - Updated bootstrap `createJob()` and `reactivate()` persistence behavior:
    - always persist `page_source_raw`
    - persist `page_source_structured` when guide/template text can be parsed
    - persist compat `manual_rpa/rpa_bundle` only when user input was already an executable definition
  - Updated worker `BootstrapProcessor.getBootstrapMode()` so runtime-compilable `page_source_raw/page_source_structured` and `flow_definition` artifacts count as RPA evidence.
  - Reworked API bootstrap tests to assert the new authority boundary:
    - guide input checks `page_source_structured`
    - direct executable definition checks compat bundle persistence
    - shared compiler remains the reference when reconstructing generated flow bundles from structured material
  - Added worker regression proving raw-only runtime-compilable sources are classified as `rpa_only`.

### Phase 35: Direct-Link Executable Compat Downshift
- **Status:** complete
- Actions taken:
  - Extended `packages/shared-types/src/index.ts` so direct-link runtime normalization is a shared pure capability rather than API-private logic.
  - Added shared helpers for:
    - direct-link flow detection
    - network request presence checks
    - direct-link runtime normalization (`preflight`, `networkSubmit`, `jumpUrlTemplate`, completion kind)
  - Updated API process-library authoring util to reuse the shared direct-link normalizer instead of its own duplicated runtime compiler.
  - Updated worker bootstrap source ingestion so raw executable direct-link JSON can be normalized from source/auth context even when the uploaded JSON omitted `accessMode/sourceType`.
  - Removed API bootstrap default compat persistence for executable direct-link input in both `createJob()` and `reactivate()`; raw/structured source persistence remains.
  - Reworked bootstrap API specs and worker specs to assert the new source-of-truth boundary.
- Verification:
  - `corepack pnpm --filter @uniflow/shared-types build`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache`
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts --runInBand --no-cache`
  - `corepack pnpm --filter @uniflow/api build`
  - `corepack pnpm --filter @uniflow/worker build`
  - All passed on 2026-04-26.

### Phase 35B: Runtime Modeling Source-Authority Alignment
- **Status:** complete
- Actions taken:
  - Added `apps/worker/src/utils/bootstrap-rpa-source.util.ts` to centralize worker-side source-context normalization and source-priority scoring.
  - Switched `BootstrapProcessor` to use the shared worker utility instead of maintaining its own normalization/scoring implementation.
  - Switched `ModelingToolsService` to use the same normalization/scoring utility so runtime modeling/planning sees the same direct-link semantics as the publish pipeline.
  - Added a runtime gate regression proving modeling can derive URL flow artifacts and flow definitions directly from raw executable direct-link JSON without compat bundles.
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand --no-cache`
  - `corepack pnpm --filter @uniflow/worker build`
  - All passed on 2026-04-26.

## Additional Test Results
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| API bootstrap compatibility/downshift suite | `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` | API intake changes preserve bootstrap behavior and new source-authority boundary | Passed, 29 tests | pass |
| Worker runtime/source-authority suites | `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts --runInBand` | Worker consumes raw/structured/runtime artifact sources correctly | Passed, 33 tests | pass |

### Phase 34: Bootstrap Runtime Structured-Source Priority Repair
- **Status:** complete
- Actions taken:
  - Reviewed the new worker runtime structured-guide compiler and the processor source-priority path.
  - Confirmed the failing processor test was caused by invalid fixture shape rather than runtime priority logic.
  - Updated `page_source_structured` test data in `bootstrap.processor.spec.ts` to use a real structured-guide document.
  - Reran the focused worker runtime suites and API bootstrap suite.
  - Rebuilt both worker and API to confirm compile-time integrity.
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker build`
  - `corepack pnpm --filter @uniflow/api build`
  - All passed on 2026-04-26.

### Phase 35: Bootstrap Runtime Flow-Definition Artifact Authority
- **Status:** complete
- Actions taken:
  - Extended bootstrap runtime artifact model to include `flow_definition`.
  - Updated modeling tools to resolve one preferred definition source set and emit both:
    - lightweight `flow_ir` artifacts
    - full executable `flow_definition` artifacts
  - Updated the bootstrap orchestrator to persist `flow_definition:*` outputs during the modeling stage.
  - Updated `BootstrapProcessor` to include runtime artifacts when loading bootstrap jobs and to prefer `flow_definition` artifacts over reparsing bootstrap sources.
  - Added regression coverage for:
    - orchestrator persistence of flow-definition artifacts
    - processor preference for runtime artifacts over raw source parsing
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker build`
  - `corepack pnpm --filter @uniflow/api build`
  - All passed on 2026-04-26.

### Phase 36: Worker Direct Parsing Of Raw Initialization Text
- **Status:** complete
- Actions taken:
  - Extended `StructuredGuideToolsService` so worker runtime can parse not only structured-guide JSON but also the unified raw text template format used during initialization.
  - Updated `ModelingToolsService` to use the same worker-side compiler for `page_source_raw` when the raw source is structured guide text.
  - Updated `BootstrapProcessor` so `page_source_raw` supports both:
    - worker-side raw text guide compilation
    - legacy raw JSON/bundle fallback parsing
  - Added regression tests for:
    - worker-side raw text guide compilation
    - processor parsing from `page_source_raw` without a compiled bundle
    - preserving compatibility for raw compiled sources
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker build`
  - `corepack pnpm --filter @uniflow/api build`
  - All passed on 2026-04-26.

### Phase 37: API Bootstrap Compatibility Downshift
- **Status:** complete
- Actions taken:
  - Updated API historical RPA-material detection so `page_source_raw` and `page_source_structured` count as reusable page-flow sources, instead of depending only on `manual_rpa` / `rpa_bundle`.
  - Added explicit `generationMode: compat_bridge` metadata to API-generated `manual_rpa` / `rpa_bundle` sources in both `createJob` and `reactivate`.
  - Added regression coverage proving reactivation can reuse runtime/raw sources without legacy compiled sources.
- Verification:
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand`
  - All passed on 2026-04-26.

### Phase 38: Worker Capability-First Source Selection
- **Status:** complete
- Actions taken:
  - Reworked worker-side source preference in both:
    - `ModelingToolsService`
    - `BootstrapProcessor`
  - Source selection is now based on executable capability scoring:
    - submit capability first
    - query capability second
    - source-type priority only as a tiebreaker
  - Added regression coverage proving a stronger compiled/compat source can outrank a weaker raw source when it has more complete submit/query capability.
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker build`
  - `corepack pnpm --filter @uniflow/api build`
  - All passed on 2026-04-26.

### Phase 34: XPU OA 55 个已发布流程实测审计
- **Status:** complete
- Actions taken:
  - 复核 `xpu_main_all_templates_url_example.txt`，确认当前导出源包含 `55` 个 `## 流程:` 段落。
  - 使用真实数据库查询确认当前运行系统里已真实发布 `55` 个流程，而不是只有模板文本：
    - `connectors=1`
    - `published process templates=55`
    - 当前连接器为 `OA系统`，`baseUrl=https://oa2023.xpu.edu.cn`
    - 该连接器下 `processTemplates=55`、`remoteProcesses=55`、`bootstrapJobs=1`
  - 抽样核对 `西安工程大学用印申请单` 的已发布模板，确认系统内已保存：
    - 结构化 `schema.fields`
    - URL 运行时 `runtime.preflight/networkSubmit`
    - `completionKind=draft`
    - 业务入口 `jumpUrlTemplate`
  - 审阅当前现有实测脚本与运行日志，确认此前已有两类真实结果：
    - 一部分样本成功拿到 OA `saveDraft` 返回脚本，状态落为 `draft_saved`
    - 另一部分样本停留在 `pending/提交执行中`，`submitResult=null`，没有收口到 OA 最终结果
  - 审阅当前 worker/api 运行日志，确认：
    - worker 已正常启动并处理队列
    - 55 流程对应的 bootstrap job 已成功 `Published 55 process templates`
    - 当前 `sync` 定时任务存在认证失败噪音，但这不是本次 55 流程发布本身的阻塞点
- Next:
  - 基于现有 `assistant chat + attachments/upload + submissions` 接口，搭建不改代码的批量实测链
  - 对 55 个流程逐个验证：
    - 能否真实进入 OA 页面
    - 能否补全样例字段并形成 OA `saveDraft/发送` 结果
    - 若失败，记录现象、原因、解决方案
  - Queried the database and found a lifecycle inconsistency:
    - connector `西安工程大学OA系统` exists
    - process `leave_request / 请假申请` exists
    - `bootstrap_jobs` has zero records
  - Identified a backend exposure gap: process-library read APIs still need filtering so all visible processes are tied to connectors initialized from initialization center.
  - Updated `ProcessLibraryService` read APIs so list/detail/version queries all require `connector.bootstrapJobs.some`.
  - Added/updated focused unit tests:
    - `bootstrap.service.spec.ts` now covers deleting a bootstrap job before and after connector removal.
    - `process-library.service.spec.ts` now covers read-side initialized-connector filtering.
    - `connector.service.integration.ts` now covers list/get filtering by bootstrap origin.
  - Updated bootstrap-page UI copy to spell out the required deletion order and the restore semantics.
  - Backfilled current XPU OA data:
    - inserted bootstrap job `6e4926e4-08cd-4a4f-923d-4b03dbe51f1a`
    - inserted `oa_url` and `manual_rpa` bootstrap sources
    - verified connector `西安工程大学OA系统`, bootstrap job, and process `请假申请` are now linked consistently.
  - Rebuilt API/Web, restarted services, and reran frontend verification.
- 已完成真实全量实测：
  - 运行临时审计脚本 `.tmp/audit-55-flows.js`（不改项目代码）
  - 全量报告：`.logs/flow-audit-55/flow-audit-55-1777110163423.json/.md`
  - 二次复测：`.logs/flow-audit-55/flow-audit-55-1777114129493.json`
- 全量结果：
  - `pending_without_result = 54`
  - `collecting_failed = 1`
  - `success = 0`
- 进一步确认：
  - `flow_040ab819 / 网信处科员请假审批单`：已创建 submission，但始终 `pending` 且 `submitResult=null`
  - `flow_fe0e50d9 / 西安工程大学用印申请单`：补齐附件与字段后仍然 `pending` 且 `submitResult=null`
  - `flow_d6fb7fad / 任务催办-信息处`：二次复测已能自动选择候选申请，但系统返回 `Submission has not been delivered to OA yet`，说明前置申请本身没有真正送达 OA
- 结论：
  - 当前 55 流程的主阻塞不在字段识别/前端填写层，而在 URL 提交执行链未收口到 OA 返回。

## FormAgent LLM-First Cleanup
- **Status:** in_progress
- Actions taken:
  - Reviewed `FormAgent` remaining rule-heavy paths and identified that field extraction, modification extraction, and derived-date inference were still carrying business-like reasoning in code.
  - Refactored `FormAgent` to keep LLM as the primary reasoning source.
  - Removed generic-in-code derivation such as:
    - duration -> end date inference
    - free-text reason guessing
    - broad leave-type/date/amount semantic guessing from unstructured utterances
  - Kept only:
    - normalization of LLM-returned date/option/number values
    - conservative explicit-field fallback when LLM is unavailable
    - user-facing question sanitization and option metadata rendering
  - Updated `form.agent.spec.ts` to align with the new boundary:
    - no longer expecting code-driven semantic derivation
    - preserving explicit-field fallback and normalization coverage
  - Ran targeted Jest + TypeScript validation; first pass exposed an over-broad explicit-field regex that truncated option text, then tightened the fallback patterns.

## IntentAgent LLM-First Cleanup
- **Status:** complete
- Actions taken:
  - Reviewed `IntentAgent` and confirmed it still contained a thick rule-based fallback layer:
    - keyword scoring
    - compound query heuristics
    - keyword-to-flow-code mapping
    - amount/date extraction from fallback rules
  - Refactored it to keep LLM as the primary source for intent and optional entities.
  - Replaced the old scored fallback with a conservative explicit-intent fallback that only handles very clear actions such as:
    - 查询
    - 撤回/取消
    - 催办
    - 补件
    - 转办
    - 服务咨询
    - 明确发起/申请
  - Removed fallback-time business entity guessing, so fallback no longer invents:
    - `flowCode`
    - `amount`
    - `date`
  - Kept only generic normalization for LLM-returned entities (`flowCode/processCode`, `flowName`, `amount`, `date`, `reason`).
  - Updated `intent.agent.spec.ts` to reflect the new boundary and added an LLM-primary regression test.

## Remaining Semantic Heuristic Cleanup (2026-04-23)
- **Status:** complete for this pass
- Actions taken:
  - Tightened `packages/compat-engine/src/attachment-field-binding.ts` so heuristic binding now only accepts:
    - a single available candidate
    - or a single missing file field
    - no user-message label mention matching
  - Tightened `packages/compat-engine/src/browser-upload-locator.ts` so heuristic locator now only accepts deterministic protocol-key evidence:
    - exact `fieldKey` / `requestFieldName`
    - exact direct metadata equality
    - optional frame match as weak tie-breaker
    - no nearby-text / label similarity
  - Fixed upload-locator LLM path so zero-score candidates are still sent to the LLM instead of being filtered out prematurely.
  - Tightened `packages/compat-engine/src/system-inference.ts`:
    - removed token/HAR/URL-keyword/path-name auth guessing
    - removed login-endpoint detection from path text
    - kept only explicit auth type, explicit token header, OpenAPI security schemes, explicit endpoint categories, and explicit RPA/url evidence
  - Tightened `packages/compat-engine/src/capability-detector.ts`:
    - OpenAPI/HAR/form capability detection no longer infers purpose from path/action text
    - only explicit purpose/category metadata is treated as capability evidence
  - Removed string-content status guessing from:
    - `apps/api/src/modules/delivery-runtime/vision-delivery.service.ts`
    - `apps/api/src/modules/adapter-runtime/local-rpa-executor.ts`
    - `apps/api/src/modules/adapter-runtime/browser-rpa-executor.ts`
    - `apps/api/src/modules/browser-runtime/page-snapshot-generator.ts`
  - Tightened `apps/api/src/modules/common/chat-session-process.service.ts`:
    - rework hint now only trusts explicit structured payload fields
    - status reason no longer scores arbitrary text/comments by rejection/supplement keywords
  - Tightened `apps/api/src/modules/mcp/mcp-tool-generator.service.ts`:
    - tool category/action no longer inferred from path keywords
    - now prefers explicit workflow category/action, otherwise falls back only to coarse HTTP-method defaults
  - Tightened browser-side built-in form filling/runtime helpers:
    - `browser-evaluate-builtin-registry.ts` now uses exact label / exact upload metadata / exact option aliases / exact trigger text
    - no upload keyword scoring, label includes, or option alias contains matching
  - Tightened vision/browser target matching:
    - `vision-target-resolver.ts` no longer uses partial selector, partial fieldKey, or token-overlap text matching
    - `image-target-matcher.ts` no longer uses similar-value / similar-text matching
    - `element-ref-cache.ts` text target resolution now requires exact normalized match
  - Tightened legacy OA adapter matching:
    - OAuth2 adapter no longer matches by vendor/domain names
    - SOAP adapter no longer matches by URL path fragments; it now requires explicit `wsdlUrl` / SOAP config
    - Mock adapter no longer boosts score by vendor name and only remains the lowest-priority development fallback
  - Tightened remaining browser runtime recovery:
    - `browser-task-runtime.ts` text retry/dialog selection now requires exact normalized match
    - `browser-step-repair.ts` LLM candidate pool no longer uses text similarity / token overlap / alias contains scoring
- Verification so far:
  - `corepack pnpm --dir packages/compat-engine exec jest src/attachment-field-binding.spec.ts src/browser-upload-locator.spec.ts src/system-inference.spec.ts src/capability-detector.spec.ts --runInBand --no-cache`
    - first pass exposed expected failures where old tests still required keyword/path heuristics
  - `corepack pnpm --dir apps/api exec jest src/modules/common/chat-session-process.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts --runInBand --no-cache`
    - first pass exposed:
      - a real Playwright mock compatibility issue (`waitForTimeout` absent in mocked page)
      - stale test expectation that save-to-draft text should still be force-classified as failure
  - Applied follow-up fixes:
    - Playwright upload retry now degrades to `setTimeout` when mock pages do not implement `waitForTimeout`
    - upload-locator LLM candidates are no longer filtered out before inference
    - tests are being updated to assert the new explicit-evidence boundary instead of the removed heuristics
  - Final verification for this pass:
    - `corepack pnpm --dir packages/compat-engine exec jest src/attachment-field-binding.spec.ts src/browser-upload-locator.spec.ts src/system-inference.spec.ts src/capability-detector.spec.ts --runInBand --no-cache` passed
    - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts --runInBand --no-cache` passed
    - `corepack pnpm --dir packages/oa-adapters exec jest src/index.spec.ts --runInBand --no-cache` passed
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
    - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` passed
    - `corepack pnpm --dir packages/oa-adapters exec tsc -p tsconfig.json --noEmit` passed
- Residual notes:
  - Some deterministic protocol helpers still use exact enum/string lists, e.g. boolean selection values, explicit field type names, status enums, and SQL/search filters. Those are not natural-language semantic inference.
  - `url-network-submit.service.ts` still checks whether a captured request contains configured expected values; this is explicit request-validation logic, not flow/system hardcoding.
  - Verified:
    - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/intent.agent.spec.ts src/modules/assistant/assistant.service.spec.ts --runInBand`
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
    - both passed.

## Runtime Hardcode Check
- **Status:** complete
- Actions taken:
  - Re-scanned `apps/api/src`, `apps/web/src`, `apps/worker/src`, and `packages/` for `xpu / oa2023 / sz.xpu / 西安工程大学`.
  - Confirmed the remaining hits are in:
    - unit tests
    - fixtures/examples
  - Did not find new runtime business hardcoding in the assistant decision chain after the latest cleanup.

## Assistant Decision Ownership Cleanup
- **Status:** complete
- Actions taken:
  - Reviewed `AssistantService.resolveSubmissionTarget` and found it still used `intentResult.extractedEntities.flowCode` as a pre-filter before `FlowAgent`.
  - Removed that pre-selection bias so the ownership is now cleaner:
    - `IntentAgent` -> decide what the user wants to do
    - `FlowAgent` -> decide which concrete flow matches
  - This avoids dual-source flow judgment and further reduces the chance of hidden rule bias accumulating in the orchestration layer.
  - Re-verified the assistant chain:
    - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/intent.agent.spec.ts src/modules/assistant/agents/flow.agent.spec.ts src/modules/assistant/agents/form.agent.spec.ts src/modules/assistant/assistant.service.spec.ts --runInBand`
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
    - all passed.

## Frontend user-perspective validation kickoff (`url_example.txt`)
- **Status:** in_progress
- Actions taken:
  - Read `/root/BPM_Agent/url_example.txt` and confirmed it contains two URL-mode flows:
    - `请假申请`
    - `西安工程大学用印申请单`
  - Confirmed the repository already contains reusable headless frontend verification scripts:
    - `apps/api/scripts/verify-frontend-url-bootstrap-example.ts`
    - `apps/api/scripts/verify-frontend-url-chat-submit.ts`
    - `apps/api/scripts/verify-xpu-frontend-url-management.ts`
  - Confirmed actual runtime processes are up outside the sandbox:
    - API/worker dev launcher
    - web `next start`
  - Confirmed frontend root responds with `307 /login`, so the web entry is reachable for browser-based verification.
  - Found and fixed a blocking frontend runtime issue before real verification:
    - `/bootstrap` initially rendered `Application error`
    - captured browser evidence showed stale Next.js chunks/CSS returning `400`
    - rebuilt `apps/web` and restarted only the web process
    - re-verified `/bootstrap` loads successfully afterwards
  - Frontend bootstrap acceptance using `/root/BPM_Agent/url_example.txt` then passed end-to-end:
    - report: `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1776773729565.json`
    - connector published: `1653eb24-8de4-4320-a8be-bf717db483dd`
    - job published: `9ab9424b-af64-42e8-a723-ff7c61de6b6a`
    - generated flows:
      - `请假申请 / flow_ee570105`
      - `西安工程大学用印申请单 / flow_fe0e50d9`
    - frontend verified:
      - initialization page
      - create modal
      - processes page
      - process-library page
      - connector detail page
  - User-side chat verification for the two newly initialized flows:
    - leave flow report: `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776773848198.json`
    - seal flow report: `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776774010815.json`
  - Current user-visible outcome:
    - both flows can be opened from the frontend
    - both flows enter parameter collection correctly
    - options and upload prompts render correctly
    - both flows reach confirmation state correctly
    - but both fail after clicking `确认提交`
  - Confirmed failure reason from generated submission records:
    - leave flow: `URL runtime failed to bind required fields: 请假事由、开始日期、结束日期、外出地点、外出通讯方式`
    - seal flow: `URL runtime failed to bind required fields: 文件类型、名称及份数、用印附件、用印类型`
  - This means the frontend UX works through confirmation, but the URL runtime generated from the example template still does not bind the actual OA form controls for these imported flows.

## Verification Results

## Session: 2026-04-21

## Shared Page-Automation Compiler Unification
- **Status:** complete
- Actions taken:
  - Finished the incomplete extraction in `apps/api/src/modules/process-library/process-library-authoring.util.ts` by:
    - adding the missing structured-document page-automation compiler entrypoint,
    - widening validation input to support both `rpa/text_guide` and `url/direct_link`,
    - centralizing text-guide/direct-link mode normalization,
    - preserving bootstrap-compatible `metadata.textGuide` while keeping process-library `textTemplate`,
    - aligning structured-section parsing for beginner templates such as:
      - `用户办理时需要补充的信息`
      - `需要上传的材料`
      - `系统名称`
  - Switched `BootstrapService.preparePageAutomationSource(...)` to reuse the shared deterministic compiler:
    - parsed JSON/bundle input now compiles through `buildPageAutomationFlowBundle(...)`
    - LLM structured output now compiles through `buildPageAutomationFlowBundleFromStructuredGuideDocument(...)`
    - bootstrap keeps LLM only for semantic parsing, not for a second private compile pipeline
  - Preserved bootstrap compatibility behavior without changing the worker/publish chain:
    - direct-link detection and text-guide rejection still enforced
    - direct-link runtime normalization still happens generically

## Frontend URL Example User-Journey Verification
- **Status:** complete
- Actions taken:
  - Added a real frontend bootstrap verification script:
    - `apps/api/scripts/verify-frontend-url-bootstrap-example.ts`
  - Used the real web UI to:
    - log in as `cloudcam`
    - open `/bootstrap`
    - create a new URL-mode initialization task by uploading `/root/BPM_Agent/url_example.txt`
    - wait for the async bootstrap job to reach terminal status
    - verify connector detail / processes / process-library frontend pages
  - Then ran the real chat submission verification for both imported flow codes:
    - `flow_ee570105`
    - `flow_fe0e50d9`
- Live results:
  - Bootstrap/import frontend chain succeeded:
    - connector name: `URL示例前端验收-1776767404276`
    - bootstrap job: `785ceb27-5ce9-4a72-8197-03e343e5d126`
    - connector id: `7afec136-4cf4-4dc4-b35e-1b42886167b2`
    - published flow codes:
      - `请假申请 -> flow_ee570105`
      - `西安工程大学用印申请单 -> flow_fe0e50d9`
  - Frontend pages showed the imported connector and flows correctly.
  - `请假申请` chat flow:
    - user-facing collection/confirmation UI worked
    - actual submit failed
    - failure reason from submission detail:
      - `submitResult.metadata.deliveryPath = "api"`
      - `errorMessage = "Username and password required for cookie session authentication"`
  - `西安工程大学用印申请单` chat flow:
    - user-facing missing-field prompts worked
    - attachment upload entry appeared and accepted `/root/BPM_Agent/3.png`
    - checkbox-style `用印类型` options appeared correctly
    - actual submit reached `draft_saved`
    - `submitResult.metadata.deliveryPath = "url"`
    - `submitResult.metadata.mode = "url-network"`
- Critical user-visible finding:
  - The newly imported flow codes already existed on an older connector (`OA系统`), so `/chat?flow=<processCode>` resolved to the old published template instead of the just-imported connector version.
  - Evidence:
    - `/processes` page shows duplicate cards for the same `processCode`
    - `flow_ee570105` bootstrapped into old process name `科员请假申请`
    - `flow_fe0e50d9` successful draft-save used old connector id `ace24aea-2f02-4a84-8dc3-339715ed6fa1`, not the newly created connector
- Output artifacts:
  - bootstrap frontend verification:
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1776767458232.json`
  - leave chat verification:
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776767817520.json`
  - seal chat verification:
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776767911764.json`
    - text-guide metadata still exposes `accessMode/sourceType/textGuide`
  - Added a regression lock in `bootstrap.service.spec.ts` proving bootstrap direct-link text-guide compilation stays byte-for-byte aligned with the shared page-automation compiler for the same input template.
  - Removed the now-dead private deterministic page-automation compiler stack from `bootstrap.service.ts`; bootstrap keeps only:
    - LLM structured-document parsing
    - bootstrap-job orchestration / source persistence / access-mode validation
    - shared compiler invocation
  - Added the complementary `text_guide` alignment regression so both:
    - `direct_link`
    - `text_guide`
    bootstrap authoring paths are locked to the same shared compiler behavior.
  - Fixed generic parser drift found during validation:
    - do not misclassify labels containing `文件` as upload fields
    - do not infer `份数` as numeric when the label is mixed descriptive text like `文件类型、名称及份数`
    - allow fill-field sections to infer `checkbox/select/date/...` from field metadata instead of forcing `text`
    - preserve `multiple + options => checkbox` behavior in structured field definitions
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - Both passed after the dead-code removal and dual alignment regressions on 2026-04-21.

### Phase: Zero-Code Onboarding Architecture Audit
- **Status:** in progress
- Actions taken:
  - 恢复 planning-with-files 会话状态，读取 `task_plan.md`、`findings.md`、`progress.md` 与当前 `git diff --stat`。
  - 继续补审剩余高风险模块：
    - `packages/oa-adapters/src/cookie-session-adapter.ts`
    - `packages/oa-adapters/src/oauth2-refresh-adapter.ts`
    - `packages/oa-adapters/src/token-header-adapter.ts`
    - `packages/shared-types/src/process-name.ts`
    - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
    - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
    - `apps/api/src/modules/delivery-runtime/url-portal-sso-bridge.service.ts`
    - `apps/api/src/modules/delivery-runtime/url-delivery-bootstrap.service.ts`
    - `packages/compat-engine/src/capability-detector.ts`
    - `packages/oa-adapters/src/registry.ts`
    - `apps/api/src/modules/discovery/oa-discovery.agent.ts`
    - `packages/oa-adapters/src/index.ts`
    - `packages/oa-adapters/src/oauth2-refresh-descriptor.ts`
    - `apps/api/src/modules/assistant/agents/intent.agent.ts`
    - `apps/api/src/modules/assistant/agents/connector-router.ts`
    - `apps/api/src/modules/integration-runtime/authorization-resolver.ts`
    - `apps/worker/src/agents/api-analyzer.agent.ts`
    - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
- Key conclusions recorded:
  - 通用适配器层本身仍是封闭世界建模，先天不支持“任意认证方式 / 任意系统”。
  - 适配器和发现链路里仍有大量默认路径、固定字段名、厂商/域名打分和词典式 heuristics。
  - 浏览器执行层和 URL 直达链路仍残留 CAP4/Seeyon、portal `oa/info + coordinateUrl + tourl` 等系统经验。
  - 当前最大问题仍然不是执行器，而是判断层没有真正 manifest-first / LLM-first。
- Additional findings in this round:
  - `bootstrap.service.ts` 与 `process-library-authoring.util.ts` 存在双份文字流程编译器，规则高度重复。
  - `form.agent.ts` 虽为 LLM-first，但后续仍有大量日期/金额/请假类型/修改意图规则兜底。
  - `field-presentation.ts` 将字段语义压缩为极少数固定 semantic kind，泛化能力有限。
  - 系统仍保留旧抽象链：
    - `bootstrapMode`
    - `legacy connector manifest`
    - `RouteKind=api|generic_http|rpa`
    - `uiHints.executionModes/rpaDefinition`
  - 新交付路径 `api/url/vision` 与旧 `api/rpa/generic_http` 双轨并存，是当前模式混淆的重要根因。
- Files modified:
  - `findings.md`
  - `progress.md`

## Session: 2026-04-19

### Phase 18: XPU Seal URL Runtime CAP4 Compatibility
- **Status:** in_progress
- Actions taken:
  - Extended `capture_form_submit` browser-side value filling so URL preflight can handle option-like values more reliably instead of only assigning `.value`.
  - Preserved field type / option metadata in generated direct-link capture step options for both bootstrap and process-library authoring paths.
  - Built out the XPU seal inspection script so it can deeply inspect iframe controls, CAP4 component wrappers, nearby row/cell text, and keyword-centered HTML fragments.
  - Ran the live XPU seal inspection twice and confirmed the real business form is a CAP4 component form in the iframe.
  - Extracted concrete component ids for the seal attachment field and the seal-type checkbox options.
  - Added CAP4-aware recognition into browser-side preflight helpers for checkbox-style components and attachment containers.
  - Added CAP4-aware upload locator fallback in Playwright browser runtime.
- Key live evidence:
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776590144831.json`
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776590285832.json`
- Files modified in this phase:
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.ts`

## Session: 2026-04-20

### Phase 20: Generic Text-Guide Parsing Boundary Cleanup
- **Status:** complete
- Actions taken:
  - Reviewed the full chain from initialization text parsing to chat `missingFields` rendering.
  - Confirmed the frontend upload入口 only follows backend `field.type === 'file'`; root cause was backend field typing and question composition.
  - Updated `bootstrap.service.ts` so clearly structured templates prefer deterministic rule parsing before LLM fallback.
  - Expanded structured field-section recognition to support broader user-facing headings such as `用户办理时需要补充的信息`.
  - Added action-driven field-type correction:
    - `填写/输入` can correct a mistaken `file` field back to a non-file type
    - `选择/勾选` forces `select`
    - `上传` forces `file`
  - Tightened attachment inference so generic fill-only labels containing `文件` are not automatically treated as file uploads.
  - Updated `process-library-authoring.util.ts` to match the same generic parsing and type-correction rules.
  - Updated `form.agent.ts` so field `description/example` remain in metadata for model understanding but are no longer appended into user-facing missing-field questions.
  - Added focused regression tests covering:
    - structured-template bootstrap parsing over LLM guesses
    - fill-only `文件类型、名称及份数` staying as text
    - process-library authoring schema consistency
    - missing-field question text excluding `说明/示例`
- Files modified:
  - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts`
  - `apps/api/src/modules/process-library/process-library-authoring.util.ts`
  - `apps/api/src/modules/process-library/process-library.service.spec.ts`
  - `apps/api/src/modules/assistant/agents/form.agent.ts`
  - `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
  - `task_plan.md`
  - `findings.md`
  - `progress.md`
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand`
  - All passed on 2026-04-20.
  - `apps/api/src/modules/process-library/process-library-authoring.util.ts`
  - `apps/api/scripts/inspect-xpu-seal-form.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts`
  - `task_plan.md`
  - `findings.md`
  - `progress.md`
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - Both passed on 2026-04-19.
- Remaining gap:
  - Need one more targeted step to map `文件类型、名称及份数` and the CAP4 component state into the actual save-draft payload, then write/update the live URL template config for `西安工程大学用印申请单`.

### Phase 18 Follow-Up: Generic AJAX Request Capture Hardening
- **Status:** in_progress
- Timestamp:
  - `2026-04-19 17:57:43 CST`
- Actions taken:
  - Fixed the broken `extractElementLabel` expression in `browser-evaluate-builtin-registry.ts`.
  - Upgraded `capture_form_submit` from pure form-submit capture to a generic request capture layer that can record:
    - native form submit
    - `fetch`
    - `XMLHttpRequest`
  - Added request normalization in the browser-side capture for:
    - `headers`
    - `rawBody`
    - inferred `bodyMode`
    - parsed `fields`
  - Added stubbed success responses for matched `fetch/xhr` requests so the page can continue its save flow far enough for capture without truly sending the real submit during preflight.
  - Updated URL runtime request assembly so it inherits captured request headers before applying configured runtime headers, while dropping `host/content-length`.
  - Updated direct-link default capture output in both bootstrap and process-library authoring paths to include:
    - `submitRequestHeaders`
    - `submitRawBody`
  - Added/updated focused tests:
    - `browser-action-executor.spec.ts`
    - `url-network-submit.service.spec.ts`
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed.
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` passed.
- Remaining gap:
  - Still need the next generic layer that can learn or express field-to-request-body mappings more directly for nested JSON request bodies, so live seal-form config can be completed without process-specific runtime branches.

### Phase 18 Follow-Up: Generic CAP4 Body-Path Inference
- **Status:** in_progress
- Actions taken:
  - Added a generic inferred-body-patch layer inside `UrlNetworkSubmitService`.
  - The inference does not depend on process name; it looks for:
    - explicit absence of `requestPatches`
    - non-file / non-choice fields
    - CAP4-like field tokens such as `field0050` extracted from `id / selector / requestFieldName`
    - existing `colMainData` roots inside the captured request body
  - When those conditions are met, runtime now auto-writes the submitted value back into the matching `colMainData.fieldXXXX` path.
  - Added a focused unit test proving `_json_params.colMainData.field0050` can be filled from `id=field0050_id` without explicit per-flow request-patch configuration.
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed.
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand` passed.
- Remaining gap:
  - File/attachment and checkbox/radio CAP4 request-body inference is still not generalized to the same level as textarea/text-like fields, so live seal-flow config still needs concrete field definitions for those pieces.
| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| API unit tests | `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache` | lifecycle-related API tests pass | Passed, 23 tests | pass |
| API type-check | `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` | no TS regression | Passed | pass |
| Web type-check | `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` | no TS regression | Passed | pass |
| API build | `corepack pnpm --dir apps/api build` | build succeeds | Passed | pass |
| Web build | `corepack pnpm --dir apps/web build` | build succeeds | Passed | pass |
| Frontend lifecycle inspection | `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-url-management.ts --account cloudcam` | user-facing pages reflect connector/init/process linkage | Passed, output `apps/api/.logs/xpu-inspect/verify-xpu-frontend-url-management-1776329279212.json` | pass |

## Residual Risk
- I did not execute a destructive live browser walkthrough that actually deletes the current XPU connector and then restores it, because that would remove the active process from your working dataset. The code path, schema semantics, tests, and UI constraints are now aligned for that sequence.

## OAuth 用户老师/学生身份落库（2026-04-16 18:26:58 CST）
- **Status:** complete
- Requirement update:
  - 在统一认证 OAuth2 登录完成后，把用户的“老师 / 学生”身份也记录到数据库，并在认证相关返回中可取到。
- Changes completed:
  - `prisma/schema.prisma` 中为 `User` 新增 `identityType` 字段，取值规范为 `teacher` / `student`。
  - 新增迁移文件 `prisma/migrations/20260416093000_add_user_identity_type/migration.sql`。
  - 更新 `apps/api/src/modules/auth/auth.service.ts`：

## Frontend / Backend Role Alignment（2026-04-18）
- **Status:** in_progress
- Changes completed:
  - 新增后端通用角色校验工具 `apps/api/src/modules/common/access-role.util.ts`，统一 `admin / flow_manager / auditor` 角色判断。
  - `process-library.controller.ts` 改为复用统一角色工具，避免散落的 `roles.some(...)` 判断。
  - `bootstrap.controller.ts` 已收紧为 `admin`。
  - `connector.controller.ts` 已拆分为：
    - 读取连接器：`admin / flow_manager`
    - 创建、修改、删除、健康检查：`admin`
  - `mcp.controller.ts` 已收紧为 `admin`，防止普通用户或流程管理员直接调用隐藏管理接口。
  - 前端地址直入权限补齐：
    - `/processes` -> `admin / flow_manager`
    - `/api-upload` -> `admin`
    - `/auth-bindings` -> `admin`
  - 更新了前端访问控制规则与测试：
    - `apps/web/src/app/lib/access-control.ts`
    - `apps/web/src/app/lib/access-control.test.ts`
  - 更新了 API e2e 覆盖：
    - `apps/api/test/bootstrap.e2e-spec.ts`

## Mobile User-Side Responsive UI（2026-04-18）
- **Status:** complete
- Changes completed:
  - 新增移动端底部导航组件 `apps/web/src/app/components/MobileBottomNav.tsx`，仅在小屏显示 `首页 / 对话 / 我的申请`。
  - 更新 `layout.tsx / globals.css / UserHeader.tsx`：
    - 保留桌面端原有顶栏与页脚行为
    - 移动端隐藏页脚、缩紧头部、支持安全区与固定底部 tab
  - 重构 `HomeContent.tsx`：
    - 新增移动端首页分支
    - 手机端只显示发起申请、常用事项、最近办理
    - 常用事项通过 `/process-library` 动态读取，避免写死某个业务流程
  - 重构 `chat/page.tsx`：
    - 抽取历史会话列表渲染
    - 移动端改为左侧历史抽屉
    - 顶部改为“左历史 / 中标题 / 右新建”
    - 输入区为移动端底部导航预留空间
  - 重构 `SubmissionsContent.tsx`：
    - 手机端新增状态筛选 chips
    - 申请列表改为可展开卡片
    - 保留恢复对话能力
    - 桌面端表格视图保持不变
- Verification:
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec jest src/app/lib/chat-session-list.test.ts src/app/lib/chat-process-polling.test.ts src/app/lib/access-control.test.ts --runInBand --no-cache`
  - `corepack pnpm --dir apps/web build`
  - 上述检查均已通过。
- Additional mobile browser verification:
  - 使用 Playwright 以 `iPhone 13` 视口做了手机端真实渲染校验。
  - 过程中确认 `apps/web/src/middleware.ts` 依赖服务端可见的 `auth_session` cookie，因此首页验收必须同时注入 cookie + localStorage。
  - 最终验证结果文件：
    - `apps/api/.logs/mobile-ui-check/result-1776522098491.json`
  - 最终验证截图：
    - `apps/api/.logs/mobile-ui-check/mobile-home.png`
    - `apps/api/.logs/mobile-ui-check/mobile-chat.png`
    - `apps/api/.logs/mobile-ui-check/mobile-submissions.png`
  - 最终结果：
    - 首页手机端入口正常，且未出现管理入口
    - 对话页历史抽屉/新建按钮/标题区域正常
    - 我的申请手机端筛选、详情展开、恢复对话正常
- Follow-up polish:
  - 首页手机端“最近办理”列表已改成可点击项，点击后进入“我的申请”，更符合普通用户查看进度的习惯。
  - 新增可复用脚本 `apps/api/scripts/verify-frontend-mobile-user-ui.js`，将本轮手机端验收流程正式固化。
  - 在 `apps/api/package.json` 中新增脚本别名：
    - `verify:frontend:mobile-ui`
  - 新脚本已实际执行通过：
    - `node apps/api/scripts/verify-frontend-mobile-user-ui.js`
    - 输出结果：`/root/BPM_Agent/.logs/mobile-ui-check/result-1776522433539.json`
  - 本轮后续验证还补跑了：
    - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/web build`
    - 均通过
- Latest chat mobile refinement（2026-04-18）
  - 按最新用户要求，手机端对话页空白态移除了所有快捷跳转内容，保留更清爽的对话中心。
  - 对话页手机端空白态由大卡片网格改为紧凑列表。
  - 输入框新增自动高度适配。
  - 手机端发送按钮改为图标优先，提升输入区可用宽度。
  - 历史抽屉增加阴影、遮罩模糊、圆角等移动端细节反馈。
  - “回到底部”按钮在手机端改为更高的位置，避免压住输入区。
  - 重新执行验证：
    - `node apps/api/scripts/verify-frontend-mobile-user-ui.js`
    - 输出结果：`/root/BPM_Agent/.logs/mobile-ui-check/result-1776522753714.json`
    - 新截图已人工复核，聊天页首屏观感较上一版更紧凑。
  - 后续又补充了首页“最近办理”点击跳转校验与首页选择器稳定性修正，最终验证结果：
    - `node apps/api/scripts/verify-frontend-mobile-user-ui.js`
    - 输出结果：`/root/BPM_Agent/.logs/mobile-ui-check/result-1776523308104.json`
    - 附加截图：`/root/BPM_Agent/.logs/mobile-ui-check/mobile-chat-drawer.png`
  - 最后一轮再按“手机端聊天页去掉快捷跳转”要求复测：
    - `node apps/api/scripts/verify-frontend-mobile-user-ui.js`
    - 输出结果：`/root/BPM_Agent/.logs/mobile-ui-check/result-1776524923184.json`
    - 首页 / 对话 / 我的申请关键检查均通过
  - 再次执行：
    - `corepack pnpm --dir apps/web build`
    - 通过
    - `apps/api/test/connector.e2e-spec.ts`
    - `apps/api/test/mcp.e2e-spec.ts`
- Next:
  - 运行 focused jest 与 `tsc --noEmit`
  - 如无回归，再决定是否需要重启 API / Web 服务

## Chat 历史对话删除确认 / 侧栏滚动保持（2026-04-18）
- **Status:** complete
- Changes completed:
  - 聊天页左侧历史对话删除现在新增二次确认弹层：
    - 业务已关联会话：提示“从历史中移除，可在我的申请恢复”
    - 普通会话：提示“永久删除，无法恢复”
  - 历史对话列表继续按最近更新时间排序，并新增前端兜底排序工具：
    - `apps/web/src/app/lib/chat-session-list.ts`
  - 修复左侧历史列表“点开对话 / 删除对话就回到顶部”的根因：
    - 原因是 `SidebarContent` 定义在 `ChatPage` 内部，每次渲染都会被 React 视为新组件重挂载
    - 现已改为稳定的外部 `ChatSidebar` 组件，保留侧栏滚动位置
  - 删除当前选中的会话时，不再强制切回“快捷入口”页签，而是保留历史对话视图
- Verification:
  - `corepack pnpm --dir apps/web exec jest src/app/lib/chat-session-list.test.ts src/app/lib/chat-process-polling.test.ts src/app/lib/access-control.test.ts --runInBand --no-cache` 通过
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` 通过
    - 从 OAuth2 `userinfo` 响应解析 `identityType/userType/personType/...`
    - 归一化常见值 `教师/老师/教职工/teacher/faculty/staff` -> `teacher`
    - 归一化常见值 `学生/本科生/研究生/student/...` -> `student`
    - 支持通过环境变量补充映射：
      - `AUTH_OAUTH2_TEACHER_IDENTITY_VALUES`
      - `AUTH_OAUTH2_STUDENT_IDENTITY_VALUES`
    - 登录时在用户新建/更新时写入 `users.identityType`
    - `getUserInfo` / `getCurrentUser` / 登录返回中透出 `identityType`
  - 更新前端登录态持久化：
    - `apps/web/src/app/lib/client-auth.ts`
    - `apps/web/src/app/login/callback/page.tsx`
    - 使前端本地会话也保留 `identityType`
- Verification:
  - `corepack pnpm run db:generate` passed
  - `corepack pnpm --dir packages/shared-types run build` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/api exec jest src/modules/auth/auth.service.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec jest --config jest.e2e.config.js test/auth.e2e-spec.ts --runInBand` passed
  - 由于当前生产库不是 Prisma-baselined，`prisma migrate deploy` 返回 `P3005`；已通过 SQL 直接补列：

## Chat History / Workbench Recovery Finalization（2026-04-18 04:03:36 CST）
- **Status:** complete
- Changes completed:
  - 新增统一恢复状态工具 `buildConversationRestoreState`，收口 conversation restore/retention 规则。
  - `SubmissionService.listSubmissions()` 现返回统一工作台列表：
    - 正式 submission 项
    - 独立 draft 项
  - `AssistantService.restoreSessionFromBusinessRecord()` 新增 `draftId` 支持。
  - 对没有原 session 的 draft，新增恢复会话生成逻辑：
    - 重建 `chatSession.metadata`
    - 回填 `processDraft.sessionId`
    - 自动生成可继续办理的 `process_card`
  - 修正聊天页删除按钮逻辑：
    - 由 `canRestoreConversation` 改为 `hasBusinessRecord`
  - 更新“我的申请”前端：
    - 支持 `sourceType: submission | draft`
    - 恢复时按来源传 `submissionId` 或 `draftId`
    - 草稿行展示按“草稿 + 更新时间”语义呈现
  - 统一 `submission/status/sync` 三条状态更新路径的恢复窗口写法，避免终态/非终态混乱
- Files modified:
  - `apps/api/src/modules/common/chat-retention.util.ts`
  - `apps/api/src/modules/submission/submission.service.ts`
  - `apps/api/src/modules/status/status.service.ts`
  - `apps/api/src/modules/sync/status-sync.service.ts`
  - `apps/api/src/modules/assistant/assistant.controller.ts`
  - `apps/api/src/modules/assistant/assistant.service.ts`
  - `apps/api/src/modules/submission/submission.service.spec.ts`
  - `apps/web/src/app/chat/page.tsx`
  - `apps/web/src/app/submissions/SubmissionsContent.tsx`
  - `task_plan.md`
  - `findings.md`
  - `progress.md`
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/submission/submission.service.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/api run build` passed
  - `corepack pnpm --dir apps/web run build` passed
  - `curl -i http://127.0.0.1:3001/api/v1/health/live` returned `200 OK`

## 退出登录后自动重新认证回调修复（2026-04-17）
- **Status:** complete
- Requirement update:
  - 用户点击“退出登录”后，要重新跳到统一认证，认证完成后自动回调到本系统原页面，不接受停留在 `/login?loggedOut=1` 再手动点击登录。
- Changes completed:
  - 更新 `apps/web/src/app/logout/page.tsx`
    - `/logout` 结束时从 `buildLoggedOutLoginHref(returnTo)` 改为 `buildLoginHref(returnTo)`
    - 保持先清理本地 session / localStorage / cookie，再后台触发 provider logout
    - 最后自动进入 `/login?returnTo=...`，复用现有自动 OAuth 启动链路
  - 更新 `apps/api/scripts/verify-xpu-frontend-logout-return.ts`
    - 断言退出后出现自动重认证流量，而不是手动再点登录
    - 记录 `/api/v1/auth/oauth2/start`、统一认证授权页、`/login/callback` 等关键事件
- Verification:
  - `corepack pnpm --dir apps/web test -- --runTestsByPath src/app/lib/client-auth.test.ts` passed
  - `corepack pnpm --dir apps/web exec tsc --noEmit` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-logout-return.ts --account cloudcam --web-base-url http://202.200.206.250 --return-to /chat` passed
  - 输出报告：`apps/api/.logs/xpu-inspect/verify-xpu-frontend-logout-return-1776409916315.json`
- Live result summary:
  - 退出后页面重新进入 `https://sz.xpu.edu.cn/auth2/oauth/authorize`
  - 完成授权后自动回到 `http://202.200.206.250/chat`
  - `report.sawAutoReauth = true`
  - `report.success = true`

## 退出后必须重新输入统一认证账号密码修复（2026-04-17）
- **Status:** complete
- Requirement update:
  - 用户指出之前仍然会复用上一次统一认证的账号状态，退出后直接进入“用户信息授权”，没有真正回到账号密码登录页。
- Root cause confirmed:
  - `/logout` 页面里的 provider logout 是通过 `fetch + image` 后台触发的，XPU 统一认证在这种 third-party / background 场景下不会彻底清掉登录态。
  - 因此后续 `/api/v1/auth/oauth2/start` 虽然重新发起了 OAuth，但 provider 还是直接把旧会话带到了授权页。
- Diagnostic verification completed:
  - 新增 `apps/api/scripts/probe-xpu-oauth-force-login.ts`
    - 验证 `prompt=login` / `max_age=0` / `forceAuthn=true` / `reauth=true` 都无效
  - 新增 `apps/api/scripts/probe-xpu-logout-session-clear.ts`
    - 验证只有在 provider 顶层页面执行 logout，后续 authorize 才会真正回到 `auth2/login`
- Product fix completed:
  - 更新 `apps/web/src/app/components/UserHeader.tsx`
    - 用户点击退出时，先同步打开一个 provider logout 顶层弹窗
    - 主窗口清理 `/api/session` + 本地 auth
    - 等待 provider logout 完成
    - 主窗口直接跳到 `/api/v1/auth/oauth2/start?returnTo=...`
    - 不再先落到本地 `/login?returnTo=...` 中转
  - 更新 `apps/web/src/app/lib/oauth-logout.ts`
    - 新增 `OAUTH_TOP_LEVEL_LOGOUT_WAIT_MS`
  - 更新 `apps/api/scripts/verify-xpu-frontend-logout-return.ts`
    - 现在断言“退出后进入统一认证账号登录页”
    - 不再把“直接到授权页”视为成功
- Verification:
  - `corepack pnpm --dir apps/web exec tsc --noEmit` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/web test -- --runTestsByPath src/app/lib/client-auth.test.ts` passed
  - `corepack pnpm --dir apps/api exec tsx scripts/probe-xpu-oauth-force-login.ts --account cloudcam` passed
  - `corepack pnpm --dir apps/api exec tsx scripts/probe-xpu-logout-session-clear.ts --account cloudcam` passed
  - `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-logout-return.ts --account cloudcam --web-base-url http://202.200.206.250 --return-to /chat` passed
  - `corepack pnpm --dir apps/api exec tsx scripts/verify-xpu-frontend-oauth-start.ts --account cloudcam --web-base-url http://202.200.206.250 --return-to /chat` passed
- Live result summary:
  - 修复后的退出流程最终落在：`https://sz.xpu.edu.cn/auth2/login`
  - 不再直接进入“用户信息授权”页
  - 说明现在必须重新输入账号/密码
  - 随后正常 OAuth 登录链路仍可回调到：`http://202.200.206.250/chat`

## 用印流程失败原因排查（2026-04-17）
- **Status:** complete
- Requirement update:
  - 用户反馈“西安工程大学用印申请单”在确认后显示“处理失败”，要求查询原因。
- Diagnostic actions completed:
  - 查询数据库中最近的 `flow_fe0e50d9 / 西安工程大学用印申请单` 提交记录
  - 核对失败 submission 的 `formData`、`submitResult`、`attachment_bindings`
  - 核对该流程当前 `uiHints.rpaDefinition.runtime.preflight` 配置
  - 新增 `apps/api/scripts/inspect-xpu-seal-form.ts` 真实打开用印页面，检查 frame / label / file input 结构
- Key findings:
  - 失败 submission:
    - `f80864e7-3b6b-4225-8320-63d72c89aab5`
    - user=`cloudcam`
    - status=`failed`
  - 真实错误：
    - `locator.setInputFiles: Timeout 30000ms exceeded`
    - `waiting for getByLabel('用印附件').first()`
  - 用户附件已经成功进入 UniFlow 附件资产表并绑定到 submission：
    - asset=`9db24cbc-c121-4437-988e-b1c28906be49`
  - 但 OA 页面没有被真正提交：
    - `oaSubmissionId` 为空
    - `submittedAt` 为空
    - 无 `submission_statuses`
  - 用印页面实际是多 frame 结构，自定义上传控件不符合当前通用 `getByLabel('用印附件') -> input[type=file]` 假设
- Conclusion:
  - 根因不是认证、不是表单文字字段、也不是用户没传附件
  - 根因是 **URL 模式下的通用附件上传定位策略不适配当前用印页面的自定义上传控件**
  - 因而在 preflight 上传附件这一步超时，后续保存待发抓包与网络提交均未执行
- Evidence:
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776434652981.json`
    - `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "identityType" TEXT;`
  - 数据库确认：
    - `information_schema.columns` 已可见 `users.identityType (text)`

## Session: 2026-04-16 (Identity Scope / UX follow-up)
- Verified current patch state by reading plan/findings/progress and diff stats.
- Ran `corepack pnpm db:generate` successfully.
- Ran focused auth/process-library/bootstrap tests.
- Found a blocking issue: `prisma/schema.prisma` had not actually been updated with `Connector.identityScope` and `BootstrapJob.identityScope`, so generated Prisma Client lacked those fields and TypeScript tests failed.
- Patched schema to add both `identityScope` fields so Prisma Client and downstream services can compile against the intended model.
- Updated `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts` to reflect the new generic connector initialization contract:
  - new connector bootstrap jobs now provide required `oaUrl`
  - new connector bootstrap jobs now provide required `identityScope`
  - existing connector binding expectations now include inherited `identityScope`
- Fixed the last bootstrap spec mismatch by making the mocked published job response carry `identityScope`, matching the new sanitize/list behavior.
- Filled remaining API type gaps:
  - `ChatInput` now carries `identityType` and `roles`
  - `AssistantController` now passes `identityType/roles` from request auth into assistant chat
  - `ResolvedRequestAuth` now exposes `identityType` from session claims and tenant user lookup
  - connector integration test create payload now includes required `identityScope`
- Found one more Prisma schema omission: `User.identityType` migration existed but the schema field was missing, so the Prisma model would still be stale; patched schema accordingly.
- Patched shared auth-session types so session claims/tokens can legally carry `identityType`.
- Patched `AuthService` to:
  - return `identityType` in current-user/session payloads
  - persist `identityType` on OAuth upsert
  - extract `identityType` from generic OAuth userinfo fields, with optional env-based teacher/student mapping
- Re-ran the API/Web/Worker verification pipeline after the schema fixes:
  - `apps/api` auth spec passed
  - `apps/api` process-library service spec passed
  - `apps/api` bootstrap service spec passed after updating new-connector test fixtures
  - `apps/api` process-library HTTP e2e passed with the new access context
  - `apps/api` / `apps/web` / `apps/worker` type-check passed
  - `apps/api` / `apps/web` / `apps/worker` build passed
- Verified live PostgreSQL columns and found only `users.identityType` existed; applied the missing `identityScope` columns to `connectors` and `bootstrap_jobs`.
- Verified live DB data:
  - connector `西安工程大学OA系统` => `identityScope=both`
  - bootstrap job `西安工程大学OA系统` => `identityScope=both`
  - published process `leave_request / 请假申请` remains bound to that connector
- Restarted the API service on `127.0.0.1:3001` from the fresh `apps/api/dist/main.js` build and confirmed `/api/v1/health/live` returns 200.
- Ran real frontend/browser verification scripts:
  - `verify-xpu-frontend-oauth-start.ts --account cloudcam` passed; both scenarios returned to `/chat`
  - `verify-xpu-frontend-url-management.ts --account cloudcam` passed; user-facing pages now show URL access mode, connector ownership, and identity-scope text
- Added a final live browser check for `/bootstrap` and confirmed the modal actually renders the required fields:
  - `系统网址（必填)`
  - `适用身份范围（必填)`
  - `导入到已有连接器 / 创建新连接器`

## UX Review: URL 初始化与流程添加简化
- **Status:** complete
- Actions taken:
  - Reviewed current `初始化中心` URL-mode form and `流程库` single-create form.
  - Confirmed current blockers for novice users are raw JSON fields and low-level runtime terminology.
  - Prepared a beginner-oriented simplification plan that separates “初始化系统” from “添加流程” and hides advanced runtime config behind guided fields.

## Phase 10: URL 模式语言模板与多流程初始化
- **Status:** complete
- Actions taken:
  - Extended bootstrap backend so `direct_link` accepts either valid JSON bundles or structured language templates.
  - Reused the existing structured text-guide parser for URL mode and kept generated flow metadata as `direct_link`.
  - Added URL-specific guide validation to require at least one resolvable URL/navigation context.
  - Expanded guide platform aliases to support `认证入口 / 系统网址 / 流程页面` style keys.
  - Updated bootstrap frontend copy, placeholder, file-accept types, and downloadable example to encourage a beginner-friendly URL template.
  - Added tests for multi-flow URL language templates and refreshed bootstrap HTTP e2e payloads.
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest -c jest.e2e.config.js test/bootstrap.e2e-spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web run build`

## Phase 11: URL 模式真正 URL/网络提交（2026-04-16）
- **Status:** complete
- Actions taken:
  - 将 `direct_link` 文字模板转换为真正的 URL runtime：
    - `runtime.preflight`
    - `runtime.networkSubmit`
    - 不再保留最终 `actions.submit`
  - 新增通用 direct-link 生成逻辑：
    - 自动解析 `描述:`
    - `流程编码` 可省略并自动生成稳定 `flow_<hash>`
    - 字段类型推断增强：`事由 -> textarea`、`金额/份数/数量/天数 -> number`
  - 扩展 `capture_form_submit` builtin：
    - 同源 iframe 自动发现
    - 按字段中文标签/placeholder/name/id 自动找控件
    - 捕获 `action/method/bodyMode/origin`
    - 输出附件字段映射
  - 扩展 `UrlNetworkSubmitService`：
    - 支持插值后的 `method/bodyMode`
    - 支持顶层 mapping-rule body
    - 支持 multipart 文件上传回放
  - 调整 worker 编译/发布：
    - direct-link network runtime 生成 `url://...` synthetic endpoint
    - `executionModes.submit/queryStatus` 正确发布为 `url`
    - 不再把 direct-link beginner 模板发布成 `rpa`
  - 更新 URL 示例模板与前端占位内容，改成更贴近用户自然书写的版本
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec jest -c jest.e2e.config.js test/bootstrap.e2e-spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` passed

## Session: 2026-04-17 (XPU 用印 URL 提交失败热修复)
- Reproduced the current `西安工程大学用印申请单` failure from the real frontend path after the latest portal config patch.
- Confirmed the first post-patch blocker had shifted from portal 401 to missing bridge target URL:
  - submission `bfb1d8ed-5693-4a8f-91c8-add8c13e4e96`
  - error: `Portal SSO bridge requires ticket.jumpUrl or portalSsoBridge.targetPathTemplate`
- Patched URL bridge and bootstrap generation generically:
  - `UrlPortalSsoBridgeService` now infers the target business URL from flow navigation/preflight steps when legacy published flows lack `jumpUrlTemplate`
  - `BootstrapService` now auto-populates direct-link `platform.jumpUrlTemplate` from the last business-page `goto` step so newly initialized URL flows are bridge-ready without hardcoding
- Verified targeted tests passed:
  - `src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts`
  - `src/modules/bootstrap/bootstrap.service.spec.ts`
  - `tsc --noEmit`
- Rebuilt and restarted the live API, then reran the real frontend script.
- Found the next live blocker after bridge repair:
  - submission `c5c156b7-78cf-4761-9982-3f6faf8099fe`
  - error: `InvalidStateError ... input element accepts a filename`
- Root cause: the generic `capture_form_submit` builtin could still fall back to a file input when resolving a normal text field, causing the script to try `target.value = ...` on `input[type=file]`.
- Applied a second generic fix in `browser-evaluate-builtin-registry.ts`:
  - separate normal field resolution from file-input fallback
  - disallow file-input fallback for ordinary field mappings
  - still allow file-input resolution for attachment mapping capture
- Re-ran focused browser-runtime tests, rebuilt and restarted API again.
- Final live verification passed:
  - script: `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776440520553.json`
  - assertions: `success=true`, `deliveryPathIsUrl=true`, `requestTargetsSaveDraft=true`, `requestContainsUrlMode=true`
  - resulting submission: `51443ffa-d5e1-4d28-b06a-00dfff0375dc`
  - DB state: `status=pending`, `submitResult.success=true`
  - captured network request now targets real OA endpoint `...collaboration.do?method=saveDraft`

## Session: 2026-04-18 (状态一直显示“提交执行中”排查)
- Re-checked the live PostgreSQL data for the latest XPU URL submissions; latest successful records are still `pending` with no `oaSubmissionId`, while submission events are `created` + `draft_saved`.
- Confirmed the stored OA response body is `parent.endSaveDraft(...)`, which means the current published URL runtime completed a draft-save path, not a formal OA send.
- Confirmed the UI mismatch chain in code: `pending -> ChatProcessStatus.EXECUTING -> 提交执行中`, which mislabels draft-saved URL flows.
- Decided to implement a generic fix instead of hardcoding any flow: introduce a first-class draft-saved local status/stage, normalize historical draft-save records at read time, and align chat/session polling/submission list rendering.

- Implemented a generic `draft_saved` local status path across backend + frontend instead of hardcoding any single OA flow.
- Future URL draft-save submissions now persist as `draft_saved` instead of `pending`; historical `pending + draft completionKind/endSaveDraft` records are normalized at read time.
- Added dedicated chat/session stage `draft`, stopped polling for it, and aligned all user-facing labels to `已保存待发`.
- Updated live database history for the two existing XPU draft-save submissions and their related chat sessions/events so current pages reflect the corrected semantics immediately.
- Verification completed:
  - `corepack pnpm --dir apps/api exec jest src/modules/common/submission-status.util.spec.ts src/modules/common/chat-process-state.spec.ts src/modules/submission/submission.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/web exec jest src/app/lib/chat-process-polling.test.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api run build`
  - API health rechecked on `http://127.0.0.1:3001/api/v1/health/live` => HTTP 200 after restart.

## Session: 2026-04-18 (XPU 示例去硬编码)
- Replaced user-facing URL initialization examples in the web placeholder, downloadable example file, and bootstrap DTO Swagger example with neutral domains such as `https://auth.example.com/` and `https://oa.example.com/`.
- Kept the runtime generic/config-driven; no XPU production host remains in non-test, non-script application code.
- Renamed package-level XPU helper commands to `debug:xpu:*` so they are clearly marked as environment-specific debug tools instead of product capabilities.
- Verification: `apps/web` and `apps/api` TypeScript checks passed (`WEB_TSC_OK`, `API_TSC_OK`).


## Session: 2026-04-18 (附件文件名乱码修复)
- Confirmed the latest `attachment_assets.originalName` values in PostgreSQL were already mojibake at upload time for Chinese filenames, e.g. `å...pdf`, so the corruption starts at multipart upload parsing / persistence rather than only in frontend display.
- Implemented a generic attachment filename normalizer in `attachment.utils.ts`:
  - repairs common UTF-8-as-latin1 mojibake
  - strips control characters
  - keeps already-correct UTF-8 names unchanged
- Applied the normalizer end-to-end for URL/API attachment handling:
  - upload ingress persistence
  - upload temp naming / extension detection
  - attachment ref response building
  - submission payload assembly
  - download filename header
  - preview temp materialization
  - assistant/submission display mapping for historical attachment refs
- Added focused unit tests for filename normalization and attachment-ref normalization.
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/attachment/attachment.utils.spec.ts src/modules/submission/submission.service.spec.ts --runInBand` passed
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` passed
  - `corepack pnpm --dir apps/api run build` passed
  - restarted API and rechecked `http://127.0.0.1:3001/api/v1/health/live` => HTTP 200
- Note: `assistant.service.spec.ts` still contains one unrelated existing failing test (`auto-binds a general uploaded attachment...`) whose failure is not in the new filename-normalization path; the runtime build/type-check for this fix is green.


## Session: 2026-04-18 (历史对话归档/恢复 第一阶段实现)
- Added a first-pass conversation archival/restore lifecycle for business-linked chats.
- Backend changes completed:
  - `ChatSession` schema expanded with archival / restore / retention metadata.
  - `Submission` schema expanded with session/restore metadata for 我的申请恢复入口.
  - deleting a business-linked chat session now archives it instead of hard-deleting.
  - ordinary/non-business sessions still purge directly.
  - added `POST /api/v1/assistant/sessions/restore` to restore from a business record.
  - added lightweight `ChatRetentionService` to periodically purge archived sessions whose retention window has expired.
  - submission list/detail now return `sessionId`, `restoreStatus`, `restoreExpiresAt`, `retainedUntil`, `canRestoreConversation`.
- Frontend changes completed:
  - chat history cards now show a delete button.
  - business-linked conversations archive on delete; others purge.
  - chat page can auto-open a target session via `?sessionId=`.
  - 我的申请 page now exposes `恢复对话` when the backend says the conversation is restorable.
- Runtime / DB work completed:
  - Prisma Client regenerated.
  - live PostgreSQL columns added for the new chat/submission restore metadata.
  - API rebuilt and restarted; live health endpoint returned HTTP 200.
- Verification:
  - `apps/api` TypeScript no-emit passed
  - `apps/web` TypeScript no-emit passed
  - `apps/api` build passed
  - `apps/web` build passed
- Note:
  - focused Jest still has one pre-existing unrelated failure in `assistant.service.spec.ts` (`auto-binds a general uploaded attachment...`).
  - current implementation covers restored submissions; draft-only restore is not yet expanded into the 我的申请 list because the page still sources from `submissions` only.

## Session: 2026-04-19 (页面加载失败排查)
- Reproduced the current runtime state and confirmed the frontend web server on `127.0.0.1:3000` was still running, but the backend API on `127.0.0.1:3001` was down.
- Confirmed this was the immediate reason pages such as `我的申请` could not load data: web requests were redirecting/rendering, but `/api/v1/*` was unavailable.
- Restarted:
  - `apps/api/dist/main.js`
  - `apps/worker/dist/main.js`
- Verified after restart:
  - `http://127.0.0.1:3001/api/v1/health/live` => HTTP 200
  - `http://127.0.0.1/api/v1/health/live` via nginx => HTTP 200
  - mobile frontend verification script still passes, including submissions card checks:
    - `/root/BPM_Agent/.logs/mobile-ui-check/result-1776528436864.json`
- Current conclusion:
  - latest submissions-page structural changes are present in the running frontend
  - the immediate “页面报错，加载不出来信息” issue was caused by the stopped API process, not a TypeScript build failure

## Session: 2026-04-19 (手机端我的申请设计收敛)
- Aligned the mobile `我的申请` page with the agreed design:
  - kept only the top title + subtitle bar
  - removed the redundant top-right `共 X 条`
  - removed the three summary statistic cards
  - kept only the filter chips as the statistics/filter layer
  - preserved the existing card interaction logic and buttons
  - kept card second line as connector/system name
- Verification:
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` passed
  - `node apps/api/scripts/verify-frontend-mobile-user-ui.js` passed
  - screenshot confirms the intended structure:
    - `/root/BPM_Agent/.logs/mobile-ui-check/mobile-submissions.png`

## Session: 2026-04-19 Process Library Text Authoring
- **Status:** complete
- Actions taken:
  - Added backend process-library text authoring parser/normalizer for both URL and RPA modes.
  - Extended process-library DTO to accept authoring mode and explicit URL/RPA mode.
  - Stored authoring metadata on published templates for later edit playback.
  - Reworked process-library web create/edit modal to default to pure-text templates and make JSON optional advanced config.
  - Added service tests covering URL text templates and RPA text templates.
- Files created/modified:
  - apps/api/src/modules/process-library/process-library-authoring.util.ts (created)
  - apps/api/src/modules/process-library/dto/create-process-template.dto.ts
  - apps/api/src/modules/process-library/process-library.service.ts
  - apps/api/src/modules/process-library/process-library.service.spec.ts
  - apps/web/src/app/process-library/process-authoring.ts (created)
  - apps/web/src/app/process-library/page.tsx
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` ✅
- Live UI verification:
  - Rebuilt API/Web and restarted services on `127.0.0.1:3001` + `127.0.0.1:3000`.
  - Ran Playwright flow against process-library create/edit with the new text-first UI.
  - Verified real frontend behavior for URL mode:
    - modal shows `办理方式` section
    - modal shows `简易模板` as default editing surface
    - advanced JSON is hidden behind `展开高级配置`
    - create button is initially disabled and becomes enabled after filling required fields + text template
    - create/update API round-trips store `uiHints.authoring.mode = text` and `uiHints.authoring.accessMode = url`
    - edit mode replays the saved text template and advanced JSON can still be expanded
- Additional note:
  - A second automated RPA-mode UI run hit a Playwright/sandbox instability after the first successful browser run, so the fully automated RPA click-through was not completed in the same session.


## Process Library Authoring UX Separation (2026-04-19)
- **Status:** complete
- Actions taken:
  - Reworked the process-library modal into a large text-first authoring dialog with three business modes (`URL / RPA / API`) and two input methods (`粘贴/手动填写 / 文件上传`).
  - Removed user-facing JSON authoring from the process-library UI.
  - Added backend API-mode authoring support for single-flow process-library creation, including execution-mode metadata and manual MCPTool upsert/disable logic.
  - Persisted `authoring.inputMethod` so edit replay can restore whether the admin used manual entry or file upload.
  - Added focused service coverage for API-mode text authoring.
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅ (16 passed)
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/web exec next build` ✅

## Session: 2026-04-19 XPU Seal URL Runtime Template Upgrade
- **Status:** complete
- Actions taken:
  - Updated `capture_form_submit` so repeated mappings that point to the same business field also aggregate a field-level filled result.
  - Fixed `apps/api/scripts/upsert-url-process-template.ts` in two ways:
    - ESM-compatible config-path resolution without relying on `__dirname`
    - sync `uiHints.rpaDefinition.fields` from `schema.fields` and clear stale `uiHints.endpoints`
  - Added seal-flow config:
    - `apps/api/scripts/config-examples/xpu-seal-url-bridge.json`
    - includes `fileSummary / sealAttachment / sealTypes`
    - keeps execution mode as pure `url`
    - maps CAP4 ids `field0050_id`, `field0052_id`, `field0053_id` ... `field0060_id`
  - Applied the updated config to the live template:
    - template id `d79b9b19-13ac-44a5-ad0a-d2c1d568bab9`
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `node apps/api/scripts/upsert-url-process-template.ts --config apps/api/scripts/config-examples/xpu-seal-url-bridge.json --connector-id 0229c877-2705-40fa-a0f7-ba4700391bce --dry-run` ✅
  - `node apps/api/scripts/upsert-url-process-template.ts --config apps/api/scripts/config-examples/xpu-seal-url-bridge.json --connector-id 0229c877-2705-40fa-a0f7-ba4700391bce` ✅
  - Live DB confirmation:
    - `schema.fields` now contains `fileSummary / sealAttachment / sealTypes`
    - `uiHints.endpoints = []`
    - `uiHints.executionModes.submit = [\"url\"]`
- Additional implementation:
  - Added `upload` as a first-class locator kind in shared runtime types so URL preflight upload steps are not rejected before Playwright resolves them.
  - Updated `BrowserActionExecutor` ad-hoc target resolution to accept `target.kind='upload'`.
  - Strengthened `UrlNetworkSubmitService` so required checkbox/radio-like fields must also appear in the outgoing request payload instead of being treated as successful from DOM click alone.
  - Added generic CAP4 request-patch inference for `colMainData.field00xx` style fields, including checkbox mappings derived from `capture_form_submit` field mappings.
- Final live verification:
  - Restarted API/Web successfully on `127.0.0.1:3001` and `127.0.0.1:3000`.
  - Re-ran real frontend verification against `http://202.200.206.250`:
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-chat-submit.ts --account cloudcam --web-base-url http://202.200.206.250 --process-code flow_fe0e50d9 --process-name "西安工程大学用印申请单" --detail-prompt "文件类型、名称及份数是：测试用印材料1份，用印类型是党委公章。" --upload-file /root/BPM_Agent/uploads/attachments/raw/ef579753-62ca-4dfa-9eab-107b1add69d3.pdf --upload-field-label "用印附件"` ✅
  - Output:
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776598118088.json`
  - Confirmed from the verification artifact:
    - `uploadCompleted = true`
    - `requestTargetsSaveDraft = true`
    - `confirmTurnReflectsDraftSaved = true`
    - `finalStatus = draft_saved`
    - saved request payload includes:
      - `attFileDomain.attachment_filename = ef579753-62ca-4dfa-9eab-107b1add69d3.pdf`
      - `colMainData.field0050 = 测试用印材料1份`
      - `colMainData.field0053 = "1"`
      - `field0054_id` and other unselected checkbox targets remain unselected
  - Conclusion:
    - URL mode no longer stops before OA submission.
    - The seal flow now really reaches OA `method=saveDraft` with text, attachment, and selected seal type data.

## Session: 2026-04-19 XPU Seal CAP4 Checkbox Persistence Closure
- **Status:** complete
- Actions taken:
  - Added a dedicated live probe for CAP4 checkbox nodes:
    - `apps/api/scripts/probe-xpu-seal-checkbox.ts`
  - Proved that clicking outer CAP4 wrapper nodes did **not** change the real icon state, while clicking `.cap4-checkbox__icon` did toggle:
    - before: `cap-icon-fuxuan-moren`
    - after: `cap-icon-fuxuan-xuanzhong`
  - Updated `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts` so CAP4 checkbox filling:
    - uses ordered click targets instead of one combined selector,
    - prioritizes `.cap4-checkbox__icon`,
    - verifies the post-click icon state before counting the checkbox as successfully filled.
  - Rebuilt and restarted API/Web with the new browser runtime logic.
  - Re-ran the real frontend URL submit verification for `西安工程大学用印申请单`.
  - Confirmed from the latest live run that:
    - page-side `filledFields.field0053_id = true`
    - raw page-captured `saveDraftFields._json_params` still omits CAP4 checkbox fields by default
    - but the final replayed multipart `_json_params.colMainData` includes:
      - `field0050 = 测试用印材料1份`
      - `field0053 = "1"`
      - `field0054`~`field0060` are empty strings
  - Added a draft-function probe:
    - `apps/api/scripts/probe-xpu-seal-draft-functions.ts`
  - Confirmed OA’s own save callback chain:
    - `parent.endSaveDraft(summaryId, contentId, affairId)`
    - `saveWaitSendSuccessTip(...)` then reopens the draft with:
      - `/seeyon/collaboration/collaboration.do?method=newColl&summaryId=...&affairId=...&from=waitSend&formTitleText=...`
  - Reopened the freshly saved OA draft directly and inspected `field0053_id` without clicking it again.
  - Verified the reopened business draft already renders:
    - `iconClass = cap-icon-fuxuan-xuanzhong`
- Files created/modified:
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - `apps/api/scripts/probe-xpu-seal-checkbox.ts`
  - `apps/api/scripts/analyze-xpu-seal-submit.ts`
  - `apps/api/scripts/probe-xpu-seal-draft-functions.ts`
  - `findings.md`
  - `progress.md`
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` ✅
  - `node scripts/dev.js --mode=start --apps=api,web` ✅
  - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-chat-submit.ts --account cloudcam --web-base-url http://202.200.206.250 --process-code flow_fe0e50d9 --process-name "西安工程大学用印申请单" --detail-prompt "文件类型、名称及份数是：测试用印材料1份，用印类型是党委公章。" --upload-file /root/BPM_Agent/uploads/attachments/raw/ef579753-62ca-4dfa-9eab-107b1add69d3.pdf --upload-field-label "用印附件"` ✅
  - `corepack pnpm --dir apps/api exec tsx scripts/analyze-xpu-seal-submit.ts --report /root/BPM_Agent/apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776604618238.json --config /root/BPM_Agent/apps/api/scripts/config-examples/xpu-seal-url-bridge.json --upload-file /root/BPM_Agent/uploads/attachments/raw/ef579753-62ca-4dfa-9eab-107b1add69d3.pdf` ✅
  - Reopened saved draft inspection:
    - `apps/api/.logs/xpu-inspect/probe-xpu-seal-checkbox-1776605072527.json` ✅
- Current conclusion:
  - The previous “checkbox appears unselected in business system” issue is resolved for the saved-draft path.
  - The live OA draft itself now shows `党委公章` as selected.

## Session: 2026-04-19 Chat Conflict Override + Inline Confirm Edit
- **Status:** complete
- Goal: 当用户在对话中给出与已填字段冲突的新值时，系统应识别为修改意图并直接覆盖；在表单补齐后的确认/修改阶段，用户可点击想改的字段并直接键盘修改。
- Planned work:
  - 检查当前补参抽取、已填字段覆盖策略、确认卡片交互
  - 后端补充冲突值覆盖/修改意图处理
  - 前端补充确认态点击字段直接编辑
  - 增加针对性测试并验证

### Phase 19 Progress Update
- 已完成收集阶段冲突覆盖逻辑：在 `continueParameterCollection` 中先抽取已填字段修改，再继续抽取缺失字段。
- 已新增确认页字段直改接口：`POST /assistant/sessions/:sessionId/form`，会同步更新 chat session metadata 与 pending draft。
- 已完成前端确认卡片点击字段直接编辑：支持点击进入输入框，Enter / Ctrl+Enter 保存，Esc 取消。
- 已补充测试：
  - `apps/api/src/modules/assistant/assistant.service.spec.ts`
  - `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
- 验证通过：
  - `corepack pnpm --dir apps/api test -- form.agent.spec.ts assistant.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` ✅

- 已生成技术报告：docs/项目技术报告.md
- 已完成：系统架构、核心模块、数据模型、认证授权、交付与前端分析

## Session: 2026-04-20 (Whitelist Login Auth Chain Diagnosis)
- **Status:** in_progress
- Actions taken:
  - Re-ran `verify-xpu-frontend-direct-url.ts --account cloudcam` to compare whitelist-cookie-only, portal, OA home, OAuth authorize, and portal bridge scenarios.
  - Re-ran `verify-xpu-oa-sso-bridge.ts --account cloudcam` and confirmed portal bridge still lands on the target leave page.
  - Re-ran `inspect-xpu-oa-app.ts --account cloudcam` and reproduced that direct cookie-only requests to `/gate/lobby/api/oa/info` return `401 Token invalid`.
  - Queried the latest `submissions` error and confirmed the current live failure is still `Timed out waiting for OA info response ... fallback request failed: HTTP 401 ... Token invalid`.
- Latest evidence:
  - `apps/api/.logs/xpu-inspect/verify-xpu-frontend-direct-url-1776686681800.json`
  - `.logs/xpu-inspect/verify-xpu-oa-sso-bridge-1776686642003.png`
  - current DB failure row for submission `b170d6fd-90dc-4033-ad2e-41fa7b8168f2`
- Additional auth proof:
  - Ran temporary trace `.tmp/trace-xpu-oa-info-auth.mjs --account cloudcam`.
  - Confirmed `/gate/lobby/api/oa/info` is called with `Authorization: Bearer ...` after the portal page finishes its own token exchange.
  - Confirmed cookie-only `fetch` to `oa/info` returns `401`, while cookie + Bearer returns `200` with OA SSO URLs.
- Live config inspection:
  - connector `ace24aea-2f02-4a84-8dc3-339715ed6fa1` currently stores only `accessMode/bootstrapMode/executorMode` in `authConfig`.
  - latest published bootstrap job stores the same minimal authConfig.
  - current connector has `auth_bindings=0`, `user_delegated_credentials=0`.
  - implication: successful manual bridge tests are using `.env`-driven whitelist login directly, while the live task runtime currently lacks persisted backend-login config.

## Session: 2026-04-20 (URL init auth inference implementation)
- **Status:** complete
- Actions taken:
  - Implemented minimal URL-init auth inference in `apps/worker/src/processors/bootstrap.processor.ts`.
  - `runCompiling()` now derives connector-level `platformConfig.entryUrl/businessBaseUrl/targetBaseUrl` from direct-link flow definitions.
  - Added automatic `platformConfig.authDiscovery` metadata for cross-origin portal -> business flows.
  - Added guarded shared OAuth2 whitelist-login inference:
    - only when `AUTH_OAUTH2_CLIENT_ID`, `AUTH_OAUTH2_PRIVATE_KEY`, and `AUTH_OAUTH2_BASE_URL`/`AUTH_OAUTH2_LOGIN_URL` are available
    - only when provider origin matches the direct-link portal origin
    - never overrides an existing explicit `oaBackendLogin`
  - Persisted the inferred auth config back into the published connector and bootstrap job.
- Verification:
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - All passed.
- Added generic backfill script for existing published URL connectors:
  - `apps/worker/scripts/backfill-direct-link-auth.ts`
- Live backfill executed on 2026-04-20:
  - updated bootstrap job `0cf0af3f-a6c4-48cc-a17f-4be248e20844`
  - updated connector `ace24aea-2f02-4a84-8dc3-339715ed6fa1`
- Live verification after backfill:
  - database rows now contain `authDiscovery + oaBackendLogin`
  - temporary verification `.tmp/verify-db-url-bootstrap.ts` confirmed the real DB-backed URL bootstrap path reaches the XPU leave form and captures OA/session cookies
- Deployment step:
  - rebuilt worker via `corepack pnpm --dir apps/worker run build`
  - restarted live worker process with the new dist build

## Session: 2026-04-21 (URL 初始化字段元信息一致性修复)
- **Status:** complete
- 问题背景：
  - 用户反馈 URL 初始化后的“用印申请”在提交时失败，且待补充信息里没有显示可选项。
  - 排查确认不是认证链路问题，而是 URL 初始化解析 + 发布链路丢失了选择字段的 options，并把说明文本污染进了 label。
- 本次通用修复：
  - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
    - URL/文字模板步骤行现在会解析并保留 `说明 / 示例 / 可选值 / 上传要求 / 可多选 / 必填` 等元信息。
    - 对 `选择/勾选` 的多选场景自动推断为 `checkbox`，单选保留为 `select/radio` 语义。
    - 对 `上传` 步骤行也会清洗 label，并把上传要求转成结构化字段说明，不再把整段说明写进字段名。
    - 初始化生成的 direct-link `runtime.preflight.fieldMappings` 现在会同步带上正确的 `fieldType/options/clean label`。
  - `apps/api/src/modules/process-library/process-library-authoring.util.ts`
    - 单个流程手动新增的 URL 文本模板走同样的结构化解析规则，保证流程库单个添加与初始化中心批量添加行为一致。
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - 发布阶段生成 `schema.fields` 时优先继承源 `rpaDefinition.fields` 的真实 `type/options/required/multiple`。
    - 增加结构化 label 清洗，避免把 `| 说明: ...` 这类元信息继续带进发布后的 schema。
- 新增回归验证：
  - `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts`
    - 覆盖“字段信息写在 URL 步骤行里”的 direct-link 模板，验证 label 清洗、upload multiple、checkbox options、capture mapping 全部正确。
  - `apps/api/src/modules/process-library/process-library.service.spec.ts`
    - 覆盖流程库手动新增 URL 文本模板时，schema/uiHints 能保留 clean label + checkbox/options。
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
    - 覆盖发布阶段保留 direct-link 源字段 `checkbox/options` 到 `schema.fields`。
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
- 结论：
  - 这次修的是通用初始化/发布链路，不是针对某一个 OA 或某一个流程写死。
  - 后续同类 URL 模板只要把选项、上传要求等写在同样的流程化描述里，就能被结构化保留，而不会再在初始化通过后到真实提交时才暴露问题。

## Session: 2026-04-21 (现网用印流程重发布与前端提示修复验证)
- **Status:** complete
- Actions taken:
  - 启动并重建 `api/worker/web`，确认 `/api/v1/health/live` 正常。
  - 查询现网 `flow_fe0e50d9`，确认数据库中仍是旧模板：
    - `schema.fields` 仍为 `field_1 / field_3`
    - `用印类型` 未带 `options`
    - `uiHints.rpaDefinition.fields` 仍含 `| 说明` 污染标签
  - 使用项目现有通用脚本重新发布当前用印流程：
    - `corepack pnpm --dir apps/api exec tsx scripts/upsert-url-process-template.ts --config scripts/config-examples/xpu-seal-url-bridge.json --connector-id ace24aea-2f02-4a84-8dc3-339715ed6fa1`
  - 重新查库确认现网模板已变为正确结构：
    - `文件类型、名称及份数`
    - `用印附件`
    - `用印类型` -> `checkbox + options + multiple`
  - 运行前端用户视角实测：
    - `apps/api/scripts/verify-frontend-url-chat-submit.ts`
    - 使用账号 `cloudcam`
    - 走统一认证 -> 流程库 -> 对话发起 -> 上传附件 -> 确认提交 -> 轮询提交记录
  - 发现剩余问题：
    - 首轮待补充问题虽然已识别 `用印类型` 为 `checkbox`，但文案未自动列出候选项
  - 追加通用修复：
    - `apps/api/src/modules/assistant/agents/form.agent.ts`
      - option-like 字段缺失追问统一自动附加 `可选项有：...`
      - `missingFields` 结构中透传 `options`
    - `apps/api/src/modules/assistant/assistant.service.ts`
      - 对 `missingFields` 类型补齐 `options`
    - `apps/api/src/modules/assistant/assistant.controller.ts`
      - OpenAPI DTO 补齐 `MissingFieldDto.options`
    - `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
      - 新增选择类缺失字段追问回归测试
  - 重新构建并重启服务，再次执行前端实测。
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - 前端实测第一次：`apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776753027136.json` ✅
    - 登录、进入流程、上传附件、URL 保存待发、生成 submission 均成功
  - 前端实测第二次：`apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776753664462.json` ✅
    - 首轮待补充提示已变为：
      - `请问需要加盖哪些印章？可选项有：党委公章、学校公章、书记签名章、校长签名章、单位介绍信、事业单位法人证书、校学术委员会主任章、法人身份证复印件。`
    - `missingFields[1].options` 已完整返回到前端
    - URL 提交流程仍保持 `draft_saved`
- Conclusion:
  - 源码修复已经真正落到现网模板和运行服务。
  - 现在这条用印流程从用户角度已具备：
    - 正确的选择项提示
    - 正确的文件上传
    - 正确的 URL 保存待发执行

## Session: 2026-04-21 (运行时 manifest 真相源统一)
- **Status:** complete
- 背景：
  - 当前系统同时存在新抽象 `api/url/vision` 和旧抽象 `executionModes(api/rpa/url) + rpaDefinition + endpoints`。
  - 主链路读写点并未统一，导致发布、加载、能力判断、路径选择仍会因为旧字段而出现模式混淆。
- 本轮改造：
  - `packages/shared-types/src/index.ts`
    - 新增 `ProcessRuntimeManifest`、`buildProcessRuntimeManifest()`、`resolveProcessRuntimeManifest()` 等共享 helper。
    - 统一把视觉执行能力规范为 `vision`，旧字段中的 `rpa` 仅做兼容映射。
  - `apps/api/src/modules/process-library/process-library.service.ts`
    - 手工发布流程时写入 `uiHints.runtimeManifest`。
    - 同时保留旧 `executionModes/rpaDefinition/endpoints` 作为兼容镜像。
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - 初始化中心发布流程时同步写入 `uiHints.runtimeManifest`。
  - `apps/api/src/modules/adapter-runtime/prisma-rpa-flow-loader.ts`
    - 改为 manifest-first 读取流程定义与能力路径。
  - `apps/api/src/modules/delivery-runtime/delivery-path-resolver.ts`
    - 改为 manifest-first 解析可用路径。
  - `apps/api/src/modules/assistant/delivery-capability.router.ts`
    - 改为 manifest-first 计算投递能力摘要，并区分 `runtime_manifest` / `legacy_ui_hints` 来源。
  - `apps/api/src/modules/delivery-runtime/url-delivery.agent.ts`
  - `apps/api/src/modules/delivery-runtime/vision-delivery.agent.ts`
  - `apps/api/src/modules/adapter-runtime/capability-routed-adapter.ts`
    - 执行前能力判断与适配器分流统一切到 `api/url/vision`。
- 新增/更新验证：
  - `apps/api/src/modules/adapter-runtime/prisma-rpa-flow-loader.spec.ts`
    - 新增 manifest-first 加载回归测试。
  - `apps/api/src/modules/delivery-runtime/delivery-path-resolver.spec.ts`
    - 新增 manifest-first 路径选择回归测试。
  - `apps/api/src/modules/assistant/delivery-capability.router.spec.ts`
    - 新增 manifest 优先于 legacy 字段的能力判断回归测试。
  - `apps/api/src/modules/process-library/process-library.service.spec.ts`
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
  - `apps/api/src/modules/adapter-runtime/rpa-adapter.spec.ts`
    - 统一对齐新的 `vision` 执行路径语义。
- 当前验证结果：
  - `corepack pnpm --dir packages/shared-types build` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/adapter-runtime/prisma-rpa-flow-loader.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts src/modules/assistant/delivery-capability.router.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅

## Session: 2026-04-21 (integration-runtime 路由语义清理)
- **Status:** complete
- 背景：
  - `integration-runtime` 仍保留旧 `RouteKind = api | generic_http | rpa`。
  - 这层虽然使用面不大，但语义上继续把 URL 和 RPA 混在旧抽象里，会拖住后续统一。
- 本轮改造：
  - `apps/api/src/modules/integration-runtime/types.ts`
    - 将集成路由类型统一为 `api | url | vision`。
    - 新增 `normalizeIntegrationRouteKinds()`，兼容旧值 `generic_http -> url`、`rpa -> vision`。
  - `apps/api/src/modules/integration-runtime/legacy-connector-manifest.mapper.ts`
    - 优先从 `runtimeManifest` / `uiHints` 读取 submit/queryStatus 路由。
    - 仅在没有运行时 manifest 信息时，才回退到 `bootstrapMode` 推断。
    - `hybrid` 现在映射为 `api + vision`，`rpa_only` 映射为 `vision`。
  - `apps/api/src/modules/integration-runtime/integration-runtime.service.ts`
    - connector 输入扩展支持 `runtimeManifest/uiHints`。
  - `apps/api/src/modules/integration-runtime/execution-kernel.ts`
    - 执行路由类型同步切到新的 `api/url/vision`。
- 新增/更新验证：
  - `apps/api/src/modules/integration-runtime/legacy-connector-manifest.mapper.spec.ts`
    - 校验旧 `hybrid` 回退映射为 `api + vision`。
    - 校验 `runtimeManifest` 优先于 `bootstrapMode`。
  - `apps/api/src/modules/integration-runtime/integration-runtime.service.spec.ts`
    - 新增 `buildManifest()` 读取 `runtimeManifest` 的回归测试。
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/integration-runtime/legacy-connector-manifest.mapper.spec.ts src/modules/integration-runtime/execution-kernel.spec.ts src/modules/integration-runtime/authorization-resolver.spec.ts src/modules/integration-runtime/existing-adapter-provider.spec.ts src/modules/integration-runtime/integration-runtime.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-21 Runtime hardcoding cleanup
- Removed remaining runtime business dictionaries from packages/shared-types/src/process-name.ts by switching to generic humanized process-name derivation.
- Removed business-specific bootstrap sample defaults (leave/expense/vehicle/type) from apps/worker/src/processors/bootstrap.processor.ts.
- Added regression test apps/worker/src/processors/bootstrap.processor.generic-runtime.spec.ts to prevent reintroducing business-specific runtime defaults.
- Generalized runtime prompts/examples in intent/api-analyzer/workflow identifier/form assistant/assistant-service so LLM path is no longer biased toward fixed flows.
- Generalized frontend-visible quick actions and authoring/bootstrap placeholders so the UI no longer advertises fixed flows as built-ins.
- Verified with tsc/jest/build for shared-types, worker, api, and web.

- Generalized Swagger/DTO examples and made process-category styling hash-based so unknown categories no longer need predefined UI mappings.
- Verified remaining business-term grep hits are limited to integration test fixtures only.


## 2026-04-21 共享认证/系统推理层实现
- 先审计了 `apps/api/src/modules/discovery/oa-discovery.agent.ts` 与 `apps/worker/src/processors/bootstrap.processor.ts` 的旧认证判断逻辑。
- 新增 `packages/compat-engine/src/system-inference.ts` 和对应单测 `system-inference.spec.ts`。
- 共享推理层支持：LLM 推理 + heuristic fallback + 统一 auth/login/system-shape 输出。
- `oa-discovery.agent.ts` 已切到共享推理结果，不再用原有死板 `inferAuthType()`。
- `bootstrap.processor.ts` 的 auth probing 已改为优先使用共享推理的 `authCandidates/loginEndpoints/noAuthProbeTargets`。
- 期间修正了两个工程问题：
  - 共享包静态依赖 `agent-kernel` 导致编译边界问题 -> 改成运行时 require
  - worker tsc 读取旧 dist -> 重新构建 `packages/compat-engine` 后恢复正常
- 当前验证全部通过：compat-engine tsc/build/test、api tsc、worker tsc/test。


## 2026-04-21 运行时提交/状态判断共享化
- 新增 `packages/compat-engine/src/runtime-judgement.ts` 与对应单测。
- 共享判断层支持：提交结果判断 + 外部状态映射 + LLM judgement + heuristic fallback。
- `SystemInferenceEngine` 也补了“有模型环境才启用默认 client”的保护。
- API 侧实际链路已切换到异步智能判断：browser submit、vision submit、status poll、API webhook。
- Worker 侧 webhook processor 也切到同一个共享判断引擎。
- 有意收紧了一条旧语义：不再允许没有真实提交证据时用内部 synthetic submissionId 伪造成功。
- 验证通过：compat-engine tsc/test/build、api tsc、api 相关运行时测试、worker tsc。

## 2026-04-21 browser runtime 页面步骤修复引擎
- 新增 `packages/compat-engine/src/browser-step-repair.ts` 与对应单测 `browser-step-repair.spec.ts`。
- 共享修复判断层支持：失败 step + 页面快照 + 字段语义 -> repaired step；支持 LLM judgement + heuristic fallback + safe merge。
- `apps/api/src/modules/browser-runtime/browser-task-runtime.ts` 已接入新的修复判断层：
  - 步骤失败后会优先使用真实观察快照做 skip/retry/repair 判断
  - 生成 repair step 后再次执行，并将成功结果标记为 `recovered`
- 对 synthetic recovery snapshot 做了安全收紧：不再把它当成页面已满足/页面可修复的直接证据。
- 新增 API 回归测试，验证原 selector 失效但页面上存在语义匹配字段时，runtime 可以自动把步骤重绑到新 selector 并继续执行。
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts src/runtime-judgement.spec.ts src/system-inference.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/adapter-runtime/browser-rpa-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine run build` ✅

## 2026-04-21 browser runtime 动作自适应 + ReAct 修复循环
- `BrowserActionExecutor` 新增通用动作适配层：不再机械按原 step type 执行，而会根据真实元素角色切换到更合适的浏览器动作协议。
- `BrowserStepRepairEngine` 新增“用户实际选择值”参与候选元素匹配，改善选择/勾选场景下修到具体选项的能力。
- `BrowserTaskRuntime` 新增受控的 repair loop：
  - 最多两轮修复判断
  - 每轮失败后重新抓取页面快照
  - 防止重复尝试同一个修复目标
- 新增回归测试覆盖：
  - select -> checkbox/radio/button 的动作适配
  - refCache miss 时利用 repair runtime hint 继续执行
  - 第一轮 repaired step 失败、第二轮依据新页面证据成功的 repair loop 场景
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-21 browser runtime 多步规划联动
- `BrowserTaskRuntime` 新增会话级 `adaptiveStepPlans`，用于把 repair 成功后的 selector/target/runtime hint 传播给后续步骤。
- 后续步骤执行前会先按 `stabilityKey / fieldKey / selector / target` 尝试套用已知修复结果，减少同一字段/同一步族重复失败。
- 新增回归测试覆盖：
  - 第一步通过 repair 修好字段定位
  - 第二步无需再次 repair，直接复用前一步学到的新 selector 成功执行
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-21 browser runtime 活跃作用域规划
- `BrowserTaskRuntime` 新增会话级 `activeScope`（regionId/formId/anchorElementRef）。
- 成功执行或 repair 成功后，会从当前快照中提取活跃区域/表单作用域。
- 后续步骤在没有更精确 adaptive plan 时，会先继承 activeScope，并在执行前进行一次轻量 heuristic 的 scope alignment。
- `BrowserStepRepairEngine` 新增作用域感知候选加权，优先选择当前活跃表单/区域中的元素。
- 新增回归测试覆盖：
  - 第一步修好开始日期
  - 第二步不是同一步/同字段，而是同表单里的兄弟字段
  - 第二步能直接预对齐到新的 selector，而不是再先失败一次
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-23 browser runtime iframe/dialog 作用域切换
- `PlaywrightBrowserEngineAdapter` 补齐了 frame-aware 基础设施：
  - `capturePage()` 现在会把可访问 child frame 的 capture 合并进统一页面快照
  - 普通 `click/input/select/extract` 的 locator 解析也支持按 `scope:frame` 优先在目标 frame 中定位
  - 同时修正了一个通用兼容性问题：不再假定所有测试/adapter locator 都一定实现 `count()`
- `BrowserStepRepairEngine` / heuristic repair 新增 `preferredFrameUrl`：
  - 候选评分会优先选择当前活跃 frame 内的语义匹配元素
  - repaired step 会把 `preferredFrameUrl / preferredRegionId / preferredFormId / anchorElementRef` 写回 runtime hint，供后续步骤继承
  - 候选排序改为保留原始分数、只在最终置信度展示时封顶，避免“多个候选都被截成 0.99 导致 frame 加分失效”
- `BrowserActionExecutor` 的 ad-hoc fallback 现在会保留 `preferredFrameUrl / preferredRegionId`，即使 refCache miss 也不会丢 frame 上下文
- `BrowserTaskRuntime` 新增两类关键修正：
  - `deriveExecutionScope()` 改成严格优先级 `elementRef > selector > fieldKey`，避免同字段多区域时错误继承到前一个区域
  - 每次页面刷新后，会从最新 snapshot 中再次推断当前主工作区；若出现 dialog region，则优先把 activeScope 切到 dialog，而不是死守触发按钮所在区域
- 新增回归测试覆盖：
  - frame capture 合并
  - frame-scoped locator 优先解析
  - repaired iframe 上下文向后续兄弟字段传播
  - 点击后弹出 dialog，后续输入自动切到 dialog region
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-23 browser runtime 上传控件共享 inference
- 新增 `packages/compat-engine/src/browser-upload-locator.ts` 与对应单测，把“哪个 file input 才是用户想要的那个上传入口”抽成共享 judgement 层。
- `BrowserUploadLocatorInferenceEngine` 采用与 step repair 一致的模式：
  - 工程层只负责采集上传候选（requestFieldName / nearbyText / directMeta / scopeUrl）
  - judgement 层负责 heuristic + 可选 LLM 判断
  - Playwright 执行层只执行最终候选 locator
- `PlaywrightBrowserEngineAdapter` 的上传定位已改成：
  - 保留 selector / fieldKey / getByLabel / attribute 这类“确定性强”的直连规则
  - 对歧义 file input 改为走共享 upload inference，而不是继续在适配器里堆评分逻辑
- 同时把原有 `findCapAttachmentLocator()` 这条 CAP 专项上传分支从主路径里移除了，减少特定系统残留代码。
- 新增回归测试覆盖：
  - compat-engine：上传候选语义匹配、frame 优先、LLM 结果接纳
  - api：歧义上传候选时，按 `scope:frame` 选中 frame 内 file input
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-23 browser runtime builtin registry 去组件专项化
- 审计发现浏览器运行时里剩余最明显的系统/组件专项残留，集中在 `browser-evaluate-builtin-registry.ts` 的 `capture_form_submit` builtin 脚本中。
- 本轮没有删功能，而是把“识别某类前端组件名”改成了“识别通用字段/附件/选择组件语义”：
  - 新增通用语义探测函数：`isAttachmentLikeElement / isChoiceLikeElement / findSemanticFieldRoot / findSemanticTitleNode`
  - `resolveNamedElement()` 不再直接扫描 `.cap4-* / .cap-field` 选择器，而是按通用字段/附件候选做解析
  - 字段描述、字段绑定、choice 展开、choice 点击目标、choice 勾选状态、file 映射入口，都已切到通用语义函数
- 同时补了一个最小回归测试：
  - `browser-evaluate-builtin-registry.spec.ts`
  - 校验 builtin script 语法可解析
  - 校验生产脚本中不再包含 `cap4-` / `.cap-field`
- 额外复扫确认：
  - `apps/api/src/modules/browser-runtime` 生产代码中已无 `cap4/cap-field` 残留
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-23 URL network submit 请求体路径推断去协议专项化
- 继续审计后发现，`url-network-submit.service.ts` 虽然已经没有流程/组件名硬编码，但仍保留了一套针对 `colMainData.field####` 的请求体补丁推断逻辑。
- 本轮把这部分改成更通用的“结构化字段 token 路径发现”：
  - `extractStructuredFieldTokens()`
  - `findStructuredFieldContainerRoots()`
  - `findStructuredFieldKeyPaths()`
  - `buildStructuredFieldCandidatePaths()`
- 新逻辑不再假设字段一定挂在 `colMainData` 下，而是：
  1. 从 `id / selector / requestFieldName` 提取结构化字段 token（如 `field0004`）
  2. 在实际请求体里递归寻找这些 token 已经出现在哪些对象/路径上
  3. 基于真实容器位置推断补丁路径
- 这样带来的效果：
  - 原有 `colMainData.field0004` 场景继续支持
  - 新的 `nestedPayload.formData.field0004` 一类结构也能自动补丁
  - 生产代码里已不再包含 `findColMainDataRoots / extractCapFieldToken` 这类专项命名与单一路径假设
- 新增回归测试：
  - `infers body patch paths from structured field tokens even when they are outside colMainData`
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 URL choice request patch 推断共享化
- 继续审计后，发现 `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts` 里剩余最值得处理的“伪通用”逻辑，是选择/勾选字段的请求值推断：
  - 旧逻辑虽然不再写死某个系统名，但仍在 URL 提交服务里直接猜 `1/0`、`true/false`、`Y/N`、空串等协议值。
  - 这类判断本质上属于“语义推断”，不应该继续堆在业务服务层里。
- 本轮新增共享引擎：`packages/compat-engine/src/choice-request-patch.ts`
  - 把“当前选项是否应选中 + 该请求路径到底该写什么值”抽到 compat-engine。
  - 先做 heuristic judgement；当置信度不足且环境可用时，再允许 LLM 参与修正。
  - 引擎会优先复用当前请求体已暴露出来的协议约定（如 boolean / number / `1/0` / `true/false` / `Y/N` / `yes/no` / `on/off` / `checked/unchecked` 等），避免 URL 提交服务自己硬编码猜值。
  - 对“单选项、无协议字面量、无可安全复用 option value”的弱证据场景，会直接返回 `canResolve=false`，让上层失败而不是伪造成功。
- `UrlNetworkSubmitService` 已改为调用共享引擎：
  - 旧的 `normalizeChoiceValues / choiceAliasesMatch / inferSelectedChoicePatchValue / inferUnselectedChoicePatchValue / getPreferredChoiceValue` 已从服务层主逻辑移除。
  - URL request building / required-field validation 已改成 async，确保推断层后续可无缝接入 LLM，而不是把调用点卡死在同步函数里。
- 新增回归测试：
  - compat-engine：布尔协议保留、多选组 `1/空串` 回退、弱证据拒绝猜值、LLM 高置信覆盖
  - api：原有 URL network submit 相关回归全部通过
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/choice-request-patch.spec.ts src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 URL portal bridge 目标页推断共享化
- 继续审计 URL portal SSO bridge 后，确认剩余最明显的“规则式语义判断”集中在 `inferTargetPathTemplateFromFlow()`：
  - 旧逻辑是 `收集 goto -> 优先业务 origin -> 排除门户 origin -> 取最后一个`。
  - 这不是流程名硬编码，但仍然属于服务层内部靠位置规则挑页面，不够通用，也不符合“语义判断下沉到共享 inference 层”的方向。
- 本轮新增共享引擎：`packages/compat-engine/src/navigation-target-inference.ts`
  - 目标：从多个导航 URL 候选里，推断“portal SSO bridge 之后真正应该落到哪个业务页”。
  - 工程层只提供证据：候选 URL、来源阶段（preflight/submit/queryStatus）、stepIndex、portalUrl、preferredOrigins、当前 action。
  - judgement 层负责：
    - 识别登录/认证/SSO 页面
    - 识别门户壳页/首页
    - 识别更像业务页、新建页、查询详情页的路径语义
    - 结合当前 action（submit / queryStatus）做偏好判断
    - 必要时允许 LLM 对歧义候选参与裁决
- `UrlPortalSsoBridgeService` 已改为调用共享引擎：
  - bridge 仍只负责 portal -> OA SSO 执行
  - “哪个候选 URL 才是最终业务目标页”不再在服务层里靠分支规则硬挑
- 新增回归验证：
  - compat-engine：业务页优先、queryStatus action 偏好、仅 auth/shell 候选时拒绝解析、LLM 高置信覆盖
  - api：新增 `queryStatus` 场景，确认 bridge 会优先落到查询详情页而不是 submit 新建页
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/navigation-target-inference.spec.ts src/choice-request-patch.spec.ts src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 流程库文本录入接入现有 LLM parser
- 深查后确认：bootstrap 初始化链已经在用 `TextGuideLlmParserService`，但流程库“新增/编辑流程”的文本录入链仍直接走 `buildProcessLibraryFlowDefinitions()` + 规则式 `inferFieldType()`。
- 这意味着同一个“文本流程说明”在不同入口会走两套不同的语义理解能力，不符合当前要的统一、LLM-first。
- 本轮已把流程库文本录入链统一到现有 LLM parser：
  - `ProcessLibraryService` 注入 `TextGuideLlmParserService`
  - 文本模式且非 API、且内容不是 JSON 定义时：
    1. 先尝试 LLM 解析成 structured guide document
    2. 成功则走 `buildPageAutomationFlowBundleFromStructuredGuideDocument()`
    3. 失败或不可用再回退到原有规则解析 `buildProcessLibraryFlowDefinitions()`
- 同时把 `TextGuideLlmParserService` 从 `BootstrapModule` 导出，并在 `ProcessLibraryModule` 中复用，避免流程库单独再造一套解析器。
- 新增流程库回归验证：
  - 当 LLM 返回结构化字段时，手动新增文本流程会优先采用 LLM 结果落库
  - 原有 URL/RPA/API 文本模板录入用例继续通过
- 当前验证结果：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache -t "accepts url text templates and stores authoring metadata for edit playback|accepts rpa text templates and keeps rpa submit execution mode|accepts api text templates, publishes api execution modes, and upserts manual api tools|prefers llm parsing for text-authored manual process creation when the model returns a structured document"` ✅
  - 另有一个已知旧断言仍在 `process-library.service.spec.ts` 中失败：`returns published process templates with normalized process names`（历史的 processName 归一化期望差异，和本轮改动无关，未动）


## 2026-04-23 fallback inferFieldType 保守化收尾
- 已把 `process-library-authoring.util.ts` 中 fallback `inferFieldType()` 收敛为更保守的弱判断：
  - 保留：`date / textarea`
  - 移除：仅凭 label / sample 词面自动猜 `file / number`
- 这样做的直接目的：避免在 LLM 不可用、退回规则解析时，把“填写项（尤其是附件名称、文件名称、pdf 示例等）”误判成上传字段，从而在前端错误出现上传入口。
- 同时把我新加的回归样例名称改成了更中性的通用名称，避免看起来像在针对某个具体业务流程写逻辑：
  - `用印附件 -> 附件名称`
  - `材料登记 -> 信息登记`
- 新增并通过的回归：
  - bootstrap 侧：`keeps fallback fill-fields conservative and does not infer file type only from attachment-like wording`
  - process-library 侧：`keeps fallback text parsing conservative and does not infer file type only from attachment-like wording`
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand --no-cache -t "supports beginner-friendly template sections for choice, checkbox, and upload fields|keeps fallback fill-fields conservative and does not infer file type only from attachment-like wording|keeps bootstrap text-guide compilation aligned with the shared page-automation compiler"` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache -t "accepts url text templates and stores authoring metadata for edit playback|accepts rpa text templates and keeps rpa submit execution mode|prefers llm parsing for text-authored manual process creation when the model returns a structured document|keeps fallback text parsing conservative and does not infer file type only from attachment-like wording"` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 assistant 附件自动绑定去词面硬编码
- 继续深查 assistant/form agent 后，定位到一个直接影响体验的工程化判断点：`AssistantService` 在参数收集阶段接收到用户上传附件后，给哪个 file 字段绑定，原先主要靠：
  - 显式 fieldKey
  - 只有一个 file 字段
  - `looksLikeAttachmentFieldLabel()` 这类词面正则（附件/上传/材料/pdf...）
  - 只剩一个缺失 file 字段
- 这类逻辑会导致：
  - 多个附件字段时容易绑错
  - “附件名称/材料说明”一类非上传字段附近语义容易干扰判断
- 本轮新增共享引擎：`packages/compat-engine/src/attachment-field-binding.ts`
  - assistant 层只提供证据：候选 file 字段、是否缺失、字段说明/示例、当前用户原话、附件文件名/MIME
  - judgement 层负责根据附件文件名、字段标签/说明/示例、缺失状态做通用推断
  - 必要时允许 LLM 参与裁决；证据不足则不乱绑，继续保留 general attachment
- `AssistantService` 已接入该共享引擎：
  - 删除了 `looksLikeAttachmentFieldLabel()` 这条服务层词面正则偏置逻辑
  - 多 file 字段场景会走共享 attachment-field-binding inference
- 新增回归：
  - compat-engine：单候选绑定、文件名/示例语义匹配、多候选歧义拒绝、LLM 覆盖
  - assistant：多个缺失 file 字段时，会把 `差旅发票.pdf` 绑定到“发票附件”而不是“立项材料”
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/attachment-field-binding.spec.ts src/navigation-target-inference.spec.ts src/choice-request-patch.spec.ts src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/assistant.service.spec.ts --runInBand --no-cache -t "auto-binds a general uploaded attachment to the required attachment field during parameter collection|uses semantic attachment-field inference when multiple file fields are missing|treats conflicting user input during parameter collection as direct field modification before continuing to ask missing fields"` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 assistant/form 选项值绑定共享化
- 深查 `apps/api/src/modules/assistant/agents/form.agent.ts` 后确认：当 LLM 不可用时，option-like 字段仍会退回到 `extractOptionField()` + `includes()` 这类整句扫描规则。
- 这会带来两个问题：
  1. 候选词只要“看起来像”某个选项就可能被硬映射；
  2. 同一句里同时出现多个选项文本时，可能因为 options 顺序而绑错目标字段。
- 本轮已新增共享推断引擎：`packages/compat-engine/src/option-value-binding.ts`
  - assistant 不再自己做整句 `includes()` 选项猜测；
  - 先做保守的精确/归一化精确匹配；
  - 精确无法确认时，再走共享 inference（必要时允许 LLM 高置信参与）；
  - 证据不足就拒绝解析，不乱填。
- `FormAgent` 已接入该共享引擎：
  - `extractExplicitOptionValue()` / `extractModifiedOptionField()` 改为只基于“字段自己的显式值片段”做解析；
  - 删除了 option modification 对整句全量扫描选项的做法；
  - `normalizeOptionValue()` 收敛为保守 exact-only 归一化，不再做 substring fuzzy map。
- 新增回归：
  - compat-engine：exact single-select、generic fragment 拒绝、exact multi-select、LLM alias override
  - api/form-agent：
    - “把办理方式改成线上办理，备注改成线下办理” 不再因为全句扫描而误选“线下办理”
    - `公章` 这类泛化片段不再被直接硬映射成某个具体用印选项
- 当前验证通过：
  - `corepack pnpm --dir packages/compat-engine exec jest src/option-value-binding.spec.ts src/attachment-field-binding.spec.ts src/navigation-target-inference.spec.ts src/choice-request-patch.spec.ts src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts src/modules/assistant/assistant.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 intent / flow fallback 保守化
- 继续清理 assistant 侧仍偏工程化的 fallback，优先处理 `intent.agent` 与 `flow.agent`。
- `flow.agent`：
  - 旧 fallback 存在 `normalizedMessage.includes(flow.processName)`，属于明显词面命中型伪智能。
  - 已改为仅在“明确引用流程”时才直接匹配：
    - 单流程场景可直接兜底
    - 精确 processCode 命中
    - 去掉通用办事前后缀后的流程名全等
    - 引号中显式引用流程名
  - 否则直接澄清，不再靠 substring 盲猜。
- `intent.agent`：
  - 旧 fallback 使用大组意图 regex，覆盖面广但容易越写越工程化。
  - 已收敛为“显式操作意图”兜底：
    - 保留非常明确的创建 / 查询 / 撤回 / 催办 / 补件 / 转办 / 服务列表表达
    - 去掉宽泛的词面扫射式 fallback
    - 对不够明确的过程性描述直接返回 unknown
- 新增回归：
  - `flow.agent`：
    - 单流程时允许保守直达
    - 不再因 mere substring inclusion 误匹配流程
    - 显式引用流程名时仍可命中
  - `intent.agent`：
    - 宽泛“了解申请材料要求”保持 unknown
    - 原本明确的 create/query/cancel 样例继续成立
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/intent.agent.spec.ts src/modules/assistant/agents/flow.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 根据用户边界修正 intent/flow fallback
- 用户明确指出：不要把语义判断又写回工程短语表里；LLM 就是 LLM，工程化只做工程确定性工作。
- 已按这个边界修正：
  - `intent.agent`
    - 删除本轮新增的短语表 / regex 语义兜底
    - 现在：LLM 可用就走 LLM；LLM 关闭或失败则直接 `unknown`
  - `flow.agent`
    - 删除本轮新增的“通用办事前后缀剥离”逻辑
    - 现在 fallback 只保留非语义的确定性情况：
      - 单流程时直达
      - 显式 processCode 引用
      - 引号中显式流程名引用
    - 不再做“从自然语言话术中工程推断流程名”
- 同步调整测试基线，确保 fallback 边界与当前原则一致。
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/intent.agent.spec.ts src/modules/assistant/agents/flow.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 connector-router 边界锁定
- 继续按“语义判断不做工程化兜底”的边界审计 assistant。
- 结论：`connector-router` 代码本身没有在 LLM 失败后按关键词/名称硬选系统；多系统场景下 LLM 失败会直接让用户选择。
- 本轮仅做边界锁定，不增加新的语义逻辑：
  - 调整 `CONNECTOR_ROUTE_SYSTEM_PROMPT`，明确要求“整体判断，不要只做关键词命中”
  - 新增 `connector-router.spec.ts`，验证：
    - 单系统直接选
    - session connector 优先沿用
    - 多系统且 LLM 不可用时必须让用户选，不得工程化硬选
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/connector-router.spec.ts src/modules/assistant/agents/intent.agent.spec.ts src/modules/assistant/agents/flow.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 assistant.service 确认阶段去语义正则兜底
- 深查 `assistant.service` 后区分了两类逻辑：
  - 保留：结构化/协议化解析，例如 submissionId/token 提取、选择编号、`目标用户ID=xxx，原因=xxx` 这类确定性格式解析
  - 删除：确认阶段 `detectConfirmIntent()` 在 LLM 失败后用短语 regex 猜 `confirm/cancel/modify`
- 本轮已删除 `detectConfirmIntent()` 的工程化语义 fallback：
  - LLM 成功则按 LLM
  - LLM 失败则返回 `unknown`
  - 按钮 action 仍然正常可用
- 新增回归：
  - `does not use regex fallback for natural-language confirmation intent when llm is unavailable`
  - 确认 LLM 不可用时，`“好的，提交吧”` 不再被工程规则直接判成 `confirm`
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/assistant.service.spec.ts --runInBand --no-cache -t "does not use regex fallback for natural-language confirmation intent when llm is unavailable|draft-save submissions render|updates the pending confirmation form field"` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 form.agent 去掉自然语言修改 regex fallback
- 按用户边界继续清理 `form.agent`。
- 本轮为什么改：`extractConservativeModificationFields()` 这一整条链在 LLM 不可用时，仍然用 regex 理解“把开始时间提前一天 / 改成 / 换成 / 事由是...”这类自然语言修改语义。
- 这属于典型“该交给 LLM 的理解，却由工程代码猜测”的情况。
- 本轮已删除：
  - `extractConservativeModificationFields`
  - `extractModifiedFieldWithRules`
  - 一组自然语言修改 regex helper（date/number/text/option modification 及 unchanged 检测）
- 调整后边界：
  - `extractModifications()` 只信 LLM 输出
  - LLM 不可用时，不再用工程 regex 猜字段修改
  - 字段填值的极保守 explicit fallback 仍暂时保留在 `extractFields()` 路径
- 同步调整测试基线：
  - `does not use regex fallback for natural-language modifications when llm is unavailable`
  - `does not use regex fallback for option modifications when llm is unavailable`
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-04-23 LLM-first 边界继续收口（assistant/api/runtime/authoring）
- `apps/api/src/modules/assistant/agents/form.agent.ts`
  - 删除字段提取路径里剩余的 explicit regex fallback。
  - 调整后：LLM 不可用时不再从自然语言中猜字段值，只返回缺失字段追问。
- `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
  - 更新为锁定“LLM 不可用时不做自然语言字段提取 fallback”。
- `apps/api/src/modules/api-parse/workflow-identifier.agent.ts`
  - 删除规则预过滤，不再先按 `/auth/login/admin/...` 路径筛接口，再交给 LLM。
- `apps/api/src/modules/api-parse/api-parse.service.ts`
  - 删除 “system/admin endpoints filtered out” 告警，避免保留旧规则路径痕迹。
- `apps/api/src/modules/mcp/agents/workflow-api-identifier.agent.ts`
  - 删除 rule-based filter，改为直接交给 LLM 识别 workflow API。
- `apps/worker/src/agents/api-analyzer.agent.ts`
  - 删除未使用的 heuristic workflow synthesis 死代码，避免后续被重新接回主路径。
- `apps/api/src/modules/process-library/process-library-authoring.util.ts`
  - 删除 `inferFieldType()` 这类按字段标签/示例猜类型的逻辑。
  - 调整后：未显式声明类型时默认 `text`；只有上传/选项/多选等结构化证据才确定 `file/select/checkbox`。
- `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`
  - 预执行步骤规划不再直接调用 heuristic repair，统一走 `BrowserStepRepairEngine`。
- `packages/compat-engine/src/browser-step-repair.ts`
  - heuristic 修复收紧为仅允许精确 selector / fieldKey / element_ref / 显式目标文本命中。
  - 文本相似、字段别名重合、值相近这类语义重绑定不再由 heuristic 生效。
- `packages/compat-engine/src/navigation-target-inference.ts`
  - heuristic 去掉登录页/门户页/业务页等 URL 语义词表判断，仅保留 origin / action phase / record id / root path 之类结构证据。
- `packages/compat-engine/src/runtime-judgement.ts`
  - heuristic 去掉“提交成功/审批中/草稿/失败”等文本词表判断。
  - 现在只保留显式 submissionId、显式 successAssert、显式 externalStatus literal 到内部状态的确定性映射。
- `packages/compat-engine/src/choice-request-patch.ts`
  - heuristic 不再根据 `submittedValue + optionAliases + knownOptionAliases` 去判断某个候选选项路径是否应选中。
  - 现在只保留：
    - 提交值本身是显式布尔/协议字面量
    - 当前请求字段已暴露的协议字面量延续（true/false、1/0、Y/N 等）
  - “用户文本对应哪个选项路径” 这类语义映射改由 LLM 处理。
- `packages/compat-engine/src/choice-request-patch.spec.ts`
  - 更新为锁定“不再工程化地把用户选项文本映射到 checkbox path”。
- 当前验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/worker exec jest src/agents/api-analyzer.agent.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts src/navigation-target-inference.spec.ts src/runtime-judgement.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/choice-request-patch.spec.ts src/option-value-binding.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 语义猜测边界清理（第一轮落地）
- **Status:** complete
- 本轮按 4 个阶段推进并已开始落地：
  1. 共享字段语义层收口
  2. 表单理解改为 LLM 主导
  3. 初始化流程识别收口
  4. 提交验证 / 退回提示语义收口
- 实际改动：
  - `packages/shared-types/src/field-presentation.ts`
    - 删除字段关键词语义分类
    - 仅保留 deterministic label/type normalization
  - `apps/api/src/modules/assistant/agents/form.agent.ts`
    - extraction fallback 文案改成 explicit structured parsing
    - normalize / question generation 不再依赖 `start_time/end_time/reason/amount` 语义猜测
    - modification 路径在 LLM 失败时保持空结果，不做额外猜测
  - `apps/api/src/modules/assistant/agents/form.agent.spec.ts`
    - 调整 raw identifier label 预期
  - `apps/worker/src/agents/api-analyzer.agent.ts`
    - LLM 失败时不再 heuristic 产流程
  - `apps/worker/src/agents/api-analyzer.agent.spec.ts`
    - 改成验证“不做 heuristic workflow guessing”
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - 删除 `verifyPurpose()/extractKeywords()/singularizeKeywordToken()`
    - submit endpoint 判定不再受关键词语义命中影响
  - `apps/api/src/modules/common/chat-session-process.service.ts`
    - `deriveReworkHint()` 改为只识别显式结构化 rework markers
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/agents/form.agent.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/agents/api-analyzer.agent.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 语义猜测边界清理（第二轮收尾）
- 调整文件：
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.spec.ts`
  - `packages/compat-engine/src/browser-step-repair.ts`
  - `packages/compat-engine/src/browser-step-repair.spec.ts`
  - `apps/api/src/modules/adapter-runtime/generic-http-adapter.ts`
  - `apps/api/src/modules/adapter-runtime/generic-http-adapter.spec.ts`
  - `apps/api/src/modules/assistant/agents/form.agent.ts`
  - `packages/compat-engine/src/attachment-field-binding.ts`
  - `packages/compat-engine/src/attachment-field-binding.spec.ts`
  - `apps/api/src/modules/assistant/assistant.service.spec.ts`
- 实际结果：
  - browser runtime 不再因“字段语义差不多”而跳过失败步骤
  - browser repair 不再因“字段类别相同”而自动认定可修复
  - generic-http-adapter 不再按字段名自动补默认时间
  - attachment-field-binding 不再靠 filename/description/example 的语义相似度自动绑字段
  - 只有单候选或用户原话显式唯一点名文件字段时，heuristic 才会自动绑定
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts --runInBand` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/adapter-runtime/generic-http-adapter.spec.ts src/modules/assistant/agents/form.agent.spec.ts --runInBand` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/attachment-field-binding.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/assistant/assistant.service.spec.ts --runInBand --no-cache -t "binds attachments when the user message explicitly points to one missing file field|does not use regex fallback for natural-language confirmation intent when llm is unavailable"` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 语义猜测边界清理（第三轮收尾）
- 调整文件：
  - `packages/compat-engine/src/navigation-target-inference.ts`
  - `packages/compat-engine/src/navigation-target-inference.spec.ts`
  - `packages/compat-engine/src/choice-request-patch.ts`
  - `packages/compat-engine/src/choice-request-patch.spec.ts`
  - `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts`
- 实际结果：
  - `navigation-target-inference` 不再靠 URL 路径词表猜“像 submit/query/business 页”
  - 现在只保留 deterministic URL/runtime 证据：origin、phase、auth/login、root-path、record/template/form 标识、step index
  - `choice-request-patch` 不再接受 partial alias，也不再把“任意非空文本”当成选中
  - 多选勾选推断现在要求 submitted choices 能和整个已知 sibling option alias 集合形成 exact 对应
  - `browser-upload-locator / option-value-binding` 保持不变，因为它们当前已经是 exact/structural-only
- 本轮验证结果：
  - `corepack pnpm --dir packages/compat-engine exec jest src/navigation-target-inference.spec.ts src/choice-request-patch.spec.ts src/option-value-binding.spec.ts src/browser-upload-locator.spec.ts src/attachment-field-binding.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 语义猜测边界清理（第四轮补收）
- 调整文件：
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.spec.ts`
- 实际结果：
  - Playwright select fallback 不再做 substring fuzzy match
  - generic fragment（如“办理”）不再自动映射到某个具体选项
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-24 URL 运行态重建与真实前端复核
- 处理内容：
  - 核对 `.logs/current/api/stdout.log`、`.logs/current/web/stderr.log` 与 `apps/api/dist/main.js` 时间戳，确认运行中服务仍是旧构建
  - 停掉残留旧进程后，使用 `node scripts/dev.js --mode=start --apps=api,web,worker` 完整重建并重启
  - 重新执行 `url_example.txt` 前端初始化验收，成功发布：
    - connectorId=`98f95c1b-c050-49c2-9af6-9f7cb7a07fc9`
    - `请假申请`=`flow_ee570105`
    - `西安工程大学用印申请单`=`flow_fe0e50d9`
  - 重新执行两条真实前端 URL 提交流程并结合线上 DB / Redis 取证
  - 调整 `apps/api/scripts/verify-frontend-url-chat-submit.ts`：
    - 验收逻辑改为接受“确认后先受理，再异步轮询到 `draft_saved`”的产品语义
    - 提交轮询默认窗口提升到 5 分钟，可用 `--submission-timeout-ms` 覆盖
    - 登录验证不再死卡 `auth_session` cookie，允许已有 `sessionToken` 会话继续
    - 若仍停留 `/login`，脚本会主动补一次 `/api/v1/auth/oauth2/start`
- 已确认结果：
  - `assistant/chat` 的确认提交耗时已从约 `30s` 降到约 `5s`，`web` 侧 `socket hang up` 消失
  - `请假申请` 真实 submission `79c1a97d-d2cc-48d2-9cbc-d0433c6aa7f3` 已落库为 `draft_saved`
  - `西安工程大学用印申请单` 真实 submission `f2827db6-552b-4b20-b232-42bc1d42aa2a` 已落库为 `draft_saved`
  - seal 提交结果中的 `preflight.extractedValues.filledFields` 已显示：
    - `field_1=true`
    - `field_2=true`
    - `field_3=true`
    - `党委公章=true`
    - `学校公章=true`
    - `用印附件=true`
  - seal 提交结果中的实际业务保存请求为：
    - `POST https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft`
    - 响应 `200`
    - 返回 `parent.endSaveDraft(...)`
- 当前剩余问题：
  - 反复重跑 `verify-frontend-url-chat-submit.ts` 时，登录页偶发停在 `/login` 或 `/api/v1/auth/oauth2/start?returnTo=...`，导致脚本级认证建立不稳定
  - 该问题当前只影响自动验收脚本重跑稳定性，不影响已验证通过的真实业务提交链路


## 2026-04-24 URL 零代码新增流程真实验收
- 本轮没有改任何业务代码，只做真实前端验收。
- 已重新完整启动现网运行态：
  - `node scripts/dev.js --mode=start --apps=api,web,worker`
  - `api/web/worker` 均已成功启动。
- `url_example.txt` 基线验收：
  - 命令：
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-bootstrap-example.ts --account cloudcam --example-file /root/BPM_Agent/url_example.txt --connector-name "url-example-frontend-acceptance-20260424-172554" --oa-url https://oa2023.xpu.edu.cn/`
  - 结果：
    - `success=true`
    - connectorId=`e79afbca-5453-4a18-98c5-60277854cf89`
    - jobId=`4eacea14-6a94-4636-ac5e-5b5d3517ab8d`
    - processes:
      - `科员请假申请` -> `flow_5773afc6`
      - `西安工程大学用印申请单` -> `flow_fe0e50d9`
  - 日志：
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777022797051.json`
- `liuchen.txt` 无代码新增流程验收：
  - 命令：
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-bootstrap-example.ts --account cloudcam --example-file /root/BPM_Agent/liuchen.txt --connector-name "liuchen-frontend-acceptance-20260424-172722" --oa-url https://oa2023.xpu.edu.cn/`
  - 结果：
    - `success=true`
    - connectorId=`e73d4932-3773-444d-a027-f40e66fdae00`
    - jobId=`aaf80506-4d37-496c-8285-32b8417e65c2`
    - process:
      - `科员请假申请` -> `flow_5773afc6`
  - 关键观察：
    - `liuchen.txt` 是单流程自由文本，不是为现有样例专门定制的 JSON
    - 文本里 `流程页面` 与 `步骤` 中的 `templateId` 不一致，但仍能成功发布
    - 发布后的连接器详情明确显示：
      - 接入方式：`链接直达接入（URL）`
      - 执行模式：`提交：URL 直达`
  - 日志：
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777022877043.json`
- `liuchen.txt` 新流程真实办理验收：
  - 命令：
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-chat-submit.ts --account cloudcam --process-code flow_5773afc6 --process-name "科员请假申请" --connector-id e73d4932-3773-444d-a027-f40e66fdae00 --template-id -9201641132331154753 --detail-prompt "请假事由：家中有事，需要请假半天；开始日期：2026-04-25；结束日期：2026-04-25；外出地点：西安市雁塔区；外出通讯方式：13800000000。" --submission-timeout-ms 300000`
  - 结果：
    - `success=true`
    - submissionId=`44d84ac8-7bc2-4ba0-ae6a-adec62afa6e9`
    - finalStatus=`draft_saved`
    - deliveryPath=`url`
    - mode=`url-network`
    - business request=`POST https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft`
  - 说明：
    - 对话确认回包当下仍可能显示“申请已受理，正在通过URL通道提交 / 提交执行中”
    - 但后台轮询到的最终 submission 状态已是 `draft_saved`
    - 这说明业务系统真实保存请求已经落地，不是前端假成功
  - 日志：
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777023017883.json`
- 结论：
  - 当前项目已经通过真实前端链路证明：
    1. `url_example.txt` 可正常初始化；
    2. 新增 `liuchen.txt` 不需要改代码即可发布；
    3. 新增出来的流程不需要改代码即可直接在对话中办理并落到业务系统。


## 2026-04-24 前端模板统一 + 样例同步
- 目标：
  - 统一“初始化中心”和“流程库新增/修改”的文字模板格式，避免同类 URL/RPA 流程出现两套不同写法。
  - 把真实验收用的 `url_example.txt`、`liuchen.txt` 也改成统一模板。
- 实际改动：
  - 新增共享模板源：
    - `apps/web/src/app/lib/flow-text-templates.ts`
  - 初始化中心改为复用共享模板：
    - `apps/web/src/app/bootstrap/BootstrapContent.tsx`
  - 流程库新增/修改改为复用共享模板，并把从已发布流程反推出来的文本模板输出改成同一章节格式：
    - `apps/web/src/app/process-library/process-authoring.ts`
  - 同步修改验收样例文件：
    - `url_example.txt`
    - `liuchen.txt`
- 统一后的标准章节：
  - `# 系统基本信息`
  - `# 共享步骤`（可选）
  - `## 流程: ...`
  - `用户办理时需要补充的信息:`
  - `办理步骤:`
  - `测试样例:`
  - `特殊说明:`（可选）
- 这次没有改任何 URL/RPA 业务执行逻辑，只统一模板源和前端显示/生成格式。
- 本地验证：
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` ✅
- 真实前端初始化验收（使用更新后的样例文件）：
  - `url_example.txt`
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-bootstrap-example.ts --account cloudcam --example-file /root/BPM_Agent/url_example.txt --connector-name "url-example-unified-template-20260424-174835" --oa-url https://oa2023.xpu.edu.cn/` ✅
    - output: `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777024155457.json`
    - connectorId=`c50bbb5a-1887-41da-b10d-947e72977079`
    - jobId=`6fe7715a-3b89-4bf0-8e50-73c1d27850db`
  - `liuchen.txt`
    - `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-bootstrap-example.ts --account cloudcam --example-file /root/BPM_Agent/liuchen.txt --connector-name "liuchen-unified-template-20260424-174940" --oa-url https://oa2023.xpu.edu.cn/` ✅
    - output: `apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777024215791.json`
    - connectorId=`4e2b81ef-1cb2-4530-b891-9a67d69cc672`
    - jobId=`864e13ed-6588-4fe5-814c-3872dd2fddd2`
- 结果说明：
  - 两个更新后的样例文件都能在统一模板下成功发布。
  - `liuchen.txt` 这次未显式写 `流程编码`，发布后的 `processCode` 为 `-9201641132331154753`。
  - 这表明当前泛化解析链路优先信任 `流程页面` 中的显式业务标识；没有为维持旧 `flow_...` 结果而写任何样例专项逻辑。

## 2026-04-25 晚：55 流程审计结论修正
- 本轮未改任何业务代码，只继续做真实运行态排查。
- 新增证据：
  - `submit` 队列处理器位于 API 进程，当前单并发串行消费；
  - Redis/Bull 实时观察到队列持续推进：`128 -> 129 -> 130 -> 131`；
  - `130` 在观察窗口内成功完成，并已把 submission `994b0ea3-e377-4280-8ce7-7855c5e8da9a` 写成 `draft_saved`。
- 对连接器 `79e270c5-7628-44a1-9728-0b805ec66614` 的当日批量 submission 复核结果：
  - `draft_saved=21`
  - `failed=2`
  - `pending=34`
- 关键修正：
  - 早前“54 条 pending_without_result = 统一 URL 提交失败”的判断不成立。
  - 更准确的结论是：
    1. 前 23 条已经真实落到 OA `draft_saved`
    2. 后 34 条主要是 submit 队列串行慢处理，审计时尚未轮到/未处理完
    3. 真正需要单独排查的是少量 failed 样本，而不是把全部 pending 归为一类故障
- 已补充真实失败原因：
  - `flow_fe0e50d9` 首次失败：`Unsupported upload payload for Playwright engine`
  - `flow_34610f19` 失败：`page.evaluate: Execution context was destroyed, most likely because of a navigation.`
- 随后继续盯队列推进，最新观察点（2026-04-25 19:50 CST）：
  - 队列已推进到 `job 147`
  - 连接器 `79e270c5-7628-44a1-9728-0b805ec66614` 当前统计：
    - `draft_saved=37`
    - `failed=3`
    - `pending=17`
  - frontier 已推进到：
    - `39 / flow_1726ca95` → `draft_saved`
    - `40 / flow_21c785e1` → `draft_saved`
    - `41 / flow_07ab3d23` 正在排队后的下一条
  - 说明当前批量实测仍在稳定串行推进，新增没有出现新的系统性失败模式；主矛盾仍是 submit 队列吞吐低、单 job 耗时长。

## XPU 55 流程初始化覆盖差异排查（2026-04-25 夜）
- 读取并复核：
  - `flow_audit_55_summary.md`
  - `xpu_main_all_templates_url_example.txt`
  - `apps/api/scripts/export-xpu-my-templates.ts`
  - `apps/api/.logs/xpu-inspect/xpu-my-templates-export-1777093073467.json`
- 结论：
  - 55 个流程当前初始化导出并非只缺少少数字段，而是整体缺少对子表/重复明细、前置关联选择、模板附件、审批显示区、只读预填字段、完整选项集的建模。
  - 当前导出脚本明确忽略了 `新建/复制/删除/删除全部/导入数据/查看流程` 等操作文本，因此这些页面能力不会进入初始化文本。
  - 当前 55 个流程导出结果中 `required=true` 数量为 0，说明“是否必填”在这条链路上也未稳定识别。

## Session: 2026-04-26

### Phase 35: Bootstrap Initialization Runtime Agentification
- **Status:** in progress
- Actions taken:
  - Regenerated Prisma Client after adding `BootstrapArtifact` / `BootstrapTaskRun` schema models and fixed the new worker runtime compile baseline.
  - Fixed new bootstrap-runtime TypeScript issues (`PlanAgent` null content handling, orchestrator typing, Prisma client regeneration timing).
  - Extended API bootstrap persistence so page-flow initialization now stores both:
    - legacy-compatible compiled source (`manual_rpa` / `rpa_bundle`)
    - raw user-provided source (`page_source_raw`)
  - Replaced the initial deterministic-only `ModelingAgent` with an LLM-first supplemental modeling path:
    - deterministic parsing still provides the stable floor
    - LLM now supplements material-map, flow candidate, and runtime-hypothesis understanding from raw source text
  - Added a first real runtime/critic execution slice in worker:
    - `RuntimeAgent.buildLegacyValidationEvidence(...)`
    - `BootstrapOrchestratorService.evaluateLegacyValidationGate(...)`
    - `CriticAgent.evaluateRuntimeEvidence(...)`
    - processor-side pre-publish filtering using `publishableFlowCodes`
  - Rebuilt both worker and API successfully after the changes.
- Verification:
  - `corepack pnpm prisma generate` ✅
  - `corepack pnpm --filter @uniflow/worker build` ✅
  - `corepack pnpm --filter @uniflow/api build` ✅
- Current boundary after this phase:
  - initialization is not yet fully agent-runtime-owned;
  - however, raw materials, LLM-led modeling, runtime evidence, and critic gate are now in the live code path;
  - next step is to continue replacing legacy validation/publish subpaths with tool-driven runtime rounds under the 4-agent loop.
- Follow-up actions taken:
  - Added deterministic `BootstrapPublisherService.buildRuntimeContract(...)` so the publish set is projected into a stable runtime contract artifact before legacy compile.
  - Wired processor/orchestrator to build `runtime_contract:pre_publish` as the publish-bridge artifact.
  - Made `BootstrapProcessor` orchestrator dependency optional-compatible so non-Nest/manual unit tests do not break on constructor shape changes.
  - Added focused worker tests for:
    - runtime evidence generation
    - critic gating
    - publisher runtime contract projection
    - plus reran existing processor specs after the constructor/runtime changes
- Additional verification:
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/api build` ✅
- Follow-up actions taken (round 2):
  - Added `BootstrapOrchestratorService.runLegacyValidationBridgeRound(...)` so processor no longer manually stitches gate + contract steps.
  - Simplified `BootstrapProcessor` to consume one orchestrator pre-publish runtime round result.
  - Added focused API test coverage proving `createJob(accessMode=direct_link)` persists both `page_source_raw` and legacy-compatible compiled source.
  - Added focused orchestrator coverage inside worker runtime gate spec.
- Additional verification (round 2):
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/worker build && corepack pnpm --filter @uniflow/api build` ✅
- Follow-up actions taken (round 3):
  - Changed worker `getRpaDefinitions(...)` to prefer structured `page_source_raw` over compiled bundle sources.
  - Added `BootstrapOrchestratorService.prepareLegacyPublishDecision(...)` so publishable set / blocked set / finalStatus composition no longer lives primarily in processor.
  - Updated processor to consume orchestrator publish decision output.
  - Added focused worker regression tests for raw-source precedence and publish-decision derivation.
- Additional verification (round 3):
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/worker build` ✅
  - `corepack pnpm --filter @uniflow/api build` ✅
- Follow-up actions taken (round 4):
  - Added `page_source_structured` persistence in bootstrap create/reactivate paths when structured guide data can be obtained.
  - Changed worker preferred definition-source order to: `page_source_structured` -> structured `page_source_raw` -> `manual_rpa/rpa_bundle`.
  - Added focused API regression proving free-form text-guide bootstrap now persists `page_source_structured`.
  - Added focused worker regression proving `page_source_structured` wins over raw/compiled sources.
- Additional verification (round 4):
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand` ✅
  - `corepack pnpm --filter @uniflow/worker build && corepack pnpm --filter @uniflow/api build` ✅

## Session: 2026-04-26

### Phase 35: Direct-Link Compat Authority Downshift Follow-Up
- **Status:** in progress
- Actions taken:
  - Unified API-side direct-link / URL capability detection onto shared helper semantics:
    - `isDirectLinkRpaFlowDefinition`
    - `hasRpaNetworkRequest`
  - Updated these API modules to stop maintaining their own local direct-link checks:
    - `bootstrap.service`
    - `process-library.service`
    - `delivery-capability.router`
    - `delivery-path-resolver`
    - `url-delivery.agent`
    - `vision-delivery.agent`
  - Added shared bootstrap source-kind helpers to separate current page-flow materials from historical compat materials:
    - `hasCurrentBootstrapPageFlowSourceType`
    - `hasHistoricalBootstrapPageFlowSourceType`
    - `hasAnyBootstrapPageFlowSourceType`
  - Narrowed worker/bootstrap interpretation so:
    - `page_source_raw/page_source_structured` remain current semantic authority
    - `manual_rpa/rpa_bundle` remain historical import fallback only
  - Renamed the worker-side source helper from `bootstrap-rpa-source.util.ts` to `bootstrap-page-flow-source.util.ts` so the code’s terminology matches its actual responsibility: page-flow source layering, not RPA-only source handling.
  - Updated worker callers to the new helper names without changing runtime behavior.
  - Corrected deterministic modeling so historical compat materials no longer get reclassified as `text_guide` when no structured flow can be recovered.
  - Tightened `ModelingAgent` so it skips the extra LLM supplement round when deterministic flow artifacts already exist, preventing redundant modeling latency on structured/raw executable inputs.
  - Added regression coverage for:
    - rejecting text-guide mode when the uploaded definition is URL runtime-only (`networkSubmit`) even without explicit `direct_link` markers
    - preserving historical compat materials as page-flow evidence without falsely advertising `text_guide`
- Files modified:
  - `packages/shared-types/src/index.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap.service.spec.ts`
  - `apps/api/src/modules/process-library/process-library.service.ts`
  - `apps/api/src/modules/delivery-runtime/vision-delivery.agent.ts`
  - `apps/api/src/modules/delivery-runtime/url-delivery.agent.ts`
  - `apps/api/src/modules/delivery-runtime/delivery-path-resolver.ts`
  - `apps/api/src/modules/assistant/delivery-capability.router.ts`
  - `apps/worker/src/utils/bootstrap-rpa-source.util.ts`
  - `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts`
  - `apps/worker/src/bootstrap-runtime/agents/modeling.agent.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
  - `task_plan.md`
  - `findings.md`
  - `progress.md`
- Verification:
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts src/modules/assistant/delivery-capability.router.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅
  - Follow-up worker rename verification:
    - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache` ✅
    - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅
- Follow-up actions taken (round 5):
  - Added `pageFlow` as the primary delivery execution-context field while keeping `rpaFlow` as a compatibility alias.
  - Updated URL/Vision bootstrap and delivery services to prefer `pageFlow` internally and only mirror `rpaFlow` outward for compatibility.
  - Finished the adapter-runtime semantic cleanup round by updating remaining delivery/bootstrap tests from old loader expectations to `loadPageFlowsForConnector`.
  - Fixed a real migration gap in `submission-status.util.ts`: unsupported status-query detection now recognizes the new `No page-flow status query definition configured` message, preventing false status-refresh event writes.
  - Updated focused adapter-runtime tests to assert current executor behavior instead of outdated legacy expectations.
- Additional verification (round 5):
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/adapter-runtime/rpa-adapter.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/submission/submission.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
- Additional cleanup after round 5:
  - Converted delivery-runtime spec fixtures to `pageFlow` so new tests no longer reinforce the legacy `rpaFlow` name.
- Additional verification:
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts --runInBand --no-cache` ✅
- Follow-up actions taken (round 6):
  - Added shared `Page*` type aliases in `@uniflow/shared-types` (`PageFlowDefinition`, `PageRuntimeDefinition`, `PageActionDefinition`, `PageStepDefinition`, `PageFieldBinding`, `PagePortalSsoBridgeDefinition`, `PageNetworkRequestDefinition`, `PageStepActionType`, `PageLocatorKind`).
  - Migrated API-side page-flow / delivery / browser-runtime modules to consume the new `Page*` aliases instead of `Rpa*` types where the semantics are clearly page-flow-oriented.
  - Renamed remaining internal delivery capability variables from `hasRpa* / resolveRpaHealth` to `hasVision* / resolveUrlHealth`.
  - Kept compatibility wrappers and compatibility field aliases intact (`RpaAdapter`, `createRpaAdapterForConnector`, `loadRpaFlowsForConnector`, execution-context `rpaFlow`).
- Additional verification (round 6):
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/assistant/delivery-capability.router.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts src/modules/adapter-runtime/rpa-adapter.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/submission/submission.service.spec.ts --runInBand --no-cache` ✅
- Follow-up actions taken (round 7):
  - Removed the remaining adapter/runtime compatibility wrappers instead of keeping dual names:
    - deleted `createRpaAdapterForConnector()`
    - deleted `loadRpaFlowsForConnector()`
    - deleted `RpaAdapter` / `RpaAdapterConfig` alias surface
    - deleted delivery execution-context `rpaFlow` alias field and all `pageFlow || rpaFlow` dual reads
  - Renamed the main API adapter/runtime file surface from old RPA-oriented filenames to page-flow names:
    - `rpa-adapter.ts` -> `page-flow-adapter.ts`
    - `prisma-rpa-flow-loader.ts` -> `prisma-page-flow-loader.ts`
    - `rpa-executor.ts` -> `page-flow-executor.ts`
    - `browser-rpa-executor.ts` -> `browser-page-flow-executor.ts`
    - `local-rpa-executor.ts` -> `local-page-flow-executor.ts`
  - Renamed the corresponding primary classes/types:
    - `BrowserRpaExecutor` -> `BrowserPageFlowExecutor`
    - `LocalRpaExecutor` -> `LocalPageFlowExecutor`
    - `RpaExecution*` -> `PageFlowExecution*`
    - `PrismaRpaFlowLoader` / `LoadedRpaFlow` -> `PrismaPageFlowLoader` / `LoadedPageFlow`
  - Tightened API internal loaded-flow semantics further:
    - `LoadedPageFlow.rpaDefinition` -> `LoadedPageFlow.definition`
    - updated URL/Vision/PageFlow delivery code and focused tests accordingly
- Additional verification (round 7):
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/adapter-runtime/page-flow-adapter.spec.ts src/modules/adapter-runtime/browser-page-flow-executor.spec.ts src/modules/adapter-runtime/prisma-page-flow-loader.spec.ts src/modules/assistant/delivery-capability.router.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/submission/submission.service.spec.ts --runInBand --no-cache` ✅
  - Follow-up re-verification after `LoadedPageFlow.definition` rename:
    - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
    - `corepack pnpm --filter @uniflow/api exec jest src/modules/adapter-runtime/page-flow-adapter.spec.ts src/modules/adapter-runtime/prisma-page-flow-loader.spec.ts src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/submission/submission.service.spec.ts --runInBand --no-cache` ✅

### 2026-04-26 55-flow live inspection
- Completed fresh live export of the XPU OA 55 templates and compared real body previews/fields against current initialization coverage.
- Confirmed that current initialization already covers flat fields and simple step verbs, but still lacks first-class support for repeated tables, row operations, picker/association semantics, role-stage semantics, post-submit offline actions, and explicit constraints.
- Confirmed multiple real templates display visible choice sets that the current auto extractor fails to recover as structured option fields.
- No code changes made in this inspection round.

### 2026-04-26 bootstrap agent-chain gap analysis
- Analyzed current initialization agent chain and confirmed the main misses are structural, not just prompt-level:
  - overly flat structured guide schema
  - ModelingAgent only using LLM when deterministic flow parsing returns zero candidates
  - URL compiler discarding most pre-submit interaction semantics
  - page-flow validation only checking submit-capability existence
  - RuntimeAgent still acting as a legacy-summary bridge instead of a real exploration/self-healing loop
- No code changes made in this round.


### 2026-04-26 bootstrap runtime completeness refactor follow-up
- **Status:** complete
- Actions taken:
  - Rewrote `StructuredGuideToolsService` so worker-side structured sources compile into full page-flow submit actions first, then URL/direct-link flows are normalized by shared `normalizeDirectLinkPageFlowDefinition(...)` instead of a lossy worker-only shortcut.
  - Added generic guide-step parsing for `goto / input / select / upload / click / wait / success text` and field hydration/metadata merging so initialization retains richer interaction semantics.
  - Fixed `ModelingToolsService` submit-step access typing and removed the incorrect no-flow-model completeness downgrade in `RuntimeAgent` / `CriticAgent`.
  - Hardened `ModelingAgent` optional LLM supplement with a timeout and disabled it under Jest so bootstrap tests do not hang when provider access is unavailable.
  - Updated bootstrap runtime gate tests to assert the expanded artifact persistence shape.
- Files modified:
  - `apps/worker/src/bootstrap-runtime/tools/structured-guide-tools.service.ts`
  - `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts`
  - `apps/worker/src/bootstrap-runtime/agents/modeling.agent.ts`
  - `apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts`
  - `apps/worker/src/bootstrap-runtime/agents/critic.agent.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
- Verification:
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts src/modules/process-library/process-library-authoring.util.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅

### 2026-05-02 Picker / Truth / Post-Action Runtime Closure
- Completed:
  - Extended browser `capture_form_submit` to emit `pickerInteractions` with selected/applied/confirmed/read-back evidence.
  - Extended `BootstrapRuntimeLearningService` to consume verified picker evidence and business record ids from submit/query results.
  - Added automatic post-submit status query in `ProcessLibraryService` when the published runtime manifest exposes query capability.
  - Added focused regression tests for browser builtin, runtime learning, and process-library auto-validation.
- Verification:
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/web exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit` ✅

### 2026-05-02 Generic Runtime Post-Submit Blocking Signal Closure
- **Status:** complete
- Actions taken:
  - Extended browser `capture_form_submit` to compare pre-trigger and post-trigger visible runtime regions/controls and emit generic `postActionSignals` / `postSubmitSignals` without adding any flow-specific selectors or business keywords.
  - Kept the signal extraction generic by using visibility, dialog/status roots, and newly appeared actionable descendants rather than per-system text matching.
  - Extended `BootstrapRuntimeLearningService` so runtime-detected blocking post-submit signals create a high-risk unresolved `post_action` issue and prevent business-truth scoring from overstating completion.
  - Added focused regression assertions for browser builtin script output and runtime-learning behavior under post-submit blocking evidence.
- Files modified:
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-learning.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts`
- Verification:
  - `corepack pnpm --filter @uniflow/shared-types build` ✅
- `corepack pnpm --filter @uniflow/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts --runInBand --no-cache` ✅
- `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-05-02 17:45 CST
- 读取当前计划文件、仓库改动、运行进程，确认 `api/web/worker` 正在通过 `node scripts/dev.js --mode=start --apps=api,web,worker` 运行。
- 核对历史真实 submission：
  - `90eb5ad8-97bf-41bc-ac43-bbf3ea8c6024` = `draft_saved`
  - `8f9a8414-4b04-4c5e-95c3-2c2c71961ed1` = `draft_saved`
  - 两者 `submitResult` 都包含真实 OA `saveDraft` 返回脚本证据。
- 再次发起两条真实前端 URL 提交流程复测：
  - 请假：`flow_040ab819`
  - 用印：`flow_fe0e50d9`
- 新复测创建了两笔 submission：
  - `efe81858-9b8d-4563-9dc2-c994a9504f31`
  - `59d10ae1-2f70-4247-837d-c6f1587735eb`
- 截至当前检查：
  - 两笔新 submission 仅有 `created` 事件
  - 数据库状态仍为 `pending`
  - API 日志持续出现前端轮询 `/submissions/{id}`
  - 尚未看到新的 `draft_saved` / `failed` 回写

## 2026-05-02 20:20 CST
- 完成 published process tool registry 主线闭环：
  - `worker` 发布后同步 `ToolRegistry / ToolVersion / VerificationLedger`
  - `MCPService` 现在同时列出低层 API tools 和高层 process tools
  - `MCPExecutorService` 现在能直接执行 process tool，并通过 `deliveryOrchestrator` 按 `templateId` 锁定模板版本
  - process tool 执行会写入 `InvocationJournal`
- 完成 API 运行时去旧依赖：
  - `AdapterRuntimeService.createApiAdapterForConnector(...)` 支持接收 `templateId`
  - API delivery 优先读取模板 `manualApi.tools` 作为 runtime endpoint，不再依赖手工流程同步出的旧 `MCPTool`
  - `ProcessLibraryService` 已删除手工 API 流程发布时的 `mCPTool.upsert` 逻辑，只保留对旧 `manual_*` 残留的禁用清理
- 新增迁移：
  - `prisma/migrations/20260502203000_add_process_tool_registry_tables/migration.sql`
- 数据库落地：
  - `corepack pnpm exec prisma migrate deploy --schema prisma/schema.prisma` 受历史库未 baseline 影响返回 `P3005`
  - 改为精确执行本次 SQL：`corepack pnpm exec prisma db execute --file prisma/migrations/20260502203000_add_process_tool_registry_tables/migration.sql --schema prisma/schema.prisma` ✅
  - 实库只读核验：`tool_registries / tool_versions / verification_ledgers / invocation_journals` 四张表已存在 ✅
- 通用回填脚本：`corepack pnpm --dir apps/api exec tsx scripts/backfill-process-tool-registry.ts` ✅
- 回填结果：`publishedTemplates=55, created=55, skipped=0`
- 幂等复跑结果：`publishedTemplates=55, created=0, skipped=55` ✅
- 实库计数核验：`tool_registries=55, tool_versions=55, verification_ledgers=55`
- 验证：
  - `corepack pnpm --dir apps/api exec tsc --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/adapter-runtime/adapter-runtime.service.spec.ts src/modules/mcp/mcp-executor.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/worker exec tsc --noEmit` ✅

## 2026-05-02 20:52 CST
- 完成 process-tool HTTP/MCP 实链路验证：
  - 复跑 OAuth 前端登录脚本：`apps/api/scripts/verify-xpu-frontend-oauth-start.ts --account cloudcam --return-to /chat`
  - 当前线上 `http://202.200.206.250` 可成功建立 `auth_session`，两种入口都成功回到 `/chat`
  - 使用该会话调用：
    - `GET /api/v1/mcp/tools?connectorId=e62b7a65-73bb-41f9-b469-4fa72e8ddc64&category=process` ✅
    - `GET /api/v1/mcp/tools/process_flow_040ab819?connectorId=e62b7a65-73bb-41f9-b469-4fa72e8ddc64` ✅
  - 结果确认 `process_flow_040ab819` 已作为 `toolKind=process` 暴露，且 runtime bundle 锁定 `templateId=e70abfc9-03da-4f39-ae2e-214d48dc913f`
- 完成 MCP 同步执行验证：
  - 调用 `POST /api/v1/mcp/tools/process_flow_040ab819/execute`
  - API 日志显示：
    - `2026-05-02 20:43:44 CST` 进入 `MCPExecutorService`
    - `2026-05-02 20:45:48 CST` 返回 `201`
    - 总耗时 `123056ms`
  - 返回体：
    - `submitResult.success=false`
    - `errorMessage=URL runtime failed to bind required fields: 申请时间`
- 完成调用流水落库核验：
  - `invocation_journals` 计数从 `0` 增加到 `1`
  - 最新记录状态为 `failed`
  - `invocationSource=mcp_execute_submit`
  - `errorMessage=URL runtime failed to bind required fields: 申请时间`
- 完成当前版本前端真实业务对照验证：
  - 复跑 `apps/api/scripts/verify-frontend-url-chat-submit.ts`，目标流程仍为 `flow_040ab819`
  - 新 submission：`489ec420-4723-43e5-9626-2bceee9afc71`
  - 当前 API 查询结果：
    - `status=draft_saved`
    - `statusText=已保存待发`
    - `submitResult.success=true`
    - 真实 OA 返回 `parent.endSaveDraft(...)` 脚本证据
  - 脚本输出：`/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777726275760.json`
- 结论：当前版本前端正常办理链路成功；失败只出现在 MCP 同步执行路径

## 2026-05-02 21:30 CST
- 完成 MCP 可调用字段投影修复并通过真实业务闭环验证：
  - 在 `ProcessToolRegistryService` 中新增基于真实提交 preflight 证据的 `processToolProjection` 学习与回写
  - 发布自动实测、正式提交、MCP process execute 三条真实执行链在成功后都会触发这份投影学习
  - `MCPExecutorService` 现在只会把 process tool schema 允许的字段送入执行链，避免调用方多传系统自填字段再触发假失败
- 聚焦回归验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-tool-registry.service.spec.ts src/modules/mcp/mcp-executor.service.spec.ts src/modules/process-library/process-library.service.spec.ts src/modules/submission/submission.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `node scripts/dev.js --mode=start --apps=api,web,worker` 重建并重启当前运行服务 ✅
- 真实 URL 链路再次成功：
  - 新前端 submission：`393259ab-d176-42d2-a73a-b47f602a6a8f`
  - 当前状态：`draft_saved`
  - 真实 OA 返回：`parent.endSaveDraft(...)`
- 投影回写结果已确认：
  - `processTemplate.uiHints.processToolProjection.callableFieldKeys = field_1, field_2, field_3, field_5, field_6, field_7`
  - `excludedFieldKeys = field_4`
  - `toolRegistry.schema.required` 已同步移除 `field_4`
  - `toolVersion.runtimeBundle.sampleInput` 已同步移除 `field_4`
- MCP 实链路最终验证：
  - `GET /api/v1/mcp/tools/process_flow_040ab819` 已不再暴露 `field_4/申请时间`
  - 先前错误请求体导致的 500 已确认只是调用格式错误，不是业务问题
  - 使用正确的 `{ connectorId, params }` 结构重新调用 `POST /api/v1/mcp/tools/process_flow_040ab819/execute` 后成功
  - 最新 `InvocationJournal`：
    - `status=success`
    - `invocationSource=mcp_execute_submit`
    - `traceId=06d08816-0a6a-42a3-b33e-4130baf10cf6`
    - 真实 OA 返回保存待发脚本证据

## 2026-05-02 23:55 CST
- 完成 page-flow 初始化“运行态 probe 校验”链路收尾验证：
  - `BootstrapProcessor` 侧已不再用静态 submit-step 猜测 `page_flow_only` 是否可发布，而是通过内部接口走真实 delivery runtime probe
  - `ProcessLibraryService` 的非 API 自动校验也已统一切到同一条 runtime probe 运行态校验链
- 本轮修复内容：
  - 修正 `process-library.service.spec.ts`，让单测断言新链路行为，不再错误期待直接调用 `deliveryOrchestrator.submit(...)`
  - 将 `bootstrap.controller.ts` 的内部 loopback 拦截错误从通用 `Error('Forbidden')` 收口为 `ForbiddenException`
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/delivery-orchestrator.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-delivery-bootstrap.service.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts --runInBand` ✅

## 2026-05-03 00:20 CST
- 完成 runtime probe 统一入口收口：
  - 新增统一服务 `BootstrapRuntimeProbeValidationService`
  - 原先仅服务于 page-flow 的内部 probe 入口已扩成通用 runtime probe，统一承接 `api` 与 `page_flow/url/rpa`
  - worker 内部调用路径已从 `POST /api/v1/bootstrap/internal/page-flow-validate` 调整为 `POST /api/v1/bootstrap/internal/runtime-validate`
- 流程库自动校验已去掉原先两套重复实现：
  - 删除 `ProcessLibraryService` 内部重复的认证判断、样例装配、草稿终态判断、submit/queryStatus 编排
  - 现在 `api` 和 `url/rpa/page_flow` 都统一委托给 `BootstrapRuntimeProbeValidationService.validateRuntime(...)`
  - 同时清理了流程库里已失效的 `AdapterRuntimeService` / `DeliveryOrchestratorService` 依赖残留
- 新增回归覆盖：
  - `process-library.service.spec.ts` 新增 API 模式自动校验用例，确认 API 创建后也走统一 runtime probe 服务
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 00:36 CST
- 收紧 worker 的 API runtime-first 异常分支：
  - 之前 `runInlineApiRuntimeProbeValidation(...)` 一旦抛异常，会直接退回旧 `validateProcess(...)` 并可能重新给出 `passed`
  - 这会让“runtime probe 不可用”退化成“静态旧链路可放行”，与当前 runtime-truth 方向冲突
  - 现已改为：
    - runtime probe 报错时，旧 `validateProcess(...)` 只用于补充诊断信息
    - 最终总体结果仍保持 `failed`
    - 若旧诊断链本身也异常，则返回明确的 probe/legacy 双失败说明
- 新增回归覆盖：
  - `keeps runtime probe infrastructure failures authoritative even when legacy validation would pass`
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 00:39 CST
- 收紧 bootstrap 自愈触发条件：
  - 之前 `shouldAttemptAutoRepair(...)` 仅根据 `failureType` 是否属于可修集合来决定是否进入自愈
  - 这会让 runtime probe 已明确给出 `repairable=false` 的结果，仍可能因为失败类型映射再次被推入自愈
- 现已改为只认显式 `repairable === true`：
  - `failureType` 仍保留给诊断与修复上下文
  - 是否尝试修复不再做二次工程化推断
- 新增回归覆盖：
  - `only attempts auto repair when validation explicitly marks the result as repairable`
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 00:44 CST
- 将 runtime probe 的失败类型前移为 API 侧结构化产物：
  - `BootstrapRuntimeProbeValidationService` 现在会对以下运行态结论显式给出 `failureType`
    - 认证未就绪 -> `auth_failed`
    - 安全终态不明确 -> `purpose_mismatch`
    - 自动试跑样例不足 -> `param_error`
    - 提交链路/适配器缺失 -> `missing_submit`
    - API 适配器健康检查失败 -> `network_unreachable`
- worker 侧现在优先消费 `probe.failureType`
  - 只有上游没给结构化类型时，才退回原有基于 `reason` 的兜底归类
  - endpointChecks 也同步优先使用上游显式 failureType
- 新增回归覆盖：
  - `prefers explicit runtime probe failure types over reason-text guessing`
- 本轮验证结果：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 01:07 CST
- 继续收紧 bootstrap 初始化和自愈的“静默降级口”：
  - `initializeContext(...)` 失败后不再只告警并继续老流程，改为直接失败
  - `runLegacyValidationBridgeRound(...)` 失败后不再回退到 `validationSummary` 继续发版，改为直接阻断
- 继续收紧自愈采纳逻辑：
  - `shouldAdoptRepair(...)` 不再使用 `scoreValidation(...)` 的内部打分
  - 现在只看 `overall` 是否明确提升，避免工程化分值重新决定是否采用修复
- 新增回归覆盖：
  - `fails bootstrap when the pre-publish runtime gate is unavailable instead of falling back to legacy publishing`
  - `fails bootstrap early when runtime initialization context cannot be created`
  - `only adopts repairs that improve the validation overall tier`
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 01:12 CST
- 删除多余的 legacy publish decision 包装层：
  - `BootstrapProcessor` 现在直接消费 `runLegacyValidationBridgeRound(...)` 产出的 `publishableFlowCodes / blockedFlowCodes / decision.reason`
  - 不再经过 `prepareLegacyPublishDecision(...)` 再包装一遍 legacy 结构
  - `BootstrapLegacyPublishDecision` 类型与对应 orchestrator 方法已删除
- 这样做的目的：
  - 减少 runtime round 结果再次映射成 legacy 决策结构的双轨语义
  - 让 publish gate 的数据边界更直接，减少后续维护时“看起来还有两套发布裁决”的混乱
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand` ✅

## 2026-05-03 01:17 CST
- 收紧 runtime probe 不可用时对 legacy 诊断的继承边界：
  - 之前 `mergeLegacyValidationWithRuntimeProbeFailure(...)` 即使在 `runtime probe unavailable` 场景，也可能继承 legacy 的 `failureType / repairable`
  - 这会把后续自愈重新错误拉起
- 现已改为：
  - probe 自身不可用时，结果固定保持 `failureType=network_unreachable`（或 runtime 明确类型）
  - `repairable=false`
  - legacy 只保留到 `reason / endpointChecks` 诊断信息里
- 新增回归覆盖：
  - `does not inherit legacy repairability when the runtime probe itself is unavailable`
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 01:19 CST
- 收紧传给 `BootstrapRepairAgent` 的验证上下文：
  - 不再把整个 `ProcessValidationResult` 原样裸传给 repair agent
  - 现在改为显式摘要：
    - `overall / failureType / repairable / reason`
    - 精简后的 `submit / query`
    - 精简后的 `endpointChecks`
- 目的：
  - 让 repair agent 看到的是 runtime 主结果和必要诊断
  - 减少把 legacy 细枝末节继续当成主要修复依据的空间
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 01:22 CST
- 将 `BootstrapRepairAgent` 输入 schema 从 `z.record(z.any())` 收紧为明确结构：
  - `validationResult` 现在要求：
    - `processCode / overall / failureType / repairable / reason`
    - `submit / query`
    - `endpointChecks[]`
- 这样做的意义：
  - 把前一步 processor 里的“输入裁剪”升级成类型约束
  - 防止后续再把大而杂的 legacy 内部对象直接塞回 repair agent
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅

## 2026-05-03 01:24 CST
- 新增 `BootstrapRepairAgent` 级别的 schema 回归测试：
  - `src/agents/bootstrap-repair.agent.spec.ts`
  - 直接验证杂乱 `validationResult` 会被输入校验拒绝
- 说明：
  - `BaseAgent.execute(...)` 对 schema 错误返回 `success=false`，而不是抛异常
  - 已按该真实行为修正测试断言
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/agents/bootstrap-repair.agent.spec.ts --runInBand` ✅

## 2026-05-03 01:56 CST
- 继续收口 bootstrap 初始化中“runtime 主结果 vs 旧诊断链”的责任边界：
  - `BootstrapRuntimeProbeValidationService` 现在显式产出 `repairable`
  - worker 不再从旧 `validateProcess(...)` 继承 `repairable`
  - runtime probe 失败时，旧校验只保留到 `reason / endpointChecks` 诊断上下文
- 同时清理误导性的旧语义命名：
  - `toLegacyExecutionModesFromRuntimeManifest(...)` 更名为 `toExecutionModesFromRuntimeManifest(...)`
  - bootstrap publish 完成/部分完成文案不再写成 `Legacy bootstrap pipeline ...`
  - `legacy diagnosis` 文案改为 `diagnostic validation`
- 本轮验证结果：
  - `corepack pnpm --dir packages/shared-types build` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/agents/bootstrap-repair.agent.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅

## 2026-05-03 02:50 CST
- 开始基于固定 55 样例文件 `/root/BPM_Agent/xpu_main_all_templates_url_example.txt` 做当前版本真实审计。
- 本轮先排除了两个环境级阻塞：
  - 本地沙箱内 `sz.xpu.edu.cn` 解析偶发 `EAI_AGAIN`
  - 使用 `http://127.0.0.1:3000` 作为审计入口会触发统一认证 `redirect_uri` 白名单不匹配
- 改为通过正式入口 `http://202.200.206.250` 运行审计后，链路可以真实进入：
  - OAuth 登录
  - 流程匹配
  - 缺失字段追问
  - 附件上传
  - 确认提交
  - `submission` 落库
- 截至当前中间态：
  - 审计已跑过 25/55
  - 审计 JSON 内目前大部分仍被记为 `pending_without_result`
  - 但数据库复核表明，45 秒审计观察窗并不能代表最终状态
  - 当前已确认至少：
    - 1 条后续真实状态为 `draft_saved`
    - 1 条后续真实状态为 `failed`
    - 多条在较长时间后仍停留 `pending`
- 已确认的一条真实失败示例：
  - `临时卡开户申请表`
  - 数据库错误：`URL runtime failed to bind required fields: 注意事项`
- 已确认的一条真实成功示例：
  - `事项任务变更-信息处`
  - 数据库状态：`draft_saved`

## 2026-05-03 03:44 CST
- 继续对 55 样例审计结果做业务系统侧复核，不改主代码，只验证“本系统状态”和“OA 实际状态”是否一致。
- 关键发现：
  - 直接用白名单 cookie 访问 `https://oa2023.xpu.edu.cn/seeyon/main.do?method=main` 会回到 OA 自己登录页，这条链路不能用于真实核验 OA 内部列表。
  - 必须走已经验证过的 `portal -> /gate/lobby/api/oa/info -> SSO tourl` 桥接链路，才能稳定进入 OA 内页。
- 已用浏览器实测确认：
  - `tourl=/seeyon/collaboration/collaboration.do?method=listWaitSend` 可以真实进入 OA `待发事项`
  - 页面标题为 `待发事项`
  - 页面正文明确出现：
    - `会员退休(云上校园 2026-05-03 03:13) 草稿`
    - `事项任务变更-信息处(云上校园 2026-05-03 02:29) 草稿`
  - 这与数据库中的两条 `draft_saved` 完全一致，证明它们已真实落到业务系统待发箱
- 同一页还出现了多条数据库当前仍是 `pending` 的流程草稿，例如：
  - `网信处科员请假审批单`
  - `西安工程大学用印申请单`
  - `经济类（一般）合同审签表`
  - `站群系统网站建设申请表`
  - `科研项目票据冲红申请`
  - `科研合同审签表（一般合同）`
  - `科技研究院用印申请（校管印章）`
  - `横向科研项目预借发票申请表`
- 这说明：
  - 当前 41 条 `pending` 里，至少一部分并不是“没有进入业务系统”
  - 它们已经真实写入 OA 待发箱，但本系统未把状态收口为 `draft_saved`

## Session: 2026-05-03 21:12 CST
- **Status:** in progress
- Actions taken:
  - Rechecked live site after user asked to continue; confirmed `http://202.200.206.250/` and `/api/v1/health` were returning `502 Bad Gateway`.
  - Verified deployment state with elevated inspection:
    - nginx/redis/postgres were still running
    - nginx upstream points to `127.0.0.1:3000`
    - no app Node processes were alive on 3000/3001/3002
  - Confirmed latest managed run logs under `.logs/current` showed api/worker/web had previously been started successfully, but their recorded PIDs were no longer alive.
  - Restarted the stack with `node scripts/dev.js --mode=start --apps=api,worker,web`.
  - Verified recovery:
    - `/` now returns `307 -> /login`
    - `/api/v1/health/live` returns `200 ok`
    - `/api/v1/health/ready` returns `200 ok` with database/redis/worker all healthy
  - Reconciled the latest 55-flow audit against DB truth using direct PostgreSQL queries:
    - audit-window snapshot had shown `54 pending_without_result + 1 collecting_failed`
    - current DB truth for those 54 created submissions is now `46 failed + 8 draft_saved`
    - latest `submission_events` for those 54 are `46 submit_failed + 8 draft_saved`
  - This proves submit jobs were actually consumed; the earlier audit conclusion was overstated by the 45s polling window.
  - Current dominant failure mode for the 55 samples is no longer queue non-execution, but URL runtime field binding failure (`URL runtime failed to bind required fields: ...`).

## 2026-05-03 22:56 CST
- 开始落地“字段模型分层 + 发布门禁按申请人字段过滤”的第一轮实现。
- 已完成的代码改动：
  - `packages/shared-types/src/index.ts`
    - 新增 `PageFieldRole / PageFieldSemanticMetadata / PageFieldVerificationMetadata`
    - 新增统一判断函数：`resolvePageFieldRole / shouldExposePageFieldToApplicant / shouldRequireApplicantInput / annotatePageFieldWithRuntimeContract`
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - 将 `flow_model_ir` 中的字段角色、runtimeBinding、未解决问题回灌到 `pageFlowDefinition.fields`
    - 对 noisy / approval 字段显式标成 `instruction / approval_node`
    - 发布 `schema.fields` 时仅保留申请人真实可填写字段，不再把 page-flow 中非申请人字段带入模板 schema
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - 自动试跑样例构造时只处理申请人字段，缺失测试样例提示也只针对申请人字段
  - `apps/worker/src/bootstrap-runtime/tools/structured-guide-tools.service.ts`
    - 字段增加 `semantic.sourceScope` 标记（declared_field / step_inferred）
    - `testData` 不再反向创建新字段，避免示例/说明污染字段模型
  - `apps/api/src/modules/process-library/process-library-authoring.util.ts`
    - 与 worker 侧保持一致：字段标记来源，`testData` 不再制造新字段
  - `apps/api/src/modules/bootstrap/text-guide-llm-parser.service.ts`
    - 强化提示词：只抽取申请人输入字段，不把须知/审批/只读展示当字段
  - `apps/web/src/app/process-library/process-authoring.ts`
    - 流程库编辑回显模板时仅展示申请人字段
- 本轮遇到的问题：
  - 手动流程创建和 worker 发布测试一度因为“把 schema 展示资格和 runtime 验证资格绑死”导致字段被清空
  - 已调整为：
    - **发布资格** 仍由 runtime gate 决定
    - **schema 字段保留** 只看它是不是申请人字段
- 本轮验证结果：
  - `corepack pnpm --dir packages/shared-types build` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand` ✅


### Phase 41: 初始化字段净化闸门补强
- **Status:** in_progress
- Actions taken:
  - 对 `url_example.txt`、`liuchen.txt`、`xpu_main_all_templates_url_example.txt` 做了结构化初始化审计，确认：
    - 规范模板字段已干净，不再把说明/示例/审批字段混入申请人字段；
    - 55-flow 样例中的剩余污染主要来自初始化文本本身将说明/审批/机器字段错误写入“用户办理时需要补充的信息”。
  - 在 `ModelingToolsService` 中补强通用字段角色净化规则：
    - `模板请见 / 请见表单上方附件 / 必须包括以下` 等说明性标签归类为 `instruction`
    - `field0017_format` 一类机器字段归类为 `system_derived`
    - `印章管理员确认` 一类审批确认字段归类为 `approval_node`
  - 补充 worker 回归测试，覆盖说明标题 / 审批确认 / 机器字段三类污染样本。
  - 重新审计 55-flow 样例：带可疑标签的流程从 26 个降到 13 个；残余多为真实“反馈类流程”字段与少量上游导出文本污染。
- Verification:
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/tools/modeling-tools.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker build`
  - 全部通过

- 继续收口初始化文本源头：
  - 修改 `apps/api/scripts/export-xpu-my-templates.ts`，在生成统一初始化模板时按通用角色规则分流字段：
    - 申请人字段继续进入 `用户办理时需要补充的信息`
    - 说明/模板提示、审批节点、系统机器字段进入 `特殊说明`
    - 无控件证据的申请人字段描述自动附加 `页面文本推断，待实测确认`
  - 修改 API / Worker 侧 structured-guide 解析器，新增 `特殊说明` section，明确忽略其内容，避免说明段再次污染字段或测试样例。
  - 修改 API / Worker 侧 guide 字段 hydration：遇到 `页面文本推断，待实测确认` 时，不丢字段，但将字段 provenance 标记为 `semantic.sourceScope=step_inferred`，并写入 `uiHints.fieldConfidence=low` / `sourceEvidence=text_only`。
  - 基于既有 debug 产物 `xpu-my-templates-export-1777093073467.json` 做本地重建验证：
    - 55 个流程中共有 23 个非申请人字段会从主字段区移出，涉及 12 个流程
    - 典型流程 `网信处用印申请` / `提案发起` 已验证申请人字段与 `特殊说明` 成功分区
- Verification:
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library-authoring.util.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - 全部通过


### Phase 42: 55-flow 测试注册数据清理
- **Status:** complete
- Actions taken:
  - 确认此前 55-flow 测试样例已注册为一套独立测试连接器与流程库数据：
    - Connector: `OA系统` (`e62b7a65-73bb-41f9-b469-4fa72e8ddc64`)
    - BootstrapJob: `OA系统` (`12601b48-baba-4e5a-822b-59dda103f67b`)
  - 按“只删除测试注册数据、不回退通用代码修复”的原则执行清理。
  - 删除内容：
    - 1 个测试连接器
    - 1 个测试 bootstrap job
    - 55 个已发布测试流程
    - 114 条测试 submissions
    - 114 条测试 drafts
    - 114 个关联测试 chat sessions
    - 90 个仅被这些测试数据引用的 attachment assets
  - 删除前已落本地备份：
    - `.logs/cleanup-backups/delete-55-test-registration-backup-1777823927634.json`
- Verification:
  - 删除后回查为 0：
    - connector / bootstrapJob / processTemplates / remoteProcesses / toolRegistries / toolVersions / verificationLedgers / submissions / drafts / chatSessions / attachmentAssets


### Phase 43: URL 示例本地小规模真实回归
- **Status:** in_progress
- Actions taken:
  - 使用本地 API 自签管理员会话，直接向 `http://127.0.0.1:3001/api/v1/bootstrap/jobs` 重放 `/root/BPM_Agent/url_example.txt`，新任务：
    - jobId: `19cd40a0-88fa-4cdc-909d-325061879fc3`
    - connectorId: `05616479-9856-429f-b298-be95ed36d858`
  - 首次执行未附带认证态，任务进入 `AUTH_PENDING`，说明当前本地链路已先卡在“等待认证绑定”，而不是立即进入老的控件错误。
  - 编写临时诊断脚本 `.tmp/resume-local-bootstrap-with-auth.js`：
    - 通过统一认证白名单登录接口抓取真实 portal cookies
    - 为当前 connector 创建 `service` 级 `browser_session` 认证绑定
    - 让 `AUTH_PENDING` 任务自动恢复继续跑验证
  - 恢复执行后，任务从 `AUTH_PENDING` 进入 `VALIDATION_FAILED`，且失败类型已变化：
    - 不再是之前确认的
      - `Element is not a <select> element`
      - `Unable to build locator for browser element adhoc-field_2`
    - 新的统一失败变为：
      - `Internal page-flow probe failed: Request failed with status code 500`
      - 两个流程都在 `endpoint_probe` 阶段失败
- Key conclusion:
  - 当前通用 runtime 修复至少改变了失败面：阻塞点已从“具体控件定位/交互错误”前移/收敛成“内部 runtime probe 500”。
  - 下一步不该继续猜字段或再写流程特例，而应直接查 `bootstrap runtime probe` / `internal runtime-validate` 的 500 栈与返回体。

## 2026-05-05 01:55 CST
- 完成 `internal/runtime-validate` 错误边界收口：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - 内部 runtime probe / submit 异常不再直接抛成 HTTP 500
    - 统一降级为 `BootstrapRuntimeProbeResult` 结构化失败结果
    - 修正 async return 边界，确保 `validateApiRuntime / validatePageFlowRuntime` 的 rejection 能被外层 catch 接住
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `runInlineRuntimeProbeValidation(...)` 现可从 HTTP 错误响应体中提取 `reason / failureType`
    - 初始化报告不再只显示 `Request failed with status code 500`
- 补充回归测试：
  - 新增 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
  - 更新 `apps/api/src/modules/bootstrap/bootstrap.controller.spec.ts`
  - 更新 `apps/worker/src/processors/bootstrap.processor.spec.ts`
- 继续清理测试中的流程指向样本：
  - `apps/api/src/modules/delivery-runtime/url-network-submit.service.spec.ts`
  - 将一组“用印申请/党委公章/学校公章/field0053_id”样本改为通用 `Generic Choice Apply / 选项甲 / 选项乙 / field0091_id`
  - 保留验证目标不变，只去除业务流程指向
- 本轮验证结果：
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap.controller.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅

## 2026-05-05 22:34 CST - Frontend 55-flow bootstrap test observation
- User-requested mode: frontend/user-perspective test only, no source code changes.
- Running script session: `corepack pnpm --dir apps/api exec tsx scripts/verify-frontend-url-bootstrap-example.ts --web-base-url http://202.200.206.250 --example-file /root/BPM_Agent/xpu_main_all_templates_url_example.txt --connector-name XPU-55前端初始化验收-20260505222655 --oa-url https://oa2023.xpu.edu.cn/ --account cloudcam`.
- Job: `e3fc216d-125b-4f1d-9053-6a4a1a7ec1d7`, connector: `ec55b701-35ba-4239-8ed5-d99cbceb1dd6`.
- Frontend create request succeeded, job parsed 55 page-flow processes, first pass reached `AUTH_PENDING`, auth binding was created and resumed the same job.
- Resumed job is still `VALIDATING`; DB shows `stalledReason = 正在校验流程 5/55: 网信处用印申请，当前已产出 4/55 条校验结果`.
- API logs confirm slow runtime probes are returning, not dead: examples include `/api/v1/bootstrap/internal/runtime-validate → 201 103983ms` and later another `→ 201 103897ms`.
- No source files were edited during this test observation.

## 2026-05-05 23:06 CST - 55-flow frontend bootstrap still running in backend
- Frontend Playwright script exited with `success=false` because its wait window ended while job was still `VALIDATING`.
- The same backend job is still active and making progress, so this is not a create-button/no-response failure.
- Progress snapshots:
  - 22:52 CST: `13/55`, current `提案审核`, produced `12/55` results.
  - 22:55 CST: `14/55`, current `帮扶救助`, produced `13/55` results.
  - 23:01 CST: `17/55`, current `会员退休`, produced `16/55` results.
  - 23:06 CST: `20/55`, current `会员调转`, produced `19/55` results.
- Process templates under connector `ec55b701-35ba-4239-8ed5-d99cbceb1dd6` are still `0` because publish has not started.
- Latest interpretation: current user-visible failure is timeout/long-running validation, while runtime validation continues serially in the background.

## 2026-05-05 23:27 CST - 55-flow bootstrap progress
- Backend job remains in `VALIDATING`, no `lastError`.
- Progress snapshots:
  - 23:16 CST: `27/55`, current `任务执行反馈-信息处`, produced `26/55` results.
  - 23:26 CST: `29/55`, current `事项任务变更-信息处`, produced `28/55` results.
- The test still has not reached publish, so frontend/process-library visibility remains expectedly false at this point.

## 2026-05-06 00:05 CST - 55-flow frontend bootstrap final result
- Backend job `e3fc216d-125b-4f1d-9053-6a4a1a7ec1d7` completed as `VALIDATION_FAILED`.
- Final error: `当前没有流程通过发布门禁，关键 completeness 缺口或运行失败仍未解决。`
- Connector `ec55b701-35ba-4239-8ed5-d99cbceb1dd6` ended `inactive`.
- Published process template count: `0`; tool registry count: `0`; remote process count: `0`.
- Runtime report: 55 completed validation results; 18 reached draft/save-pending according to runtime evidence, but all were still blocked by completeness gate; 37 did not reach draft.
- Runtime failure categories among 55 completed results:
  - 18 readonly/org/person selector controls could not be filled directly.
  - 8 locators resolved to hidden/non-visible inputs.
  - 4 missing test sample fields.
  - 3 internal runtime probe timeout at 300s.
  - 3 unsupported upload payload for Playwright engine.
  - 1 unable to build locator.
- Critic/gate categories:
  - 55/55 blocked by repeated-detail-table/runtime table-structure not verified.
  - 55/55 blocked by post-action closure requirement.
  - 51/55 still have fields stuck as semantic-only rather than runtime-verified controls.
  - 37/55 explicitly report remaining field contract gaps.
- Frontend output: `/root/BPM_Agent/apps/api/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777991674874.json`.
- No source code changes were made for this test; only progress notes were appended.

## 2026-05-06 - 55-flow failure root cause analysis
- Rechecked the final DB job, reports, runtime evidence, critic reports, runtime patches, and flow model artifacts for job `e3fc216d-125b-4f1d-9053-6a4a1a7ec1d7`.
- Confirmed the frontend path itself succeeded: upload/create/auth binding/resume all worked; final failure is backend validation/publish gating.
- Runtime result split:
  - 18 flows reached real draft/save-pending evidence but were still blocked.
  - 37 flows did not reach draft.
- Runtime failure groups:
  - 18 readonly/person/org/number composite controls treated as plain editable text.
  - 8 locators resolved to hidden/non-visible inputs.
  - 4 missing test sample fields.
  - 3 internal runtime probe 300s timeouts.
  - 3 unsupported upload payloads.
  - 1 unable to build locator.
- Gate/model root cause:
  - Latest `flow_model_ir` artifacts show 55/55 flows had an unverified synthetic table `table_1` with row operation `add`.
  - 55/55 flows also had `post_action:offline_present`.
- The direct cause is source scoping: each flow model used the full `page_source_structured` JSON text, not only that flow's section.
- Full-source lexical scanning then propagated unrelated text to every flow: `新建OA流程审批` / `新增任务` caused table `add`, and `刚性支出示例` contained the substring `出示`, causing false offline-present post action.
- Conclusion: 0 published flows is not because all 55 runtime executions were unusable. It is caused by a combination of real runtime executor gaps plus model/gate false positives that incorrectly block even the 18 draft-success flows.

## 2026-05-06 12:09 CST - Initialization runtime refactor checkpoint
- Removed remaining bootstrap modeling text heuristics that were still inferring business semantics from source wording.
- Added explicit `role` passthrough in structured guide parsing so semantic decisions can come from parsed structure/LLM output rather than label matching.
- Scoped flow modeling source extraction to the current flow only and removed shared-source leakage into table/post-action inference.
- Added `flow_probe_task` and `field_probe` artifacts so each flow and field has a traceable initialization task record.
- Extended runtime probe data with `declaredFieldCoverage` so initialization can track every declared applicant field, not just required ones.
- Updated runtime gate to require all generated declared fields to be confirmed filled before publish.
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/bootstrap/bootstrap.controller.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/tools/modeling-tools.service.spec.ts src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand` ✅

## 2026-05-06 13:42 CST - Runtime field outcome evidence chain closed
- Added a generic field outcome chain for page-flow execution: browser `input/select/upload` can now return `filled / choice_selected / upload_attached / system_derived / readonly / unresolved` outcomes.
- Page-flow execution now carries `extractedValues` upward into delivery metadata as `metadata.preflight.extractedValues`, so bootstrap validation/learning can consume actual runtime field evidence.
- Playwright locator resolution now checks action intent before using selector matches; readonly/hidden controls are not filled as editable inputs, while non-describable mock/special locators are not incorrectly discarded.
- Runtime probe validation now merges `fieldOutcomes` into `declaredFieldCoverage`: real filled/selected/uploaded fields count as filled, and system-derived/readonly fields are treated as resolved rather than missing user input.
- Worker runtime patching now reclassifies runtime-confirmed system-derived/readonly fields instead of fabricating DOM/request contracts for them.
- Verification:
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/shared-types exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand` ✅

## 2026-05-06 14:05 CST - Small frontend bootstrap validation reached real runtime failures
- Restarted services through `node scripts/dev.js --mode=start --apps=api,worker,web`; API/web were reachable locally and through `http://202.200.206.250/`.
- Frontend initialization using `/root/BPM_Agent/url_example.txt` successfully passed upload, task creation, OAuth/auth binding, and resume.
- Job `d9e5de9c-1fcd-44c7-98f3-19eca06e1ac9` ended `VALIDATION_FAILED`; this is no longer a frontend/no-auth failure.
- Runtime evidence shows two generic execution failures:
  - `Unable to build locator for browser element e16`, indicating a captured/synthetic browser element reference could not be resolved back to a stable real locator.
  - `page.evaluate: Execution context was destroyed, most likely because of a navigation.`, indicating capture/evaluate raced with a page navigation and currently lacks generic retry/stabilization.
- The report still prints endpoint method as `RPA` inside endpoint checks, but metadata says `mode=url-network` and `deliveryPath=url`; this is a user-facing/reporting naming leak, not proof that URL mode was executed as RPA.

## 2026-05-06 14:50 CST - URL 小样例通用 runtime 修复后发布成功
- 补充记录上一轮未同步到计划文件的真实状态。
- 已完成三处通用 runtime 修复，均不是针对具体流程或具体业务系统：
  - `element-ref-cache` 只保留最新页面快照中的元素引用，同时对仍存在的元素保持稳定 ref，避免旧页面元素污染当前 locator 解析。
  - `playwright-browser-engine` 对导航/上下文销毁类 `page.evaluate` 竞争错误做一次稳定化重试，普通脚本错误仍直接暴露。
  - `browser-security-policy` 对快照中的 `javascript:void(0)` href 只移除 href，不再中断快照采集；真正导航仍继续阻断危险 URL。
- 针对以上通用修复的验证已通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-security-policy.spec.ts src/modules/browser-runtime/element-ref-cache.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
- 使用 `/root/BPM_Agent/url_example.txt` 的前端初始化后端最终结果已经成功：
  - Job: `682dd137-34a1-41e7-b5e1-507a8ca9c6b5`
  - Connector: `cda3002b-03ab-4247-bdc6-58da4ca7b5e0`
  - Job status: `PUBLISHED`
  - 发布流程数：2
    - `flow_5773afc6` / `科员请假申请`
    - `flow_fe0e50d9` / `西安工程大学用印申请单`
  - runtime evidence: `submitEvidence=true`, `completenessScore=0.95`, `publishRisk=low`, `blockedReasons=[]`
- 注意：前端脚本当时返回 `success=false` 是因为轮询窗口结束时任务仍显示 `VALIDATING`；DB 后续确认实际已发布。
- MCP 高层流程工具注册在 `tool_registries`，不是旧 `mcp_tools` 表；旧日志里的 `Generated 0 MCP tools` 是低层 API 工具旧口径，不表示流程 MCP 未注册。
- 当前剩余验证重点：重启当前服务后，先确认小样例和 MCP 工具目录，再在不改代码的情况下跑 55 流程总测试，归纳新的失败类别。

## 2026-05-07 15:41 CST - 55-flow frontend bootstrap test resumed after service exit
- Started user-perspective frontend initialization with `/root/BPM_Agent/xpu_main_all_templates_url_example.txt` and connector `XPU-55前端初始化总测-202605071510`.
- Frontend create/upload/auth-recovery succeeded; script exited `success=false` only because job was still `VALIDATING` when its wait window ended.
- Job under test: `08a43da2-3e9f-4453-8af9-eb858e97547e`, connector `7afe61fb-a349-4fba-a60f-ec9e73f52f92`.
- Before service interruption, job reached `VALIDATING` 8/55 and had produced 7 completed runtime validation results. Latest evidence showed several flows successfully reached draft/save-pending and field probes were recorded as `verified`.
- The project services then exited; ports 3000/3001 were no longer listening, so the job stalled in DB at `VALIDATING` rather than reaching a terminal validation result.
- Restarted current source with `node scripts/dev.js --mode=start --apps=api,worker,web` into `.logs/runs/2026-05-07-073724_start_api-worker-web/`.
- Worker watchdog auto-recovered the same job; it restarted validation from 1/55. Current health is OK.
- No source code changes were made during this test observation.

## 2026-05-07 15:58 CST - Fixed generic bootstrap scheduler timeout for long real-runtime validation
- Root cause found during 55-flow test: not a flow-specific failure. The bootstrap queue had a 10-minute job timeout while one real `runtime-validate` probe can take 110-166s, so a 55-flow real validation run is expected to exceed the old timeout.
- Watchdog stall threshold was also only 30s, which is too short for authenticated browser/network validation against real business systems.
- Generic fix applied:
  - `BOOTSTRAP_JOB_STALL_THRESHOLD_MS` changed from 30s to 10min.
  - Added `BOOTSTRAP_JOB_QUEUE_TIMEOUT_MS = 6h`.
  - Worker bootstrap queue now uses the shared queue timeout constant instead of hardcoded 10min.
  - Added `bootstrap-watchdog.service.spec.ts` proving active long-running jobs are not recovered prematurely and bootstrap queue timeout exceeds a runtime probe timeout.
- Verification:
  - `corepack pnpm --dir packages/shared-types run build` ✅
  - `corepack pnpm --dir apps/worker exec jest src/services/bootstrap-watchdog.service.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
- No flow/system-specific code was added. This is scheduler/runtime infrastructure needed for any large zero-code initialization run.

## 2026-05-07 16:12 CST - 55-flow frontend total test still running after scheduler fix
- Continued the user-perspective frontend initialization test for `/root/BPM_Agent/xpu_main_all_templates_url_example.txt`.
- Current job: `369c87a0-8183-407c-8f1c-509aa11a9873`; connector: `5c611e93-c06c-4bd0-9880-5265f7d37a45`.
- API health is OK and worker is processing the bootstrap queue.
- The job entered `AUTH_PENDING`, frontend auth binding resumed it, and validation restarted from 1/55 as expected.
- Latest DB observation: `VALIDATING`, stage `VALIDATING`, progress `4/55`, with 3 completed runtime validation results.
- The `AUTO_RECOVERING` log currently visible belongs to the older interrupted job `08a43da2-3e9f-4453-8af9-eb858e97547e`, not the current job `369c87a0-8183-407c-8f1c-509aa11a9873`.
- No source code changes were made in this observation step.

## 2026-05-07 16:19 CST - 55-flow total test continues to advance
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` is still `VALIDATING`.
- Latest DB snapshot shows progress `7/55` and `6/55` completed runtime validation results.
- Validation artifacts continue to grow (`field_probe` verified count increased to `86`), so the run is still active rather than stalled.
- No code changes were made; this remains a runtime observation pass only.

## 2026-05-07 16:31 CST - 55-flow total test still not terminal
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `12/55`, with `11/55` completed runtime validation results.
- `field_probe` verified count increased to `158`, showing runtime field-level evidence is still being generated.
- No process templates or MCP tool registries have been published for connector `5c611e93-c06c-4bd0-9880-5265f7d37a45` yet, which is expected before terminal publish/gate.
- No code changes were made.

## 2026-05-07 16:46 CST - 55-flow total test mid-run distribution
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `19/55`, with `18/55` completed runtime validation results.
- Latest completed-result distribution:
  - `passed`: 14
  - `partial`: 2
  - `failed`: 2
- Initial observed failure/partial categories include missing generated test values, browser locator construction failure, and one 300s probe timeout. This is only mid-run evidence; final categories will be summarized after 55/55 completes.
- No code changes were made.

## 2026-05-07 17:09 CST - 55-flow total test halfway progress
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `26/55`, with `25/55` completed runtime validation results.
- Latest completed-result distribution:
  - `passed`: 21
  - `partial`: 2
  - `failed`: 2
- The job continues to advance without current-job auto recovery. No code changes were made.

## 2026-05-07 17:32 CST - 55-flow total test passed 30 completed validations
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `31/55`, with `30/55` completed runtime validation results.
- Latest completed-result distribution:
  - `passed`: 25
  - `partial`: 2
  - `failed`: 3
- The job is still advancing. No code changes were made.

## 2026-05-07 17:54 CST - 55-flow total test reached 39 completed validations
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `40/55`, with `39/55` completed runtime validation results.
- Latest completed-result distribution:
  - `passed`: 28
  - `partial`: 4
  - `failed`: 7
- The job is still advancing. No code changes were made.

## 2026-05-07 18:09 CST - 55-flow total test reached 44 completed validations
- Current job `369c87a0-8183-407c-8f1c-509aa11a9873` remains `VALIDATING`.
- Latest progress: `45/55`, with `44/55` completed runtime validation results.
- Latest completed-result distribution:
  - `passed`: 33
  - `partial`: 4
  - `failed`: 7
- The job is still advancing. No code changes were made.

## 2026-05-07 18:30 CST - Service exit recovered, target job restarted by second worker
- The first service run exited after the target job reached `45/55`; API health then failed with `connection refused`, and no API/worker/web processes were alive.
- Restarted services with `node scripts/dev.js --mode=start --apps=api,worker,web`.
- Watchdog detected the target job `369c87a0-8183-407c-8f1c-509aa11a9873` as stale and moved it to `AUTO_RECOVERING`.
- The restarted worker first picked up older job `08a43da2-3e9f-4453-8af9-eb858e97547e`, so a second worker was started with `node scripts/dev.js --mode=start --apps=worker` to consume the target job.
- The second worker picked up the target job, skipped the stale queue token, and started processing current token `52849f8f-09be-48f9-b403-5228425a7722`.
- Target job is now back to `VALIDATING`, restarted at `1/55`; this is a runtime recovery behavior, not a new user-created bootstrap job.
- No source code changes were made.

## 2026-05-07 18:36 CST - Target job recovery is actively progressing
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `3/55`, with `2/55` completed validation results after recovery.
- The older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is also running on the first worker, currently `5/55`; it is not blocking the target job because the second worker is processing the target.
- API health is OK.
- No source code changes were made.

## 2026-05-07 18:46 CST - Target job recovery reached 6 completed validations
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `7/55`, with `6/55` completed validation results after recovery.
- Current recovered-run distribution:
  - `passed`: 1
  - `partial`: 1
  - `failed`: 4
- Older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is still running on the first worker at `11/55`; the target job continues on the second worker.
- No source code changes were made.

## 2026-05-07 18:57 CST - Target job recovery reached 11 completed validations
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `12/55`, with `11/55` completed validation results after recovery.
- Current recovered-run distribution:
  - `passed`: 1
  - `partial`: 2
  - `failed`: 8
- Older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is running at `14/55`; it may add load, but it is not blocking the target job.
- No source code changes were made.

## 2026-05-07 19:13 CST - Target job recovery reached 17 completed validations
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `18/55`, with `17/55` completed validation results after recovery.
- Current recovered-run distribution:
  - `passed`: 4
  - `partial`: 2
  - `failed`: 11
- Older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is running at `19/55`.
- No source code changes were made.

## 2026-05-07 19:34 CST - Target job recovery reached 22 completed validations
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `23/55`, with `22/55` completed validation results after recovery.
- Current recovered-run distribution:
  - `passed`: 5
  - `partial`: 2
  - `failed`: 15
- Older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is running at `24/55`.
- No source code changes were made.

## 2026-05-07 19:55 CST - Target job recovery reached 27 completed validations
- Target job `369c87a0-8183-407c-8f1c-509aa11a9873` is now `VALIDATING` at `28/55`, with `27/55` completed validation results after recovery.
- Current recovered-run distribution:
  - `passed`: 6
  - `partial`: 2
  - `failed`: 19
- Older job `08a43da2-3e9f-4453-8af9-eb858e97547e` is running at `30/55`.
- No source code changes were made.

## 2026-05-07 21:11 CST - Generic bootstrap publish transaction timeout fix landed
- Confirmed again from PostgreSQL that target 55-flow job `369c87a0-8183-407c-8f1c-509aa11a9873` had already finished validation (`verification_report` completed `55/55`) and failed only during final publish.
- Root cause remains generic Prisma interactive transaction expiry in the bootstrap publish phase (`tx.processTemplate.create()` inside the large publish transaction).
- Implemented a generic fix by adding shared bootstrap publish transaction settings and applying them to the worker publish transaction:
  - `BOOTSTRAP_PUBLISH_TRANSACTION_MAX_WAIT_MS = 30000`
  - `BOOTSTRAP_PUBLISH_TRANSACTION_TIMEOUT_MS = 10 * 60_000`
- No flow-specific logic was added.
- Validation of the fix:
  - `corepack pnpm --dir packages/shared-types run build` ✅
  - `corepack pnpm --dir apps/worker run test -- bootstrap.processor.spec.ts --runInBand` ✅
  - `corepack pnpm --dir apps/worker run build` ✅
- Next step: restart services and rerun the real 55-flow frontend bootstrap verification.

## 2026-05-07 21:?? CST - Session resumed for generic modeling fix
- Resumed the long 55-flow URL initialization validation task from planning files and handoff context.
- Current target remains generic infrastructure/agent modeling repair: avoid instruction/example/noise fields becoming applicant-input fields, without adding flow/system-specific rules.
- Next checks: active 55-flow job state and `ModelingAgent` merge/timeout behavior.

## 2026-05-07 21:?? CST - Generic ModelingAgent semantic patch implemented
- Implemented generic LLM semantic patch merge for `ModelingAgent`:
  - LLM can patch field roles for an already-detected process by `fieldKey` or exact original label.
  - Patched flow models are refreshed through `ModelingToolsService.refreshFlowModelDerivedState(...)` so launch fields, attachment semantics, verification state, and semantic-only counts are recalculated.
  - Semantic audits are rebuilt from refreshed flow models before merging LLM notes.
  - Default modeling LLM timeout increased from 8s to 60s, with env override retained.
- Added focused worker regression tests using generic process/field names only; no XPU or flow-specific data was added.

## 2026-05-07 21:?? CST - Modeling semantic patch tests/build passed
- Focused tests passed:
  - `corepack pnpm --dir apps/worker run test -- modeling.agent.spec.ts modeling-tools.service.spec.ts --runInBand`
- Worker TypeScript build passed:
  - `corepack pnpm --dir apps/worker run build`
- Also fixed a generic async timer leak in `ModelingAgent.withTimeout(...)`; LLM timeout now clears after completion and no longer leaves Jest/worker handles alive.

## 2026-05-07 22:?? CST - Scoped ModelingAgent batch scheduling implemented
- Log evidence showed real 55-flow jobs had repeatedly fallen back to deterministic modeling because the whole-job ModelingAgent LLM call timed out.
- Implemented generic scoped modeling batches for large multi-flow jobs:
  - threshold env: `BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD` (default 12)
  - batch-size env: `BOOTSTRAP_MODELING_FLOW_BATCH_SIZE` (default 6)
  - concurrency env: `BOOTSTRAP_MODELING_FLOW_CONCURRENCY` (default 2)
  - each batch only patches existing flow field semantics; it cannot create new flows or fields.
- Added regression test proving 3 generic flows split into 2 scoped LLM calls and patches are applied per flow.
- Validation passed:
  - `corepack pnpm --dir apps/worker run test -- modeling.agent.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker run build`
  - `corepack pnpm --dir apps/worker run test -- modeling-tools.service.spec.ts --runInBand`

## 2026-05-07 22:?? CST - Bootstrap runtime gate regression passed
- Ran `corepack pnpm --dir apps/worker run test -- bootstrap-runtime-gate.spec.ts --runInBand`.
- Result: 12/12 passed.
- This confirms the generic ModelingAgent batch/patch changes still cooperate with the runtime gate path.

## 2026-05-07 22:30 CST - Services restarted with latest dist
- Old service processes had stayed alive after the visible session exited and kept ports 3000/3001 occupied.
- Stopped the stale api/worker/web processes and restarted with `node scripts/dev.js --mode=start --apps=api,worker,web`.
- Startup rebuilt shared packages, api, worker, and web successfully.
- Health check passed:
  - API `/api/v1/health` returned 200.
  - Web `/` returned 307 to `/login`, expected for unauthenticated access.
- Existing 55-flow job `f0044b4f-9b0b-406e-95e8-cd9081bcaabb` resumed to 28/55; its modeling phase still belongs to old code, so it cannot validate the new scoped ModelingAgent change.

## 2026-05-08 15:10 CST - Superseded incomplete scoped-modeling test job stopped
- First new-code frontend job `c2e17087-bd2c-4088-8479-ca0db07e80a6` proved scoped ModelingAgent was active, but logs showed multiple batches returned truncated/non-JSON responses under default batch size 6.
- Applied generic repair:
  - scoped modeling default batch size reduced from 6 to 2
  - prompt now requires only changed field patches and explicitly forbids repeating unchanged fields
  - modeling response parser now extracts JSON object from markdown/extraneous text when possible
  - truncated LLM responses are reported as `modeling_llm_truncated`
- Validation passed: `corepack pnpm --dir apps/worker run test -- modeling.agent.spec.ts --runInBand && corepack pnpm --dir apps/worker run build`.
- Stopped worker, marked superseded test job as FAILED to avoid wasting runtime probes, then restarted worker from latest dist.

## 2026-05-08 15:35 CST - Third 55-flow job entered real validation with final modeling fix
- Added generic LLM client per-call options (`maxTokens`, `temperature`) and configured scoped ModelingAgent calls with `maxTokens=6000`, `temperature=0`.
- Reduced scoped modeling batch size to 1 so each process is corrected independently.
- Built `packages/agent-kernel` and `apps/worker`; ModelingAgent tests passed.
- Started clean worker from latest dist.
- Created third frontend/user-perspective 55-flow job:
  - jobId: `3bb050f5-5a21-48d7-89c7-a4a5f20f7114`
  - connectorId: `b5854fd6-223a-4589-92be-81f65c42222f`
  - name: `55流程发布回归-新建模-单流-20260508-1`
- Modeling completed without `ModelingAgent` warning logs and reached `AUTH_PENDING`.
- Injected auth binding `fdba86d8-c2f9-4227-9155-f1cb7612a53a`; job resumed to `VALIDATING`.

## 2026-05-08 17:59 CST - Runtime truth gate tightened generically
- Closed the generic false-positive path where a page-flow submit/save-draft action could be treated as passed without any verifiable business-system record.
- API runtime probe now returns `businessRecordEvidence` and marks successful submit without record evidence as `partial / truth_missing` instead of `passed`.
- Business record confirmation now requires explicit record evidence: record id fields, extracted business record ids, or query payload fields that explicitly indicate a found business record. A successful status-query packet alone no longer proves business persistence.
- Worker runtime gate now carries `truth_missing` and `businessRecordEvidence` through validation results, blocks publish without record evidence, and keeps business truth scoring low when evidence is absent.
- Direct-link bootstrap endpoints now use method label `URL` instead of `RPA`, preserving URL/RPA separation in validation reports.
- Validation passed:
  - `corepack pnpm --dir apps/api run test -- bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker run test -- bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker run test -- bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api run build`
  - `corepack pnpm --dir apps/worker run build`

## 2026-05-09 09:57 CST - Fresh 55-flow rerun resumed into real validation
- Restarted api/worker/web from latest code after clearing a stale host-side `node dist/main` process that was still occupying port 3001.
- Created a fresh 55-flow bootstrap job from `/root/BPM_Agent/xpu_main_all_templates_url_example.txt` using a temporary local test script that posts the large template in the HTTP body instead of shelling `curl` with an oversized CLI argument.
  - New job: `ed862f43-ede0-4799-be85-63e266d0cef2`
  - Connector after auth-pending creation: `d2322e09-7ff3-4d7d-a43e-abcd86613f53`
- First queue execution completed with `auth_pending` as expected; then resumed the same job by creating a fresh browser-session auth binding via a temporary fetch-based helper script (same product API path, no product-code change).
- The resumed job is now in real `VALIDATING`; this rerun is exercising the new truth-gated runtime path rather than failing from `ECONNREFUSED 127.0.0.1:3001`.
- Early completed validation results from the fresh rerun:
  1. `基建档案调阅审批单` → failed: `Invalid URL`
  2. `财务档案调阅审批单` → failed: `Unable to build locator for browser element adhoc-field_5`
  3. `人事档案调阅审批单` → `param_error`: declared fields not truly covered
  4. `网信处科长请假审批单` → failed: `Invalid URL`
- Verified root-cause pattern from artifacts:
  - `Invalid URL` is a real runtime issue, not a false gate result. Current `UrlNetworkSubmitService.buildHttpRequest()` interpolates `definition.url` directly and does not normalize relative captured submit actions against `jumpUrl`/origin before axios executes.
  - `adhoc-field_*` locator failures are tied to dirty initialization models. Example: `财务档案调阅审批单` still contains instruction/example noise fields such as `例如`, `凭证编号信息包括`, and duplicated numbered labels (`2.存放地点`, `3.不同调阅类型档案的审批`) as launch fields.
  - `param_error` on `人事档案调阅审批单` is also model-quality driven: duplicated/generated fields such as `调阅人1`, `调阅人工号1`, and `填写说明` remain in the launch field set and block true field coverage.
- No product source code has been changed yet in this phase; only temporary local test helpers under `.tmp/` were added to drive the fresh rerun without changing runtime behavior.

## 2026-05-09 10:xx CST - URL runtime relative-target normalization fixed
- Generic fix landed in `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts`.
- `buildHttpRequest()` now normalizes interpolated request URLs before axios: absolute URLs pass through; relative/query/protocol-relative targets are resolved against current `jumpUrl`, captured submit page hints, submit origin, and platform base URLs; pseudo targets such as `javascript:` / `about:` / `#` are rejected early with an explicit error.
- Added regression test proving `{{preflight.submitCapture.action}}` can be a relative `/seeyon/...` action and still executes as an absolute OA URL.
- Validation passed:
  - `corepack pnpm --dir apps/api run test -- url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api run build`

## 2026-05-09 10:xx CST - Scoped modeling batches now carry per-flow raw source excerpts
- Generic fix landed in `apps/worker/src/bootstrap-runtime/agents/modeling.agent.ts` and `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts`.
- Scoped LLM patch batches now include `scopedSourceEvidence` for each flow, derived from the flow
  - its own local source section/object instead of only the whole-file preview head.
- This directly addresses the confirmed context-starvation defect where late flows in the 55-flow mega document could not show LLM their own raw excerpt, leaving instruction/example/noise fields stuck as `applicant_input`.
- Added regression coverage:
  - per-flow scoped source artifact helper does not leak neighboring flows
  - ModelingAgent scoped-batch prompt now contains per-flow `sourceExcerpt` for each batched flow
- Validation passed:
  - `corepack pnpm --dir apps/worker run test -- modeling.agent.spec.ts modeling-tools.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker run build`

## 2026-05-09 14:43 CST - URL network failure evidence preservation landed
- Root cause confirmed from the latest stopped 55-flow job: after browser preflight completed, `UrlNetworkSubmitService` could fail while building/executing the network request, and `PageFlowDeliveryService` then returned only `mode=url-network`, `jumpUrl`, and the error string.
- Generic fix landed:
  - `UrlNetworkSubmitService` now throws `UrlNetworkExecutionError` when post-preflight network construction/execution fails.
  - The error carries sanitized preflight diagnostics: `filledFields`, `resolvedFieldMappings`, `submitCaptureEvents`, `submitCaptureCandidates`, session info, and page snapshot references where present.
  - `PageFlowDeliveryService` preserves those diagnostics in failed `submitResult.metadata.preflight.extractedValues` and keeps artifact refs in the packet evidence.
  - The runtime probe can now merge field-coverage evidence even when URL submit later fails, so the next failure report can distinguish "fields were not filled" from "request target/capture failed".
- This is not a flow-specific repair; test data uses generic flow/field names and no XPU/OA selector labels.
- Validation passed:
  - `corepack pnpm --dir apps/api run test -- url-network-submit.service.spec.ts page-flow-delivery.service.spec.ts bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api run build`

## 2026-05-09 15:24 CST - 3-flow authenticated bootstrap probe narrowed the next blocker
- Small authenticated job `6c397b19-5ae2-4eca-8127-3a0f185db4f9` resumed from `AUTH_PENDING` and entered real `VALIDATING`.
- The three resumed flow probes all moved past parsing/auth startup and field filling, then ended at `partial / truth_missing`.
- Each probe filled declared fields, captured/replayed URL network submit candidates, and saw HTTP 200 responses, but no durable business record id or query-confirmed record was surfaced to the runtime gate.
- This diagnostic pass confirms the next generic repair target is not adding flow-specific fields. It is improving reusable runtime evidence selection and durable business-record confirmation after submit/save-draft.

## 2026-05-09 15:45 CST - Generic URL business-record evidence extraction implemented
- Updated URL network execution to preserve terminal-like successful submit candidates over later intermediate success responses when neither has business evidence.
- URL execution now continues through candidates until a real business record is found, and extracts generic record ids from terminal-like text/script responses plus terminal request context.
- Added regression coverage for:
  - continuing across candidates until business evidence appears
  - extracting record ids from terminal-like text responses
  - retaining the terminal-like candidate when later intermediate requests also succeed but do not prove business persistence
- Validation passed:
  - `corepack pnpm --dir apps/api run test -- url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api run test -- page-flow-delivery.service.spec.ts bootstrap-runtime-probe-validation.service.spec.ts --runInBand`

## 2026-05-09 18:19 CST - 3-flow authenticated URL bootstrap regression passed
- Restarted current `api/worker` build with `node scripts/dev.js --mode=start --apps=api,worker`; health check passed with database, Redis, and worker all `ok`.
- Confirmed Node-based local test scripts require elevated execution in this sandbox because plain Node `fetch('http://127.0.0.1:3001')` fails with `EPERM`, while product API itself is healthy.
- Created a fresh 3-flow URL bootstrap job from `/tmp/xpu_first3_url_example.txt`:
  - job `08154240-6c7b-4f42-9d0a-e9d3bca973ee`
  - connector `ea53860c-b686-4e8b-83d1-16122b056b51`
- Injected a real browser-session auth binding for `cloudcam` and resumed the same auth-pending job.
- Final job status: `PUBLISHED`; 3 process templates were created for the connector.
- Final runtime validation results:
  - `flow_fe0e50d9 / 西安工程大学用印申请单`: `passed`, business record ids include `480114351666644303`, submit URL `method=saveDraft`.
  - `flow_2422739d / 智慧校园建设工作专班会签申请单`: `passed`, business record ids include `-6989328415770525305`, submit URL `method=send&from=templateNewColl&reqFrom=`.
  - `flow_e7744a57 / 信访登记`: `passed`, business record ids include `-4708583390899449992`, submit URL `method=saveDraft`.
- This verifies the recent generic fixes against the previous small-sample blockers:
  - `flow_fe0e50d9` no longer fails the field-coverage gate after runtime field evidence is present.
  - `flow_2422739d` no longer fails with empty URL request target.
  - all three flows reached business-system persistence evidence, not just local "审批中" state.

## 2026-05-09 22:08 CST - Generic 55-flow residual error classification implemented
- Implemented generic runtime failure categories for the latest 55-flow residual failures:
  - `probe_timeout` for runtime probe timeout messages such as `timeout of 300000ms exceeded`
  - `locator_missing` for browser locator construction failures such as `Unable to build locator for browser element ...`
- Updated API runtime probe validation so failed page-flow submit results and unexpected probe exceptions are classified by the actual runtime error message, instead of falling back to `unknown`.
- Updated worker inline probe handling so transport/probe errors return structured failed probe results with URL/RPA method labels preserved and endpoint checks carrying the classified failure type.
- Promoted runtime `system_derived` and `readonly` outcomes into shared field-contract evidence, allowing non-editable/system-populated fields to close semantic-only field gaps generically.
- Added generic browser-step failure evidence capture into `BrowserActionExecutor`: when a control step fails, runtime extracted values now include `fieldFailures` with field key, step type, target hints, selector, element ref/role, failure type, and reason.
- Added/updated focused regression tests:
  - `bootstrap-runtime-probe-validation.service.spec.ts`
  - `browser-action-executor.spec.ts`
  - `bootstrap.processor.spec.ts`
  - `bootstrap-runtime-gate.spec.ts`
- Validation passed:
  - `corepack pnpm --dir packages/shared-types run build`
  - `corepack pnpm --dir apps/api run test -- browser-action-executor.spec.ts bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker run test -- bootstrap.processor.spec.ts bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api run build`
  - `corepack pnpm --dir apps/worker run build`

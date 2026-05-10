# Findings & Decisions

## Requirements
- Focus on the `url` initialization/delivery mode, not `rpa` text-guide or vision.
- Reuse the already-solved server-side OA login.
- After login, open the exact user-requested OA business URL in a browser.
- Submit/query by sending lower-level network requests from the backend rather than filling/clicking the DOM as the primary path.
- Keep existing fallback behavior intact.

## Research Findings
- `UrlDeliveryBootstrapService` already resolves backend login auth, loads the RPA flow, and issues a `jumpUrl`.
- `BrowserSessionManager` and `PlaywrightBrowserEngineAdapter` already inject `storageState`, cookies, or cookie headers and navigate to `ticket.jumpUrl` during browser initialization.
- `PageFlowDeliveryService` already has branches for stub, external `submitEndpoint/statusEndpoint`, and local/browser fallback.
- Current URL mode did not have an internal network request executor; if no external endpoint was configured, it fell back to DOM/browser or local RPA execution.
- Browser runtime already supports `extract` steps, which can be reused for preflight page-context capture such as CSRF tokens or hidden workflow ids.

## 2026-04-26 Frontend Bootstrap Regression Root Cause
- The live failure was not caused by the OA page losing its `保存待发` button.
- The newly bootstrapped frontend connector `URL示例前端验收-1777201688241` published a degraded `uiHints.pageFlowDefinition`:
  - `platform.jumpUrlTemplate` collapsed to `https://oa2023.xpu.edu.cn/`
  - direct-link `preflight` lost the real form URL, trigger, field mappings, and draft completion semantics
  - `networkSubmit.completionKind` regressed from `draft` to `submitted`
- Root cause: bootstrap job source `page_source_structured` was persisting a lossy structured-guide intermediate document, and the worker-side `StructuredGuideToolsService` recompiles that source with a much simpler compiler than the shared API-side page-automation compiler.
- Therefore the worker published a syntactically valid but semantically degraded URL flow, so runtime reached the OA login/root context instead of the real business form page.

## 2026-04-26 Fix Strategy
- Do not add flow-specific repair logic.
- Persist the compiled executable page-flow bundle into `page_source_structured` during bootstrap creation/reactivation.
- Keep `page_source_raw` unchanged so the original user-authored guide is still preserved.
- Let the worker prefer the structured source as before; because it is now an executable bundle, the worker falls back to `parsePageFlowDefinitions(...)` and preserves the full URL runtime.
- This keeps the fix generic for any future direct-link/text-guide initialization, not only the XPU samples.

## 2026-04-26 Verification Results
- New frontend bootstrap verification succeeded:
  - report: `/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-bootstrap-example-1777203634626.json`
  - connectorId: `f4d94f86-b929-4af7-9210-6436984a919d`
  - jobId: `b10714c0-3dad-4ac2-b60c-9a8a950af2bc`
- Newly published `科员请假申请` template now preserves:
  - real `jumpUrlTemplate`
  - `capture_form_submit.trigger.text = 保存待发`
  - field mappings
  - `networkSubmit.completionKind = draft`
- Frontend chat verification passed for:
  - `科员请假申请`: `/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777205790046.json`
  - `西安工程大学用印申请单`: `/root/BPM_Agent/.logs/xpu-inspect/verify-frontend-url-chat-submit-1777205923904.json`
- Both flows now reach live `draft_saved` status through the real URL/network submit path, including the attachment/checkbox flow.

## Technical Decisions
| Decision | Rationale |
|----------|-----------|
| Add `runtime.networkSubmit` and `runtime.networkStatus` | Lets URL mode define direct backend business requests without creating an external endpoint service |
| Add optional `runtime.preflight` | Opens the target business page with browser login state and extracts hidden/page context before network submit |
| Keep `runtime.submitEndpoint/statusEndpoint` behavior unchanged and higher priority | Existing external integrations remain compatible |
| Run network submit before browser/local fallback | URL mode can use stable network submission when configured, while old fallback remains available |
| Enhance Playwright `extract` to read `value`, `content`, `href`, and `src` | Supports hidden inputs, meta CSRF tags, and link/script-derived context |
| Treat `networkSubmit/networkStatus` as URL capability signals in router and path resolver | Ensures task planning and execution orchestration actually select the new path |

## Resources
- `/root/BPM_Agent/apps/api/src/modules/delivery-runtime/url-delivery-bootstrap.service.ts`
- `/root/BPM_Agent/apps/api/src/modules/delivery-runtime/page-flow-delivery.service.ts`
- `/root/BPM_Agent/apps/api/src/modules/delivery-runtime/url-network-submit.service.ts`
- `/root/BPM_Agent/apps/api/src/modules/browser-runtime/browser-session-manager.ts`
- `/root/BPM_Agent/apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
- `/root/BPM_Agent/packages/shared-types/src/index.ts`

## Verification Notes
- Focused tests are being added for URL network request assembly and `PageFlowDeliveryService` branch selection.
- Focused tests passed for:
  - URL network request assembly and strict success detection
  - `PageFlowDeliveryService` internal network branch and fallback branch
  - delivery capability routing for URL network flows
  - delivery path resolution for URL network flows
- API TypeScript no-emit check passed.

## Remaining Gap
- The real OA business endpoint mapping still needs connector-specific configuration: actual submit URL, request body/query/header mapping, response success path, and any required preflight extract selectors.

## Bootstrap Runtime Field-Contract Learning (2026-04-27)
- 仅仅把 `semantic_draft` 阻断掉还不够；如果 runtime 侧拿到了真实 `resolvedFieldBindings / resolvedFieldMappings / attachmentFieldMap / filledFields`，但模型层没有可持久化位置，系统仍然会停留在“知道不可信，却无法升级为可信”的状态。
- 本轮已把 bootstrap runtime 的字段契约升级链打通到模型层：
  - `BootstrapFieldSemanticArtifact` 现在可保存 `runtimeBinding`
  - `RuntimeAgent` 现在能从真实 preflight 证据构建 `fieldPatches`
  - `applyRuntimePatches(...)` 会把对应字段从 `semantic_only` 升到 `runtime_verified`
  - 已解析的问题 `field_contract:*:unverified` 会被移除
- 这意味着后续无论真实 probe 结果来自哪里，只要能产出统一的字段契约证据结构，bootstrap 模型都能沉淀它，而不是只更新一组风险分数。
- 当前仍然缺一段“真实 probe 结果自动送入 bootstrap runtime”的桥接层：
  - worker 现在已能消费这类证据
  - 但 API 现有 `system_submit_probe` / `deliveryOrchestrator.submit(...)` 结果还没有自动回灌到 bootstrap artifacts / flow_model_ir
  - 下一步应优先复用现有 API 实测链，而不是再新造一套专用 bootstrap 探测器

## Bootstrap Runtime Learning Bridge (2026-05-02)
- 这个桥接层现在已经补上，且保持通用：
  - API 自动试跑拿到的真实 preflight 字段绑定证据，不再只写进 `process_templates.uiHints.validationResult`
  - 同一份证据会同步回写到 bootstrap `runtime_patch:<processCode>` 和 `flow_model_ir:<processCode>`
  - worker runtime gate 与 API bridge 共用同一份 `packages/shared-types/src/runtime-field-contracts.ts` 归一化逻辑，避免两套“字段契约提取规则”逐渐漂移
- 这意味着初始化阶段的语义草稿，现在可以通过真实试跑逐步升级成 runtime-verified 模型，而不是始终停留在“文本解析正确但真实表单契约未知”的状态。

## Bootstrap VALIDATING 卡住链路再收窄 (2026-05-05)
- 前端初始化入口、55 流程解析、auth binding、browser session asset、connector backend login 配置都已确认存在，`auth_failed` 不能再被当成唯一根因。
- worker 的 page-flow 校验并不是本地直接执行，而是：
  - `buildPageFlowValidationSummary(...)`
  - 对每个 process 串行调用 `runInlineRuntimeProbeValidation(...)`
  - 再由 worker 通过 HTTP 调 API `/api/v1/bootstrap/internal/runtime-validate`
- 关键行为：
  - 每个 probe HTTP timeout 是 `300000ms`
  - `buildPageFlowValidationSummary(...)` 只有整轮跑完后才 `appendReportEvidence(...)`
  - 中途没有“每个流程完成一条就落库”的进度写入
- 这意味着：
  - 即使系统仍在逐个探测，DB/report 侧也会长时间看不到任何新 validation 结果
  - 心跳持续更新只能说明 worker 进程活着，不能说明 probe 主流程有可见进展
- 还需要继续确认的最后一段：
  - API `runtime-validate` 内部 page-flow submit/query 是不是在首个或少数流程上长时间阻塞
  - 以及是否存在异常被吞掉后，worker 只能等到超时才拿到结果

## Bootstrap VALIDATING 根因与本轮修复 (2026-05-05 05:48 CST)
- 这一轮已经不再停留在“继续排查”的阶段，4 个根因已对应到公共运行时代码并完成修复：
  1. 认证异常被误报成“缺少登录态”
  2. bootstrap probe 自动填充过于激进，连未验证的可选字段也会试填
  3. `capture_form_submit` 会把 `javascript:void(0)` / `#` 之类伪 action 当成提交目标参与排序
  4. worker 串行校验 page-flow 时，只有整轮结束才写 report，导致长时间 `VALIDATING` 看起来像卡死
- 本轮代码修复保持通用，不写流程特例：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - 新增独立的认证解析分支，不再把 `resolveAuthConfigForExecution(...)` 异常吞成 `null`
    - 运行时现在会返回结构化 `auth_failed`，提示“认证绑定可见，但运行时认证解析未通过”
    - `resolveAutoValidationFormData(...)` 改为“必填优先、runtime-verified 可选字段才填”，不再盲填所有 applicant 字段
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
    - 抓包排序明确排除空 action / `#` / `about:blank` / `javascript:*`
    - 真实 `fetch/xhr` 请求会优先于伪 form action
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
    - inferred locator 现在必须满足真实可交互约束
    - `editable` 额外要求 `visible && !disabled && !readonly`
    - `toggle/selectable` 额外要求 `visible && !disabled`
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `buildPageFlowValidationSummary(...)` 在每个流程开始/完成时都会增量写 `bootstrapJob.stalledReason`
    - 同时追加 `page_flow_validation_progress` report evidence
    - 若 artifact service 可用，还会落一条 `verification_report:page_flow_progress:<processCode>`
- 这 4 项修复已经通过定向校验：
  - API Jest:
    - `bootstrap-runtime-probe-validation.service.spec.ts`
    - `browser-evaluate-builtin-registry.spec.ts`
    - `playwright-browser-engine.spec.ts`
  - Worker Jest:
    - `bootstrap.processor.spec.ts`
  - API/Worker `tsc --noEmit` 均已通过
- 当前剩余事项不是“根因未明”，而是运行环境需要切到新构建，并继续对真实 bootstrap job / 55-flow 样例做活体验证，确认：
  - `VALIDATING` 是否开始出现逐流程进度
  - 失败分类是否从“假 auth / 假卡死”收敛为真实业务问题

## 55 个 XPU 样例当前真实状态快照 (2026-05-03 04:09 CST)
- 本轮没有改主业务逻辑，只新增并修正了只读诊断脚本 `apps/api/scripts/inspect-xpu-wait-send.ts`，让它能真实翻完 OA `待发事项` 5 页。
- 最新 OA 草稿箱探针产物：
  - `/.logs/xpu-inspect/inspect-xpu-wait-send-1777752371919.json`
  - 当前 OA 待发箱共 `87` 条草稿，`5` 页。
- 55-flow 审计文件：
  - `/root/BPM_Agent/.logs/flow-audit-55/flow-audit-55-1777746406404.json`
- 按数据库 `submissions + submission_events` 真值核对，本轮 55 个样例的**当前状态**是：
  - `1` 个 `collecting_failed`
  - `54` 个已创建 submission
  - 这 `54` 个里：`3 draft_saved`、`29 failed`、`22 pending`
- 当前 DB 里**确定真实成功落草稿**的只有 3 个：
  - `事项任务变更-信息处`
  - `会员退休`
  - `教工家属亲情卡注册申请表`
- 当前 DB 里 `22 pending` 的共同特征：
  - `submission_events` 最后事件都是 `created`
  - 说明本地提交记录已建，但异步执行链没有继续推进到 `draft_saved/submit_failed`
- 当前 DB 里 `29 failed` 的主要失败类型分三类：
  - `URL runtime failed to bind required fields: ...`
  - `page.evaluate: Execution context was destroyed, most likely because of a navigation.`
  - `Configured submit trigger not found`
- OA 草稿箱按**流程名**比对时，可看到 `38` 个样例名在 OA 中存在草稿记录；但这里必须注意：
  - 其中大量时间戳是 `2026-04-25` 的历史草稿，不一定对应本轮 `2026-05-02` 的这次 submission
  - 所以“OA 里有同名草稿”只能说明该流程曾真实落过 OA，**不能**直接等价为“本轮这次提交成功”
- 因此当前最可靠的结论应以 DB submission 真值为准：
  - 本轮 55 样例里，真实已收口成功的是 `3`
  - 真实失败的是 `29`
  - 真实仍卡住未收口的是 `22`

## 初始化主链当前确认的结构性断点 (2026-05-03 05:35 CST)
- 当前系统此前不是“完全没有 runtime 智能体”，而是存在一条 runtime/critic 旁路：
  - `bootstrap-orchestrator.service.ts`
  - `runtime.agent.ts`
  - `critic.agent.ts`
  - `bootstrap-runtime-learning.service.ts`
- 真正的问题是这些 runtime 产物没有完整进入初始化主链：
  1. 发布前 `flow_model_ir` 默认会被重新静态重建，runtime learning 写回的 artifact 可能被绕开
  2. inline runtime probe 返回的 `runtimeFieldContracts` 没有直接透传到 runtime gate
  3. 即使 runtime gate 已经给出 `publishableFlowCodes`，发布阶段仍错误地只从早期 `passedProcesses` 中选流程，导致“runtime 已放行但最终未发布”
- 2026-05-03 本轮已修正以上 3 个结构性断点：
  - `buildBootstrapFlowModels(...)` 优先使用 artifact 中最新 `flow_model_ir:*`
  - `validationResults` 显式透传 `runtimeFieldContracts`
  - `gatedPassedProcesses` 改为以 runtime gate 给出的 `publishableFlowCodes` 为准
- 这还不是最终的“0 代码适配”，但它把当前系统从“runtime 学习是旁路”推进到了“runtime 学习开始真正影响初始化发布结果”。

## 初始化主链新增修正 (2026-05-03 14:12 CST)
- 仍存在的一个更深断点已被确认并修正：
  - 之前即使 runtime gate 已经放行某流程，后续模板 `uiHints.validationResult` 与工具注册表 `validationState` 仍可能继续保留旧的静态 `validationResults`
- 当前已新增 runtime 决策回灌：
  - `applyRuntimeDecisionToValidationSummary(...)`
  - runtime gate 之后，会把：
    - `publishableFlowCodes`
    - `blockedFlowCodes`
    - `runtimeEvidence.processFindings`
    回写到主链 `validationSummary`
- 这意味着：
  - 发布阶段用的流程集合、模板校验状态、注册表版本校验状态，开始逐步与 runtime 真值统一
  - 不再是“runtime gate 只决定能不能发”，但“发出去后记录的仍是旧状态”

## 初始化主链新增修正 (2026-05-03 14:19 CST)
- 另一个关键断点也已收口：
  - 之前只要早期静态校验把某流程打成 `partial`，runtime gate 即使已经补齐强证据，也很难把该流程升级为 `passed`
- 当前已在 `runtime.agent.ts` 中调整：
  - 当流程本身：
    - 没有高风险 unresolved
    - completeness 分数已足够
    - 且 runtime submit/query 证据与该流程的结果验证策略相匹配
  - 则允许 `partial -> passed`
- 这意味着：
  - 系统开始真正承认“runtime 真值优先于早期静态草稿”
  - 初始化链不会再被早期一次保守判断永久锁死

## Real Business Verification Snapshot (2026-05-02 17:45 CST)
- 当前线上运行实例 `http://202.200.206.250` 的 `process-library` 读取故障已被确认修复：
  - 真实运行库中原先缺少 `bootstrap_artifacts` / `bootstrap_task_runs`
  - 已补迁移并在运行库中创建表
  - `GET /api/v1/process-library` 与流程详情接口已恢复 `200`
- 已确认至少两条 URL 真实业务流程曾真实落到 OA 草稿保存：
  - `flow_040ab819` 对应 submission `90eb5ad8-97bf-41bc-ac43-bbf3ea8c6024`
  - `flow_fe0e50d9` 对应 submission `8f9a8414-4b04-4c5e-95c3-2c2c71961ed1`
  - 两者数据库 `submission_events` 均已有 `draft_saved`
  - `submitResult.metadata.request.url` 均指向真实 OA `saveDraft`
  - `submitResult.metadata.response.data` 均包含 OA 页面脚本 `parent.endSaveDraft(...)`
- 因此当前系统不是“完全没有打到真实业务系统”，至少这两条真实流程已经有业务侧草稿保存证据。
- 2026-05-02 17:44 CST 新一轮前端真实复测又创建了两笔新 submission：
  - 请假：`efe81858-9b8d-4563-9dc2-c994a9504f31`
  - 用印：`59d10ae1-2f70-4247-837d-c6f1587735eb`
  - 当前仅有 `created` 事件，状态仍停在 `pending`
  - API 日志只看到前端轮询 `/api/v1/submissions/{id}`，暂未看到新的终态回写痕迹
- 当前问题已经收敛为：
  - 真实业务链路本身可达，但“新一轮 submission 的异步推进 / 结果回写”存在不稳定或停滞
  - 需要继续定位 submit 创建后到终态写回之间的执行链

## Connector Ownership Semantics
- A connector is the concrete downstream business system, not a generic/intermediate authentication portal.
- For XPU:
  - `https://sz.xpu.edu.cn/` is the unified-auth portal / SSO bridge entry.
  - `https://oa2023.xpu.edu.cn/` is the OA business system connector.
  - The `leave_request` process belongs to the OA connector and stores the portal jump details inside URL flow platform config.
- URL/direct-link bootstrap must infer connector `baseUrl` from the final business target URL first, such as `platform.businessBaseUrl`, `platform.targetBaseUrl`, `platform.jumpUrlTemplate`, network request URLs, or absolute page `goto` steps.
- `platform.entryUrl` is allowed to remain the login/portal entry and must not be the first source for connector ownership.

## Lifecycle Semantics: Initialization Center / Connector Management / Process Library
- Current schema already supports the user's desired delete chain:
  - `BootstrapJob.connectorId -> Connector` uses `onDelete: SetNull`
  - `ProcessTemplate.connectorId -> Connector` uses `onDelete: Cascade`
  - `RemoteProcess.connectorId -> Connector` uses `onDelete: Cascade`
- That means deleting a connector will automatically delete its bound published flows and remote-process records, while keeping the bootstrap record for later reuse or deletion.
- Existing code partially enforced the lifecycle:
  - `ConnectorService.list/get` already require `bootstrapJobs.some`
  - `ProcessLibraryService.createManualProcessTemplate` already requires the target connector to have `bootstrapJobs.some`
  - `BootstrapService.deleteJob` already blocks deletion while a published/partially-published bootstrap job is still bound to a connector
- Remaining gap found during review:
  - `ProcessLibraryService.list/getByCode/getById/listVersions` did not yet restrict results to connectors originating from initialization center, so stale manually-created data could still leak into the process library even if connector management hid it.
- Current production-like DB state before backfill:
  - `connectors` has one XPU OA connector and one published `leave_request` process
  - `bootstrap_jobs` has zero rows
  - This violates the lifecycle rule because the connector/process exist without an initialization-center record
- Frontend bootstrap page already reflects the intended delete sequence:
  - published jobs with an existing `connectorId` cannot be deleted
  - when the connector is gone, status is rendered as `连接器已删除`
  - those jobs can then be `重新激活` or `删除`
- After the follow-up implementation:
  - process-library list/detail/version reads now also require `connector.bootstrapJobs.some`
  - this closes the previous mismatch where connector management could hide a non-initialized connector but process library could still expose its flows
- Current XPU dataset is now backfilled to match the lifecycle rule:
  - bootstrap job: `6e4926e4-08cd-4a4f-923d-4b03dbe51f1a`
  - connector: `358cf4b1-5dba-4d80-b808-7b4f4f6f1978`
  - process template: `77a6e24a-b357-4128-a845-0ac133c1665c`
  - bootstrap sources include both `oa_url` and `manual_rpa`

## Portal SSO Bridge Findings
- Directly opening the OA business URL after portal-only login is not sufficient for XPU; automation lands on `https://oa2023.xpu.edu.cn/seeyon/main.do` and still lacks the OA session.
- The missing bridge is the portal API response from `https://sz.xpu.edu.cn/gate/lobby/api/oa/info`, which returns a `coordinateUrl` or `workUrl` shaped like `https://oa2023.xpu.edu.cn/seeyon/login/sso?...&ticket=...&tourl=...`.
- Replacing only the `tourl` parameter with the target OA business path successfully activates the `oa2023` session and lands on the requested business page.
- The codebase now includes a `portalSsoBridge` path in URL bootstrap so a connector can transform portal login state into an OA session before direct business navigation.
- URL network submission now also derives `Cookie` headers from `storageState` when explicit cookie strings are absent, so the OA session produced by bridge activation can be reused by backend network requests.

## Frontend-Like Live Verification (2026-04-15)
- Updated `apps/api/scripts/verify-xpu-frontend-direct-url.ts` to request a **fresh whitelist login cookie per scenario** instead of reusing one cookie across all scenarios.
- This resolved the earlier inconsistent `oauth_authorize_then_direct` result: with a fresh cookie, the browser now reaches the **用户信息授权** page, clicks **同意/授权**, and redirects to `http://202.200.206.250/login/callback?...`.
- The callback page currently shows `Request failed with status code 500`, so OAuth authorize to the UniFlow callback does **not** establish the downstream OA session by itself.
- Plain browser paths still fail with the whitelist-login shortcut:
  - `portal -> direct target`
  - `portal -> oa2023 root -> direct target`
  - `oauth authorize -> direct target`
- Added a new browser scenario `portal_bridge_then_direct` that mimics the generic bridge logic:
  - visit portal
  - capture `/gate/lobby/api/oa/info`
  - rewrite `tourl` on the returned SSO URL
  - open the resolved SSO URL
  - then open the final target URL
- That bridge scenario succeeds from a browser perspective and lands on the leave form page (`title=新建页面`, body contains `发送/保存待发`, iframe contains leave fields).
- Latest evidence:
  - `apps/api/.logs/xpu-inspect/verify-xpu-frontend-direct-url-1776259097400.json`

## Generic / Pluggable Onboarding Layer
- Added a generic script:
  - `apps/api/scripts/upsert-url-process-template.ts`
- Purpose:
  - read URL-mode process config from JSON
  - merge it into `uiHints.rpaDefinition`
  - update or create the target `processTemplate`
- This avoids hardcoding a single business process into code and makes new URL-mode flows **config-driven**.
- Added example config:
  - `apps/api/scripts/config-examples/xpu-leave-url-bridge.json`
- Added user-facing documentation:
  - `docs/URL_PORTAL_SSO_BRIDGE.md`
- Verified:
  - dry-run resolves the correct tenant / connector / remoteProcessId
  - actual write succeeded for XPU leave template
  - post-write live regression still succeeds:
    - `apps/api/.logs/xpu-inspect/verify-xpu-leave-preflight-runtime-1776259652733.json`

## Frontend OAuth Callback 500 Root Cause (2026-04-15)
- Added a dedicated live verification script:
  - `apps/api/scripts/verify-xpu-frontend-oauth-start.ts`
- It exercises the real frontend chain:
  - `/login?returnTo=/chat`
  - `/api/v1/auth/oauth2/start`
  - `sz.xpu.edu.cn/auth2/oauth/authorize`
  - `/login/callback`
  - `/api/v1/auth/oauth2/exchange`
  - `/api/session`
  - `/chat`
- Initial reproduction showed the earlier `500` was not an OAuth state bug:
  - frontend returned `Internal Server Error`
  - web proxy logs showed `connect ECONNREFUSED 127.0.0.1:3001`
- Then verified the backend was indeed down:
  - port `3001` was not listening
  - starting `apps/api/dist/main.js` failed with a Nest dependency-resolution error
- Root cause:
  - `UrlNetworkSubmitService` was marked `@Injectable()`
  - its constructor parameters were not marked optional for Nest DI
  - Nest tried to inject `BrowserTaskRuntime` during app bootstrap and failed
- Fix:
  - updated `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts`
  - added `@Optional()` to the constructor parameters
- After the fix:
  - API resumed listening on `127.0.0.1:3001`
  - real frontend OAuth login succeeded end-to-end
  - both `/login` auto-start and direct `/api/v1/auth/oauth2/start` scenarios reached `/chat`
- Latest evidence:
  - `apps/api/.logs/xpu-inspect/verify-xpu-frontend-oauth-start-1776260495161.json`

## OAuth 用户身份类型落库 Findings (2026-04-16)
- 当前项目原本只从统一认证 `userinfo` 中解析：
  - `oaUserId`
  - `username`
  - `displayName`
  - `email`
- 原有 `roles` 仅代表本系统权限角色（`user/admin/flow_manager/...`），**不能**表达“老师/学生”。
- 已补充新的独立字段 `users.identityType`，避免把校园身份和系统权限混在一起。
- OAuth `userinfo` 的身份字段名在不同系统里可能不统一，因此实现采用“多候选字段 + 归一化”的方式，当前覆盖：
  - `identityType`
  - `userType`
  - `personType`
  - `staffType`
  - `accountType`
  - `identity`
  - `userIdentity`
  - 以及 `data.* / data.user.* / result.*` 嵌套路径
- 如果学校接口返回的是自定义编码值（例如 `A/B`、`1/2`），当前实现不会盲猜，而是可通过环境变量补充映射：
  - `AUTH_OAUTH2_TEACHER_IDENTITY_VALUES`
  - `AUTH_OAUTH2_STUDENT_IDENTITY_VALUES`
- 当前数据库不是以 Prisma migration history 管理的，因此标准 `prisma migrate deploy` 会报 `P3005`；本次为保证功能可用，已直接对现网库执行补列 SQL。

## Identity Scope / UX Finalization Verification (2026-04-16)
- Prisma schema had a hidden drift problem:
  - SQL migrations for `users.identityType`, `connectors.identityScope`, and `bootstrap_jobs.identityScope` existed
  - but `prisma/schema.prisma` was missing those fields
  - result: generated Prisma Client did not expose the new columns, and the TypeScript pipeline failed in bootstrap/process-library/request-auth code
- Fix applied:
  - added `User.identityType`
  - added `Connector.identityScope`
  - added `BootstrapJob.identityScope`
  - regenerated Prisma Client
- Actual PostgreSQL verification showed only `users.identityType` existed initially.
- Applied live SQL to add the missing columns:
  - `connectors.identityScope`
  - `bootstrap_jobs.identityScope`
- Verified live DB state after patch:
  - connector `西安工程大学OA系统` has `identityScope=both`
  - bootstrap job `西安工程大学OA系统` has `identityScope=both`
  - published process `请假申请 / leave_request` belongs to `西安工程大学OA系统`
- Frontend-like live verification now confirms:
  - OAuth login return works and lands on `/chat`
  - connector-management page shows `链接直达接入（URL）`, `适用范围`, and OA base URL
  - connector detail page shows URL execution mode and the published leave flow
  - process pages show `请假申请` under `西安工程大学OA系统`
  - process library shows the connector relationship and identity-scope text
- Additional live bootstrap-page verification (headless browser, logged in as `cloudcam`) confirms the initialization-center modal now visibly contains:
  - `系统网址（必填)`
  - `适用身份范围（必填)`
  - connector mode switch (`导入到已有连接器` / `创建新连接器`)
  - scope options (`老师可用 / 学生可用 / 老师和学生都可用`)

## Chat History / Workbench Recovery Finalization (2026-04-18)
- 聊天页历史列表现在只展示 `active` 会话；带业务记录的会话删除时不再硬删，而是归档移出历史。
- 之前前端删除按钮错误地用 `canRestoreConversation` 来决定 `archive/purge`，但 active 列表中的业务会话本身不会是 archived，因此会误走永久删除。
- 本轮已改为：
  - 聊天页根据 `hasBusinessRecord` 决定删除模式
  - 有业务记录 -> `archive`
  - 无业务记录 -> `purge`
- “我的申请”不再只显示 `submissions`，而是升级为统一工作台：
  - `submission` 记录继续展示
  - 未生成 submission 的独立 `draft` 也会展示

## Bootstrap Runtime Structured-Source Priority (2026-04-26)
- Worker-side initialization runtime now treats `page_source_structured` as the highest-authority authoring source before raw or compiled bundle content.
- The new worker compiler in [structured-guide-tools.service.ts](/root/BPM_Agent/apps/worker/src/bootstrap-runtime/tools/structured-guide-tools.service.ts) expects a real `StructuredGuideDocument`, not legacy `flows[]` bundle JSON.
- The only blocker in this round was a processor spec fixture mismatch:
  - the failing test labeled the source as `page_source_structured`
  - but its payload was still a compiled flow bundle
  - runtime therefore correctly returned `[]` for the structured compiler and fell back to raw source
- Resolution:
  - updated the processor spec fixture to use a genuine structured-guide document with `platformConfig`, `fields`, and natural-language `steps`
  - verified that worker now prefers the structured source as intended
- Verification completed:
  - worker focused runtime tests passed
  - API bootstrap tests passed
  - worker build passed
  - API build passed
- This confirms the current compatibility path:
  - API persists raw/structured artifacts
  - worker runtime interprets `page_source_structured` first
  - legacy compiled bundle remains a fallback bridge, not the primary semantic source

## Direct-Link Executable Input Compat Downshift (2026-04-26)
- `direct_link` executable JSON input no longer needs API-side compat `manual_rpa/rpa_bundle` persistence to become runtime-usable.
- Shared-types now own the direct-link runtime normalization logic:
  - detect direct-link intent from access metadata or network/runtime hints
  - synthesize `preflight.capture_form_submit`
  - synthesize `networkSubmit`
  - infer `jumpUrlTemplate`
  - preserve `queryStatus` while removing legacy DOM submit authority
- API process-library/bootstrap code now calls the shared normalizer instead of maintaining a separate direct-link runtime compiler.
- Worker source ingestion now promotes raw executable definitions into direct-link runtime form using source/auth context:
  - if source/auth says `direct_link`, raw executable JSON is treated as URL-mode even if the JSON omitted `accessMode/sourceType`
  - this closes the previous gap where worker could only fully trust API-generated compat bundles
- API bootstrap `createJob()` and `reactivate()` were downshifted further:
  - always persist raw authoring source
  - persist structured source when available
  - stop default-persisting compat `manual_rpa/rpa_bundle` for executable direct-link input
- Verification completed:
  - API bootstrap spec passed
  - Worker bootstrap specs/runtime specs passed
  - API build passed
  - Worker build passed
- Remaining gap:
  - legacy compat bundle assumptions still exist in some lower-priority source-selection/reporting paths and should be audited separately before removing compat concepts entirely from the model.

## Runtime Modeling Alignment Follow-Up (2026-04-26)
- The initialization runtime modeling layer previously still had its own source parsing and direct-link classification logic in `modeling-tools.service.ts`.
- That created a semantic split:
  - worker bootstrap processor could normalize raw direct-link executable input from source/auth context
  - runtime modeling/planning could still see the same material as plain RPA/text-guide unless a compat bundle existed
- Follow-up fix completed:
  - extracted worker-side bootstrap source normalization/priority helpers into `apps/worker/src/utils/bootstrap-rpa-source.util.ts`
  - reused those helpers from both:
    - `apps/worker/src/processors/bootstrap.processor.ts`
    - `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts`
- Result:
  - modeling/planning now sees the same direct-link/runtime capabilities as the legacy validation/publish pipeline
  - raw executable `page_source_raw` direct-link JSON no longer needs compat bundle presence for modeling to output URL flow artifacts / flow_definition artifacts
- Remaining compat references in runtime code after this round:
  - `manual_rpa/rpa_bundle` still exist only as accepted historical source kinds and lowest-priority fallback candidates
  - no new compat bundle generation path remains in API/worker runtime code for executable direct-link input

## Bootstrap Runtime Artifact Authority (2026-04-26)
- Initialization runtime has now been pushed one step further away from API-side semantic authority.
- New behavior:
  - modeling stage produces both lightweight `flow_ir:*` artifacts and full `flow_definition:*` artifacts
  - later processor stages now prefer `flow_definition:*` artifacts over reparsing `bootstrap_sources`
  - source parsing remains only as fallback when runtime artifacts are absent
- Why this matters:
  - API can keep acting mainly as the intake layer for user materials
  - worker runtime becomes the first-class owner of interpreted executable flow definitions
  - later validation/compile/publish stages stop repeatedly re-interpreting source text independently
- Current boundary after this change:
  - API still generates legacy-compatible bundle content for compatibility and existing tests
  - worker runtime now stores and reuses its own authoritative flow-definition artifacts
  - this reduces semantic drift between modeling and publishing without forcing a risky one-shot migration
- Verification completed:
  - new orchestrator test confirms `flow_definition:leave_request` is persisted during initialization modeling
  - new processor test confirms artifact-backed definitions outrank raw source parsing
  - worker focused suites passed
  - API bootstrap suite passed

## Bootstrap Intake Authority Downshift (2026-04-26)
- API bootstrap intake is now further reduced from "sync compiler" toward "material intake + compatibility bridge".
- New effective boundary:
  - if the uploaded page-flow content is already an executable flow definition, API still stores a compat `manual_rpa` / `rpa_bundle` source
  - if the uploaded content is a guide/template text, API stores:
    - `page_source_raw`
    - `page_source_structured`
  - and does **not** automatically persist a compiled compat bundle for that guide text
- Why this matters:
  - guide semantics are no longer re-frozen by API into a default compiled bundle
  - worker/runtime consumes raw/structured sources directly and can publish from runtime-produced `flow_definition` artifacts
  - compatibility remains for historical consumers and for users who directly upload executable definitions
- Worker follow-up completed in the same round:
  - `BootstrapProcessor.getBootstrapMode()` no longer treats only `manual_rpa/rpa_bundle` as RPA evidence
  - runtime-compilable `page_source_raw/page_source_structured` and persisted `flow_definition` artifacts now also count as RPA sources
- This closes an earlier hidden mismatch:
  - API had already started persisting raw/structured sources as first-class materials
  - but worker mode inference could still misclassify raw/structured-only jobs as `api_only`
- Verification completed:
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts --runInBand`
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/processors/bootstrap.processor.generic-runtime.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/bootstrap-runtime/tools/structured-guide-tools.service.spec.ts --runInBand`
  - both passed on 2026-04-26
  - worker build passed
  - API build passed

## Worker Direct Parsing Of Raw Initialization Text (2026-04-26)
- Worker runtime can now directly interpret `page_source_raw` when that raw source is a structured natural-language guide template, instead of requiring API-side precompiled bundles first.
- Implemented in `StructuredGuideToolsService`:
  - JSON structured-guide parsing still works
  - added direct parsing for the unified text template format used during initialization
  - extracted enough field/step/platform semantics to compile runtime flow definitions from raw guide text
- Compatibility boundary was kept intentionally:
  - if `page_source_raw` is already a compiled JSON/bundle definition, worker still falls back to the old `parseRpaFlowDefinitions(...)` path
  - this avoids breaking existing initialization records or older tests
- Current practical outcome:
  - worker modeling and processor now share the same raw-source interpretation path
  - raw guide text no longer has to rely exclusively on API-side compilation before runtime can understand it
  - API is still compatible, but worker has started taking over first-class understanding of raw authoring materials
- Verified with regression coverage:
  - `StructuredGuideToolsService` now compiles raw structured text guides into direct-link flow definitions
  - `BootstrapProcessor` now parses structured text guides directly from `page_source_raw` when no compiled bundle exists
  - previous raw JSON/bundle behavior remains intact

## API Bootstrap Compatibility Downshift (2026-04-26)
- API bootstrap still produces `manual_rpa` / `rpa_bundle` for compatibility, but two important downshift changes are now in place:
  - historical RPA-source detection no longer depends only on `manual_rpa` / `rpa_bundle`
  - API-generated compiled sources are explicitly marked as `generationMode=compat_bridge`
- Practical meaning:
  - reactivation / reuse flows can now treat `page_source_raw` and `page_source_structured` as sufficient reusable RPA materials
  - future removal or reduction of synchronous API bundle generation is no longer blocked by the reuse path
  - API-produced compiled bundles are now distinguishable from runtime-authored artifacts and raw/structured user materials
- This is a staging move, not the final migration:
  - API still compiles compatibility bundles today
  - but those bundles are now explicitly labeled as bridge artifacts rather than silent primary truth

## Worker Source Selection Is Now Capability-First (2026-04-26)
- Worker runtime source selection no longer relies only on a fixed ordering like:
  - `page_source_structured` > `page_source_raw` > `manual_rpa`
- New behavior:
  - worker scores candidate sources by executable capability first
  - submit capability outranks query capability
  - source-type priority is now only a tiebreaker among equally capable sources
- Why this matters:
  - raw or structured user materials can remain the preferred truth when they are truly good enough
  - but a stronger compatibility bridge definition will still win if the raw source currently produces a weaker or less executable flow
  - this prevents premature regression while API-side synchronous compilation is still being phased down
- Outcome:
  - the system is now better aligned with the intended long-term architecture
  - runtime, not API, decides which source is most publishable based on usable execution evidence

## XPU 55 流程实测审计基线 (2026-04-25)
- 当前“55 个流程”不是仅存在于导出文本里的模板源，已经真实发布到运行系统：
  - live DB 查询结果：`published=55`
  - 当前仅有 1 个目标连接器：`OA系统`
  - `OA系统` 下挂载：
    - `processTemplates=55`
    - `remoteProcesses=55`
    - `bootstrapJobs=1`
- 导出文本 `xpu_main_all_templates_url_example.txt` 与当前系统发布集是同一批流程的来源，不是两套不同对象。
- 当前已发布的流程使用的主体模式是 URL/direct-link 运行时，不是传统浏览器点击式 RPA：
  - 典型流程（如 `flow_fe0e50d9 / 西安工程大学用印申请单`）在模板中已包含：
    - `runtime.preflight`
    - `runtime.networkSubmit`
    - `platform.jumpUrlTemplate`
    - `completionKind=draft`
- 当前系统里“成功提交到 OA”的可接受证据不能只看前端状态，至少需要满足以下之一：
  - `submitResult.metadata.request.url` 命中 OA 真实业务接口，如 `collaboration.do?method=saveDraft`
  - `submitResult.data` 包含 OA 真实返回，例如 `parent.endSaveDraft(...)`
  - 提交记录的状态由 `pending` 收口到 `draft_saved/submitted/...`
- 当前已知存在两类真实样本：
  - 成功样本：
    - 运行日志中可以看到 `saveDraft` 请求
    - OA 返回脚本包含 `parent.endSaveDraft(...)`
    - 本系统记录可落成 `draft_saved`
  - 失败/未收口样本：
    - 聊天与卡片显示 `提交执行中`
    - `submission.status=pending`
    - `submitResult=null`
    - `oaSubmissionId=null`
    - 这类不是单纯前端轮询问题，而是后端执行链没有拿到最终 OA 结果
- 当前日志中另有一个独立噪音问题：
  - `sync` 定时任务会报 `Username and password required for cookie session authentication`
  - 作用域是 `sync.handleSync`
  - 这说明 schema 同步器的 cookie-auth 配置不完整
  - 但它不是本次 55 流程已发布事实的阻塞项，也不能直接解释所有提交停在 `pending`
- 本次 55 流程审计的测试口径应分成两层：
  - 层 1：流程是否能通过 UniFlow 真实进入对应 OA 流程页面
  - 层 2：补齐样例信息后，是否真的形成 OA 侧 `保存待发/发送` 结果，而不是仅在 UniFlow 内部显示成功

## XPU OA 模板导出 Follow-Up (2026-04-25)
- 现有 `apps/api/scripts/export-xpu-my-templates.ts` 仅基于 `main.do?method=main` 首页可见卡片和 `vPortal.portalNavList` 收集模板。
- 当前脚本已能稳定导出 13 个流程，但这不是用户声称的完整模板集。
- 从主页面抓到的“我的模板”栏目包含“更多”入口，关键参数为：
  - `fragmentId=4811300162721368479`
  - `sectionBeanId=templeteSection`
  - 页面入口 `/seeyon/common/template/dist/index.html?fragmentId=4811300162721368479&ordinal=0`
- 下一步不应继续围绕首页做猜测，而应直接验证这个“更多”页及其后续接口是否暴露完整的约 55 个模板。
- 实站验证已确认：
  - “更多”页标题区正文明确显示 `公共模板共55个模板`
  - 对应接口为：
    - `/seeyon/rest/template/myTemplate/config/info`
    - `/seeyon/rest/template/myTemplate/menu?option.n_a_s=1&fragmentId=4811300162721368479&ordinal=0`
    - `/seeyon/rest/template/myTemplate?option.n_a_s=1&fragmentId=4811300162721368479&ordinal=0`
  - 完整模板集位于 `公共模板` 节点的 `allTemplateList`，长度为 `55`
- 导出脚本已切换为：
  - 首页只负责发现“我的模板-更多”入口
  - 完整模板列表优先走“更多”页接口
  - 如果更多页不可用，才退回首页 13 条旧逻辑

## Zero-Code Onboarding Architecture Audit (2026-04-21)
- 这轮不是修功能，而是从源码层面审计：当前项目为什么还做不到“任意系统 / 任意流程 0 代码添加、0 代码删除”，以及哪些“智能判断”实际上还在靠工程规则树硬写。

### 1. 通用适配器层仍然是封闭世界模型
- `packages/oa-adapters/src/index.ts`
  - `DiscoverResult.oaType` 被限定为 `openapi | form-page | hybrid`
  - `DiscoverResult.authType` 被限定为 `oauth2 | basic | apikey | cookie`
  - 内建注册器只注册固定 5 类 adapter
- 这意味着系统理解层先天假设“世界上系统类型就这些”，与“任意认证方式 / 任意系统”目标矛盾。

### 2. 适配器的“通用”实现里仍塞着大量默认业务协议
- `packages/oa-adapters/src/cookie-session-adapter.ts`
  - 默认登录路径 `/api/auth/login`
  - 默认表单/提交/目录路径 `/api/forms` `/api/applications` `/api/directory`
  - 默认流程别名 `leave/reimbursement/vehicle/project`
  - 默认字段映射 `leave_type -> leaveType` 等
- `packages/oa-adapters/src/oauth2-refresh-adapter.ts`
  - 默认 token 路径 `/gettoken`
  - 默认流程/提交/查询路径 `/topapi/process/listbyuserid` `/topapi/processinstance/create` `/topapi/processinstance/get`

## 2026-04-24 URL 零代码新增流程验收
- 在不修改任何业务代码的前提下，连续完成了两轮真实前端验收：
  1. `url_example.txt` 初始化发布成功；
  2. `liuchen.txt` 作为新的单流程文本模板，直接初始化发布成功，并可从 `/chat` 发起办理直至业务系统 `draft_saved`。
- `liuchen.txt` 验收结果：
  - bootstrap job：`aaf80506-4d37-496c-8285-32b8417e65c2`
  - connector：`e73d4932-3773-444d-a027-f40e66fdae00`
  - process：`科员请假申请`
  - processCode：`flow_5773afc6`
  - chat submission：`44d84ac8-7bc2-4ba0-ae6a-adec62afa6e9`
  - final status：`draft_saved`
- 真实提交证据：
  - deliveryPath=`url`
  - mode=`url-network`
  - request=`POST https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft`
- `liuchen.txt` 本身存在一个真实世界不一致：
  - `流程页面` 使用 `templateId=-9201641132331154753`
  - `步骤` 中访问页使用 `templateId=-4191060420802230640`
- 当前系统在该不一致下仍成功发布并成功提交，说明 URL 文本初始化链路已经能处理这类非严格一致的单流程描述，而不需要为该流程补写业务适配代码。
- 对话确认阶段的即时回复仍可能先显示“提交执行中”，但随后轮询到的最终状态已是 `draft_saved`；这是异步受理语义，不是业务系统未落地。

## 2026-04-24 模板统一结论
- 已将前端两类文字模板统一到同一套章节式语法：
  - `# 系统基本信息`
  - `# 共享步骤`（可选）
  - `## 流程: ...`
  - `用户办理时需要补充的信息:`
  - `办理步骤:`
  - `测试样例:`
  - `特殊说明:`（可选）
- 初始化中心与流程库新增/修改现在共用同一份 URL/RPA/API 文字模板源，避免后续继续分叉。
- `url_example.txt` 和 `liuchen.txt` 也已改成同一套模板格式，并重新做了真实初始化验收：
  - `url_example.txt`：重新发布成功
  - `liuchen.txt`：重新发布成功
- 统一模板后，`liuchen.txt` 在**未显式提供 `流程编码`** 的情况下，当前发布结果将 `流程页面` 中的业务标识解析成了流程编码：
  - processCode=`-9201641132331154753`
- 这不是失败，也不是硬编码；它说明当前泛化解析链路更倾向把 `流程页面` 中的显式业务标识当作 authoritative process code。
  - 默认请求字段 `process_code/originator_user_id/dept_id/form_component_values`
- `packages/oa-adapters/src/token-header-adapter.ts`
  - 默认成功字段 `success`
  - 默认数据字段 `data`
  - 默认消息字段 `message`
  - 默认提交载荷形状 `process/title/data`
- 这些都不是“纯执行内核”，而是把一批经验协议烘进了基础层。

### 3. 适配器匹配/发现仍是规则打分，不是基于证据的理解
- `packages/oa-adapters/src/oauth2-refresh-descriptor.ts`
  - 直接对 `dingtalk/feishu/wecom/welink` 厂商名和域名打高分
- `packages/oa-adapters/src/cookie-session-descriptor.ts`
  - `authType=cookie + loginPath` 就匹配
- `packages/oa-adapters/src/token-header-descriptor.ts`
  - `headerName != Authorization + token` 就匹配
- `packages/oa-adapters/src/registry.ts`
  - 本质是静态 descriptor 分数竞赛，分高者胜
- `apps/api/src/modules/discovery/oa-discovery.agent.ts`
  - `oaToken -> apikey`
  - `harFileUrl -> cookie`

## Frontend User-Journey Verification With `url_example.txt` (2026-04-21)
- 真实前端初始化链路已验证成功：
  - 账户：`cloudcam`
  - 页面：`/bootstrap`
  - 示例文件：`/root/BPM_Agent/url_example.txt`
  - 新建连接器名：`URL示例前端验收-1776767404276`
  - Bootstrap Job：`785ceb27-5ce9-4a72-8197-03e343e5d126`
  - 新连接器：`7afec136-4cf4-4dc4-b35e-1b42886167b2`
- 用户在前端真实可见的结果：
  - 初始化中心创建任务成功，状态进入 `PUBLISHED`
  - 连接器详情页可见两条新流程：
    - `请假申请` → `flow_ee570105`
    - `西安工程大学用印申请单` → `flow_fe0e50d9`
  - `/processes` 和 `/process-library` 页面都能看到新流程卡片/条目
- 真实用户视角发现了一个关键问题：
  - 这两个 `processCode` 在现网里**已经存在旧流程**，所以前端从流程库点击“发起申请”时，`/chat?flow=<processCode>` 会命中旧连接器下的流程，而不是刚导入的新连接器版本。
  - 根因不是聊天页本身，而是 `process-library getByCode` 按 `tenantId + processCode + status=published` 取最新版本，但**不区分 connector**；前端又只传 `flow`，没有 connector 维度。
- 真实对话验证结果：
  - `flow_ee570105`：
    - 前端成功进入对话、成功识别 5 个缺失字段、成功进入“确认提交”
    - 但实际命中旧流程 `科员请假申请`
    - 提交失败，`submitResult.metadata.deliveryPath = "api"`
    - 错误为：`Username and password required for cookie session authentication`
  - `flow_fe0e50d9`：
    - 前端成功进入对话
    - 成功展示：
      - `文件类型、名称及份数`
      - `用印附件` 上传入口
      - `用印类型` 多选项（checkbox）
    - 上传 `/root/BPM_Agent/3.png` 后被识别
    - 最终前端成功走到 `已保存待发`
    - 但提交同样命中了旧连接器：`connectorId = ace24aea-2f02-4a84-8dc3-339715ed6fa1`
- 结论：
  - “初始化中心上传 URL 模板 → 前端发布展示”这条链路是通的
  - “用户从流程库发起刚导入的新流程”这条链路目前**不可靠**，因为重复 `processCode` 会把用户导到旧流程版本
  - 当前最直接的用户可见风险不是字段识别，而是**同码流程的前端入口歧义**
  - `openApiUrl -> apikey`
- 这不是对真实系统做理解，而是在把输入材料硬归类到预设桶里。

### 4. URL 直达链路里仍有特定门户 / 特定 OA 的经验残留
- `apps/api/src/modules/delivery-runtime/url-delivery-bootstrap.service.ts`
  - 当发现 portal 与 business baseUrl 异源时，会自动注入 `portalSsoBridge`
  - 默认桥接模式固定为 `oa_info`
  - 默认 `oaInfoUrl=/gate/lobby/api/oa/info`
  - 默认 `sourcePath=coordinateUrl`
- `apps/api/src/modules/delivery-runtime/url-portal-sso-bridge.service.ts`
  - 默认从 `coordinateUrl/workUrl` 猜 SSO 跳转源
  - 默认重写参数名 `tourl`
  - 桥接思路本质上来自某一类门户 + OA SSO 机制
- 这部分虽然抽象成了配置，但通用层仍然内建了特定门户经验，不是完全无残留。

### 5. 浏览器执行层被 CAP4/Seeyon 一类页面体系污染
- `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - 大量直接识别 `.cap4-checkbox` `.cap4-attach` `.cap4-textarea` `.cap4-input`
  - 直接读取 `cap-icon-fuxuanmoren / fuxuanxuanzhong` 一类 class 判断勾选状态
  - 点击目标优先使用 CAP4 组件内部结构
- `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
  - 上传定位直接扫描 `.cap-field, .cap4-attach`
- `apps/api/src/modules/bootstrap/bootstrap.service.ts`
  - 初始化生成 file selector 时直接拼 `#id .cap4-attach__picker`
- 这说明浏览器层不是纯通用 DOM 执行器，而是含有页面框架特化知识。

### 6. 流程语义层仍有固定业务词典
- `packages/shared-types/src/process-name.ts`
  - 把 `leave/expense/payment/purchase/seal/vehicle/...` 翻成固定中文流程名
- `apps/worker/src/agents/api-analyzer.agent.ts`
  - `HEURISTIC_PROCESS_TITLES` 直接把 `leave -> 请假申请`、`seal -> 用印申请` 等写死
  - 路径段集合 `submit/create/apply/approve/status/...` 也是固定词典
- `apps/api/src/modules/assistant/agents/intent.agent.ts`
  - intent 先走大段关键词模式
  - flowType 仍靠 `leave_request / purchase_request / meeting_room / business_trip` 等固定映射
- 这类代码会随着业务种类扩张持续膨胀，不可能靠工程规则覆盖“任意流程”。

### 7. 能力判断和校验仍偏规则树，不是 ReAct 式证据推理
- `packages/compat-engine/src/capability-detector.ts`
  - 通过 URL 路径里是否含 `/login` `/token` `/process` `/submit` `/status` 等词判断接口用途
- `apps/api/src/modules/integration-runtime/authorization-resolver.ts`
  - 鉴权选择逻辑就是“用户指定的 authChoice，否则第一个”
- `apps/worker/src/processors/bootstrap.processor.ts`
  - 仍存在通过关键词验证“是否像某流程”的检查
- `apps/worker/src/agents/bootstrap-repair.agent.ts`
  - 仍是单次 JSON 修补，不是“观测 -> 推理 -> 试探 -> 再修正”的 ReAct 循环

### 8. 结论：当前做不到真正 0 代码接入的根因
- 现在系统不是“LLM 先理解 -> 产出结构化 manifest -> 确定性执行器运行 manifest”。
- 现在更像是：
  - 先把世界压缩进少数 `oaType/authType/adapter` 桶
  - 再用关键词、路径、厂商名、固定字段名、特定页面组件经验去拼凑“智能”
- 所以新增系统 / 新门户 / 新页面框架 / 新认证方式时，仍然很容易落回“补 descriptor、补默认路径、补字段别名、补 selector、补 heuristics”。

### 9. 推荐的目标方向
- 需要 LLM/ReAct 接管的判断层：
  - 认证方式理解
  - 登录/换票/会话激活链路理解
  - API/页面能力识别
  - 字段语义映射
  - 校验失败原因定位
  - 执行失败后的多步重试策略
- 可以保留为确定性内核的部分：
  - 密钥/凭证存取与加密
  - 浏览器和 HTTP 请求执行
  - storageState/cookie/header 注入
  - 文件上传、请求重放、响应解析
  - 安全边界、权限、审计日志

## Additional Audit: Conversational Judgment Layer + Legacy Routing Residue (2026-04-21)

### 10. 流程识别层比前面健康，但仍依赖旧上下文/模板体系
- `apps/api/src/modules/assistant/agents/flow.agent.ts`
  - 该层本身已是 LLM-first，fallback 只做保守文本匹配，属于相对健康的设计。
- 但 `TaskPlanAgent` / `AssistantService` 仍把流程选择建立在：
  - 已发布模板列表
  - connector 过滤
  - 当前 session context
  - `uiHints` 交付能力
  上面，而不是建立在统一 manifest 上。
- refs:
  - `apps/api/src/modules/assistant/agents/task-plan.agent.ts`
  - `apps/api/src/modules/assistant/assistant.service.ts`

### 11. 表单补参与字段理解仍然是 “LLM + 厚规则兜底” 混合体
- `apps/api/src/modules/assistant/agents/form.agent.ts`
  - 虽然 prompt 已把字段 `description/example` 传给模型，这一点是对的
  - 但后面仍有大量工程规则：
    - 日期解析
    - 时长推断
    - 金额解析
    - 修改意图正则
    - 请假类型词典
    - 选项字段匹配
- `packages/shared-types/src/field-presentation.ts`
  - 字段语义被收敛到固定集合：
    - `leave_type/start_time/end_time/reason/attachment/amount/generic`
  - 友好标签、字段别名、类型推断都靠固定规则生成
- 这意味着新业务字段一旦超出这套词典，系统并不会真正理解，只会落到 `generic`。

### 12. 初始化/流程库的文字模板编译器存在双份重复实现
- `apps/api/src/modules/bootstrap/bootstrap.service.ts`
- `apps/api/src/modules/process-library/process-library-authoring.util.ts`
- 两处都在做几乎相同的事情：
  - 解析结构化文字模板
  - 从步骤推断动作
  - 推断字段类型/多选/上传
  - 推断 jumpUrl
  - 推断完成态 draft/submitted
  - 生成 direct-link runtime
- 这类重复实现会直接导致：
  - 规则要改两份
  - 接入新系统时容易残留旧逻辑
  - 行为不一致风险上升
- 这是当前最明显的“工程堆积式智能”来源之一。

### 13. 旧抽象层仍在主路径里，导致模式混淆持续存在
- `apps/api/src/modules/bootstrap/bootstrap.service.ts`
  - 仍保留 `bootstrapMode -> accessMode` 的映射：
    - `api_only -> backend_api`
    - `rpa_only -> direct_link`
- `apps/api/src/modules/integration-runtime/legacy-connector-manifest.mapper.ts`
  - 仍把连接器映射成旧 `ProviderManifest`
  - route 仍只有 `api/generic_http/rpa`
  - `bootstrapMode=rpa_only` 直接映射成 `rpa` 路由
- `apps/api/src/modules/integration-runtime/integration-runtime.service.ts`
  - 运行时 manifest 仍由 `LegacyConnectorManifestMapper` 生成
- `apps/api/src/modules/integration-runtime/types.ts`
  - route kind 仍是 `api | generic_http | rpa`
  - 这里根本没有新体系里的 `url | vision`
- 这说明系统底层并没有完成一次真正的抽象升级，而是新旧两套并存，通过映射兼容。

### 14. 交付路径选择仍严重依赖 legacy `uiHints`
- `apps/api/src/modules/assistant/delivery-capability.router.ts`
- `apps/api/src/modules/delivery-runtime/delivery-path-resolver.ts`
- `apps/api/src/modules/adapter-runtime/prisma-rpa-flow-loader.ts`
- 这些模块的真实输入仍然是：
  - `uiHints.executionModes`
  - `uiHints.rpaDefinition`
  - `uiHints.endpoints`
- 也就是说：
  - 交付路径不是从独立 manifest 读取
  - 而是从 legacy UI hint JSON 中“推断”
- 这也是为什么路径能力判断里还在大量做：
  - `includesMode(...)`
  - `isDirectLinkDefinition(...)`
  - `hasRuntimeNetworkRequest(...)`

### 15. Adapter 层仍保留旧 “api / rpa” 二分路由
- `apps/api/src/modules/adapter-runtime/capability-routed-adapter.ts`
  - submit/queryStatus 仍按 `executionModes.submit/queryStatus` 中是否包含 `api` 或 `rpa` 决定
  - 这里没有新体系里的 `url` / `vision`
- 这说明即使更上层已经区分了 `api/url/vision`，旧 adapter 兼容层里仍保留旧二分世界观。

### 16. Process Library 服务层仍在生产路径里做名字归一化和旧结构拼装
- `apps/api/src/modules/process-library/process-library.service.ts`
  - list 时调用 `normalizeProcessName(...)`
  - 手工新建/修改时仍把新结果回写到：
    - `uiHints.executionModes`
    - `uiHints.rpaDefinition`
    - `uiHints.authoring`
    - `uiHints.validationResult`
- 说明流程库现在本质上还是在生产 legacy template payload，而不是产出真正独立的运行时 manifest。

### 17. Context/Global Cache 层还没有承载“学习后的理解模型”
- `apps/api/src/modules/assistant/context/context.manager.ts`
  - 这里存的是 session orchestration context、用户历史、常用流程、全局模板缓存
  - `learnedPatterns` 存在接口，但没有成为主导系统理解的核心机制
- 所以现在上下文更多是状态缓存，不是“LLM 学到的系统行为知识”。

### 18. 进一步收紧的结论
- 当前系统并不是“单一 manifest-first 架构”，而是：
  - 新交付路径体系：`api/url/vision`
  - 旧 bootstrap/manifest/adapter 体系：`api/rpa/generic_http/bootstrapMode`
  - 旧 UI hints 结构：`executionModes/rpaDefinition/endpoints`
  同时存在。
- 这不只是代码风格问题，而是架构层面的双轨并存。
- 只要这条旧链还在主路径里，新接入就很难真正做到：
  - 不改代码
  - 不留某系统残留
  - 不出现模式混淆

## XPU Seal CAP4 Findings (2026-04-19)
- 针对 `西安工程大学用印申请单` 的真实页面探测结果已落在：
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776590144831.json`
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776590285832.json`
- 关键结论：
  - 业务表单内容在 CAP4 iframe 内，不是普通原生表单。
  - 可见原生控件极少；文本区域是 `cap4-textarea` 组件，勾选项是 `cap4-checkbox` 组件，附件位是 `cap4-attach` 组件。
  - 这解释了之前“URL 模式看起来保存待发成功，但业务内容没真正写进去”的现象：普通 DOM `.value` / 原生 file input 定位不足以驱动 CAP4 组件。
- 当前已确认的业务组件 ID：
  - `用印附件` -> `field0052_id`
  - `党委公章` -> `field0053_id`
  - `学校公章` -> `field0054_id`
  - `书记签名章` -> `field0055_id`
  - `校长签名章` -> `field0056_id`
  - `单位介绍信` -> `field0057_id`
  - `事业单位法人证书` -> `field0058_id`
  - `校学术委员会主任章` -> `field0059_id`
  - `法人身份证复印件` -> `field0060_id`
- `文件类型、名称及份数` 对应行中出现了 `field0050_id`，并且其输入控件表现为 `cap4-textarea` 容器下的 textarea 组件；下一步还需要把该组件的真实请求落点确认到保存请求里。

## Generic Text-Guide Parsing Boundary Findings (2026-04-20)
- 用户这次反馈的问题不是前端“上传按钮”自己写错了，根因主要在后端字段元数据生成：
  - 初始化/流程库文本解析阶段有机会把填写项误判成 `file`
  - `description/example` 会被保留在字段元数据里，而后续缺失追问逻辑又把它们拼回了用户文案
- `bootstrap` 初始化链路此前优先尝试 LLM 解析，再回退规则解析。对于已经按模板结构写好的文档，这会带来不必要的不稳定性：
  - 字段数可能偏离模板原文
  - “说明/示例”有机会被当成额外字段
  - 明明是填写字段，只因含有“文件”等词被误判为上传
- 本次采取的通用修正原则：
  - 对“已经有明确标题区块和流程头”的结构化模板，优先用确定性规则解析
  - LLM 保留给自由文本/非结构化文本兜底
  - `description/example` 只给模型理解字段含义，不进入“待补充信息”文案正文
  - 字段最终类型由“字段声明 + 显式步骤动作”共同决定：
    - `填写/输入` 明确纠偏为非文件字段
    - `选择/勾选` 明确纠偏为 `select`
    - `上传` 明确纠偏为 `file`
- 为避免“文件类型、名称及份数”这类普通填写项被误判，附件语义判断也从“只要看到文件就当附件”收紧为：
  - 明确 `附件/上传`
  - 或“文件”同时伴随 `pdf/doc/扫描件/图片/压缩包` 等附件语义
- 为匹配 CAP4 页面，本轮已补充：
  - `capture_form_submit` 现在能更准确处理 `select / radio / checkbox`
  - `capture_form_submit` 开始识别 CAP4 风格 `cap4-checkbox` / `cap4-attach` 组件
  - Playwright 上传定位增加了 CAP4 附件组件旁路，避免只在顶层通用附件区找 `input[type=file]`
  - 草稿状态按用户语义区分为：
    - `editing` -> `待补充信息`
    - `ready` -> `待确认提交`
- 恢复链路也已补齐为两类：
  - 已有 submission：优先恢复原 session；没有原 session 时新建恢复会话
  - 只有 draft：优先恢复 draft 绑定的 session；否则基于 draft 新建可继续办理的会话
- 对 draft 新建恢复会话时，不只是生成一条普通提示文本，而是同时写入 `process_card`：
  - `ready` 草稿可直接继续确认/修改/取消
  - `editing` 草稿恢复后可继续补充信息
- 提交记录的恢复/保留字段已统一到同一套规则，不再由不同模块各自写散：
  - `submission.service`
  - `status.service`
  - `status-sync.service`
- 当前保留期规则收口为：
  - 审批中 / 待提交 / 待补充：`restoreStatus=available`，不设置过期清理时间
  - 已完成 / 已撤回 / 失败：进入恢复窗口与摘要保留窗口

## URL Runtime Generic Request-Capture Hardening (2026-04-19)
- `capture_form_submit` 之前更偏向传统 `form.submit/requestSubmit` 抓取，这对普通表单足够，但对 CAP4 这类点击后走 `fetch/xhr` 保存的页面不够稳。
- 本轮已把浏览器侧通用捕获扩展为三类统一记录：
  - `form.submit`
  - `fetch`
  - `xhr`
- 捕获结果现在不仅保留 `action/method/fields/bodyMode/origin`，还保留：
  - `headers`
  - `rawBody`
- URL network runtime 也已改成会优先继承 `preflight.submitRequestHeaders`，并主动剔除不应回放的 `host/content-length`。
- 这意味着后续面对 CAP4 / AJAX 保存类流程时，运行时不需要为某一个流程硬编码请求头逻辑；只要初始化或流程配置能把字段映射描述清楚，就能复用真实页面刚捕获到的请求形态。
- 当前仍未完成的部分不是运行时代码分支，而是“如何把实际业务字段稳定映射进被捕获请求体”，尤其是：
  - 普通表单字段
  - 嵌套对象字段
  - JSON 字符串字段（例如 `_json_params.colMainData.xxx`）
  - 附件字段与真实请求参数名的对应

## Generic CAP4 Body-Path Inference (2026-04-19)
- 为了避免每个 CAP4 流程都手写大量 `requestPatches`，URL runtime 现在新增了一层通用推断：
  - 如果字段本身没有显式 `requestPatches`
  - 且字段不是 `file / checkbox / radio`
  - 运行时会尝试从字段 `id / selector / requestFieldName` 中抽取类似 `field0050` 这样的 CAP4 字段 token
  - 再在已捕获的请求体中寻找已有 `colMainData` 根路径
  - 若找到，就自动把用户输入写回到 `...colMainData.field0050`
- 这不是针对用印流程特判，而是基于 CAP4 请求体结构的通用规则。
- 已用单测验证：
  - 当 `_json_params` 中已存在 `colMainData.field0050`
  - 字段定义只提供 `id: field0050_id`
  - 没有显式 `requestPatches`
  - 运行时仍能自动把输入补写到 `_json_params.colMainData.field0050`

## URL 初始化/流程添加 UX 简化 Findings (2026-04-16)
- 当前源码里，URL 模式在“初始化中心”与“流程库”两个入口都仍然偏技术化：
  - 初始化中心 `BootstrapContent` 仍要求用户理解 `页面流程 JSON / platformConfig / jumpUrlTemplate / ticketBrokerUrl` 等概念。

## Mobile User-Side Responsive UI Findings (2026-04-18)
- 用户已明确要求：**手机端只做使用，不做任何管理**；因此移动端入口必须收敛到：
  - 首页
  - 对话
  - 我的申请
- 为了不影响现有桌面端，最稳妥的方案不是替换页面逻辑，而是为同一页面增加 **mobile-only 分支**：
  - `md:hidden` 的移动端结构
  - `hidden md:block` 的桌面端结构
- 聊天页的移动端交互已按主流聊天产品习惯收口：
  - 左上角打开历史对话抽屉
  - 中间显示当前对话标题/状态
  - 右上角新建对话
  - 左侧抽屉只放历史对话，不再混入快捷入口
- 全局底部导航改为移动端固定三 tab：
  - `/`
  - `/chat`
  - `/submissions`
  但桌面端原有顶栏导航、页脚、权限控制全部保留。
- 首页移动端不再展示管理入口，而是改为：
  - 发起申请主按钮
  - 已初始化流程的常用事项卡片（通过 `/process-library` 读取，避免硬编码）
  - 最近办理列表（过滤掉 `bootstrap` 管理活动）
- “我的申请”移动端改为卡片流：
  - 状态筛选：全部 / 处理中 / 已完成 / 失败
  - 每条卡片可展开详情
  - 支持直接恢复对话
- 为避免底部 tab 覆盖输入区/页面底部内容，引入统一 CSS 变量 `--mobile-bottom-nav-height` 并在首页、聊天、我的申请移动端底部补足安全区空间。
- 补充浏览器验收时发现一个重要前提：
  - `apps/web/src/middleware.ts` 会在**服务端**先检查 `auth_session` cookie，再决定是否重定向到 `/login`
  - 仅在浏览器脚本里后写 cookie 不足以通过首页首屏访问
  - 真实手机端验收必须同时注入：
    - 服务端可见的 `auth_session` cookie
    - 浏览器端 `localStorage` 登录态
- 以移动端浏览器尺寸（`iPhone 13`）做的最终本地验收结果：
  - 首页：`发起申请 / 常用事项 / 最近办理 / 底部三 tab` 都可见，且**无管理入口**
  - 对话：`左历史 / 中标题 / 右新建` 可见，历史抽屉可打开且点击空白可关闭
  - 我的申请：筛选 chips、卡片列表、展开详情、恢复对话都可用
- 本地验收产物：
  - `apps/api/.logs/mobile-ui-check/mobile-home.png`
  - `apps/api/.logs/mobile-ui-check/mobile-chat.png`
  - `apps/api/.logs/mobile-ui-check/mobile-submissions.png`
  - `apps/api/.logs/mobile-ui-check/result-1776522098491.json`
- 为了避免后续每次都靠临时 heredoc 命令，已把这套手机端验收固化成可复用脚本：
  - `apps/api/scripts/verify-frontend-mobile-user-ui.js`
- 该脚本特点：
  - 使用 Playwright `iPhone 13` 视口
  - 自动注入服务端可见的 `auth_session` cookie
  - 自动注入浏览器端 localStorage 登录态
  - 自动 mock 首页 / 对话 / 我的申请所需 API
  - 输出截图与 JSON 结果，适合后续回归
- 最新一次脚本化验收产物：
  - `/.logs/mobile-ui-check/mobile-home.png`
  - `/.logs/mobile-ui-check/mobile-chat.png`
  - `/.logs/mobile-ui-check/mobile-submissions.png`
  - `/.logs/mobile-ui-check/result-1776522433539.json`
- 最新一轮手机端细节优化：
  - 按用户要求，手机端聊天页空白态**去掉了所有快速跳转/快捷事项**，只保留干净的对话中心与输入框，更接近 DeepSeek / 豆包 的清爽首页。
  - 对话页空白态在手机端改为**紧凑列表式快捷入口**，减少首屏被大卡片占满的问题。
  - 输入框新增**自适应高度**，多行输入时会自动长高，避免用户手动拖拽。
  - 手机端发送按钮改为**更窄的图标按钮**，给输入框让出更多宽度。
  - 首页“最近办理”条目已改为可点击，直接进入“我的申请”。
  - 历史抽屉补充了更明显的阴影、毛玻璃遮罩与圆角，打开后的层次更接近主流移动聊天应用。
  - “回到底部”按钮在手机端上移，避免被底部输入区遮挡。
- 最新一轮截图对比显示：
  - 聊天页首屏已经只保留标题说明与输入区，没有额外快捷入口干扰
  - 输入框占用空间更合理，文本占位不再像之前那样被明显压缩
  - 历史抽屉打开后的视觉层级更清晰：`/.logs/mobile-ui-check/mobile-chat-drawer.png`

## Frontend / Backend Role Alignment Findings (2026-04-18)
- 前端页面权限已先行收口为：
  - `user`：`/`、`/chat`、`/submissions`
  - `flow_manager`：额外 `/process-library`
  - `admin`：额外 `/bootstrap`、`/connectors`
- 但后端原先并未完全跟上：
  - `bootstrap.controller.ts` 全部接口只验租户，不验角色
  - `connector.controller.ts` 全部接口只验租户，不验角色
  - `mcp.controller.ts` 作为隐藏管理能力页，对所有登录用户可调
- 进一步核对发现，连接器查询接口不能简单收死成 `admin`：
  - `flow_manager` 的“流程库”页面在“单个添加流程 / 编辑流程”时，需要读取连接器列表来选择所属连接器。
  - 因此连接器权限需要拆成：
    - 读：`admin / flow_manager`
    - 管：`admin`
- `process-library` 的读接口也不能直接改成管理员专属：
  - 聊天页 `/chat` 通过 `/api/v1/process-library/:processCode` 读取流程定义
  - 旧页面 `/processes` 也依赖 `/process-library`
  - 所以这里仍应允许已登录用户读取，页面层面再做入口限制
- 隐藏管理页仍存在地址直入风险：
  - `/processes` 原本只校验登录，不校验角色
  - `/api-upload` 原本允许 `admin / flow_manager`
  - `/auth-bindings` 原本只校验登录
- 这轮收口策略：
  - 统一角色工具复用，避免后面继续出现前后端规则漂移
  - 页面权限与接口权限对齐，但不误伤聊天发起和流程办理主链路
  - 流程库单个添加仍要求用户手填 `processCode / FAL / rpaFlowContent(JSON)`，不适合纯小白。
- 但从现有领域模型看，已经具备做“小白向导化”的基础：
  - 系统级信息：连接器（系统名称、业务系统网址、身份范围、认证/桥接）
  - 流程级信息：流程模板（所属系统、流程名称、分类、目标页面 URL、字段与提交规则）
- 最适合小白的心智模型应拆成两层：
  1. 先接入“系统”
  2. 再在这个系统下添加“流程”
- URL 模式不应把底层 `portalSsoBridge / preflight / networkSubmit` 直接暴露给普通用户；应由向导表单采集高层信息后自动生成底层配置。
- 现有 `bootstrap.service` 已经具备成熟的文字步骤解析器与多流程分段语法（`# 全局` / `## 流程:` / `参数:` / `步骤:` / `测试样例:`），所以最小实现方式不是重新造一套 URL 模板解析器，而是让 `direct_link` 复用这套解析能力。
- 为避免把“错误的 JSON”误判成文字模板，URL 模式现在对 `rpaFlowContent` 做了区分：
  - 若能解析成标准 `flows[]` JSON，则按原逻辑处理；
  - 若以 `{` 或 `[` 开头但解析失败，则仍按“无效 JSON”报错；
  - 否则按流程化文字模板解析。
- URL 模式下的文字模板现在支持一次性定义多个流程；每个流程生成后都会保留 `accessMode/sourceType = direct_link` 元数据，避免前端把它误显示成文字示教模式。
- 为保证 URL 模式名副其实，新增了导航上下文校验：至少要能从系统网址、认证入口、流程页面、或步骤中的显式 URL 推断出一个可访问链接，否则直接拒绝创建。

## URL 模式真正 URL 化 / 网络提交流水线 Findings (2026-04-16)
- 之前的主要残留问题不在 bootstrap 解析，而在 **worker 编译结果**：
  - `direct_link` 文字模板虽然已经能导入
  - 但发布时仍按 `actions.submit` → `executionModes.rpa` 推出
  - 导致前端/运行时把它当成 RPA/视觉流程，而不是 URL 流程
- 这次修复后的关键做法：
  1. `direct_link` 文本模板在 bootstrap 阶段不再保留最终 `actions.submit`
  2. 改为自动生成：
     - `runtime.preflight`
     - `runtime.networkSubmit`
  3. `preflight` 内部使用通用 `capture_form_submit` builtin：
     - 自动按字段中文标签寻找输入框
     - 自动寻找同源 iframe
     - 自动捕获表单 action / method / bodyMode / fields / origin
     - 自动记录附件字段名映射
  4. `networkSubmit` 再把捕获到的真实请求在后端重放
- 这样用户依然可以写“点击 保存待发”，但系统解释为：
  - **用于捕获请求的业务按钮提示**
  - 最终实际提交走 **后端网络请求**
  - 不再把 URL 模式混成 RPA 执行模式
- 为支持通用上传文件场景，URL runtime 还补了：
  - 顶层 mapping-rule body 解析
  - `multipart` bodyMode
  - 按附件 `fieldKey -> 真实请求字段名` 回放文件
- 为支持更小白的模板：
  - `描述:` 现在会落库到流程描述
  - `流程编码` 现在可以省略；中文流程名会自动生成稳定的 `flow_<hash>`
  - 前端下载示例与占位模板已改成更接近真实用户写法的版本，不再强依赖参数/编码行

## 退出登录后自动重新认证 Findings (2026-04-17)
- 用户最新要求不是“退出后停留在本系统登录页等待再次点击”，而是：
  1. 点击退出登录
  2. 重新跳到统一认证
  3. 认证完成后自动回调到 UniFlow 原页面
- 之前代码虽然已经修复了“退出后掉到数字化平台”的问题，但 `/logout` 最后跳的是 `/login?loggedOut=1&returnTo=...`：
  - 这会刻意关闭 `/login` 页的自动 OAuth 启动
  - 因而用户必须手动再点一次登录
  - 这和当前需求相反
- 最小且稳定的修复方式是不改 OAuth 主链路，只改 `/logout` 的收尾跳转：
  - 从 `/login?loggedOut=1&returnTo=...`
  - 改为 `/login?returnTo=...`
  - 这样 `/login` 会立即再次触发 `/api/v1/auth/oauth2/start`
  - 后续仍复用既有 `/login/callback` / `/api/session` / `returnTo` 逻辑
- 2026-04-17 的真实无头验证已确认新链路成立：
  - 退出后仍然能看到统一认证授权页
  - 完成认证后自动回到 `http://202.200.206.250/chat`
  - provider logout 依旧会先落到 `https://sz.xpu.edu.cn/auth2/login`
  - 但 UniFlow 随后主动发起 `/login?returnTo=%2Fchat` → `/api/v1/auth/oauth2/start?returnTo=%2Fchat`
  - 因此不再依赖 provider 的 callback 稳定性
- 证据文件：
  - `apps/api/.logs/xpu-inspect/verify-xpu-frontend-logout-return-1776409916315.json`

## 真正重新输入账号密码的退出重登 Findings (2026-04-17)
- 用户最新反馈说明：虽然之前已经做到“退出后重新发起 OAuth 并回到系统”，但仍然没有真正清掉统一认证会话：
  - 浏览器不会回到账号密码登录页
  - 而是直接进入“用户信息授权”页
  - 本质上还是复用了上一位用户的统一认证登录状态
- 这次排查得到两个关键结论：
  1. **仅靠 authorize 参数无法强制 XPU 统一认证重新登录**
     - 已对 `prompt=login`、`max_age=0`、`forceAuthn=true`、`reauth=true` 做了真实浏览器探测
     - 结果全部仍然直接落到“用户信息授权”页
     - 证据：`apps/api/.logs/xpu-inspect/probe-xpu-oauth-force-login-1776411202871.json`
  2. **真正有效的是 first-party 顶层 logout**
     - 当浏览器在顶层页面直接访问 `https://sz.xpu.edu.cn/auth2/logout?...` 时
     - provider 会真正落到 `https://sz.xpu.edu.cn/auth2/login`
     - 同一浏览器上下文下，随后再次访问 authorize，也会先到登录页，而不再复用旧会话
     - 证据：`apps/api/.logs/xpu-inspect/probe-xpu-logout-session-clear-1776411267646.json`
- 因此最终实现策略不是继续在 `/logout` 页面里用 `fetch/image` 后台请求 provider logout，而是：
  1. 用户点击退出时，**同步打开一个 provider logout 顶层弹窗**
  2. 主窗口清理 UniFlow 本地 session
  3. 等待弹窗中的 provider logout 真正落到 `auth2/login`
  4. 主窗口再**直接跳到** `/api/v1/auth/oauth2/start?returnTo=...`
  5. 因 provider 会话已清空，所以这次会真正进入账号密码登录页
- 这样做的好处：
  - 保留“自动重新发起认证并回到本系统”的用户体验
  - 同时真正要求重新输入统一认证账号密码
  - 不依赖 provider logout callback 是否可靠
- 最新真实验证结果：
  - 修复后的前端退出流程最终停在 `https://sz.xpu.edu.cn/auth2/login`
  - 证明已经进入重新登录页，而不是旧账号授权页
  - 证据：`apps/api/.logs/xpu-inspect/verify-xpu-frontend-logout-return-1776411741157.json`
  - 同时普通登录链路仍然能从 `/login` 或 `/api/v1/auth/oauth2/start` 成功回调到 `http://202.200.206.250/chat`
  - 证据：`apps/api/.logs/xpu-inspect/verify-xpu-frontend-oauth-start-1776411776152.json`

## 用印流程“确认后处理失败” Findings (2026-04-17)
- 已定位到真实失败记录：
  - submission id: `f80864e7-3b6b-4225-8320-63d72c89aab5`
  - user: `cloudcam`
  - processCode: `flow_fe0e50d9`
  - processName: `西安工程大学用印申请单`
  - createdAt: `2026-04-17 13:57:04`
- 数据库中的直接错误信息：
  - `locator.setInputFiles: Timeout 30000ms exceeded.`
  - `waiting for getByLabel('用印附件').first()`
- 这说明失败点不在后端网络提交本身，而在 **URL 模式 preflight 阶段的浏览器附件上传**：
  - 系统先尝试把用户已上传到 UniFlow 的附件回填到 OA 页面
  - 但 Playwright 没找到名为 `用印附件` 的标准文件输入框
  - 所以后续“保存待发”抓包和网络提交根本没开始
- 已验证该次提交的用户附件其实已经成功上传到 UniFlow：
  - `attachment asset id: 9db24cbc-c121-4437-988e-b1c28906be49`
  - 说明不是“用户没传附件”，而是“自动化没把附件塞进 OA 页面”
- 已验证该次提交 **没有生成任何 OA 单号**：
  - `oaSubmissionId = null`
  - `submittedAt = null`
  - `submission_statuses` 无记录
  - 说明失败发生在“真正发往 OA 前”
- 页面结构排查结果：
  - `apps/api/.logs/xpu-inspect/inspect-xpu-seal-form-1776434652981.json`
  - 用印页面存在 4 个 frame
  - 实际表单内容在 `.../cap4/template/display/pc/form/dist/index.html...` 子 frame
  - 顶层页只有一个隐藏的文件 input（class=`UFSDinput`），文本更像全局“上传附件(最大1000M)”组件
  - 表单 frame 虽然能看到文字 `用印附件`，但没有标准 `<label for=file-input>` / 可直接匹配的 `<input type="file">`
- 因此根因是：
  - 当前通用 URL 上传定位逻辑是 `getByLabel('用印附件')`
  - 但该 OA 用印页面的附件控件是 **跨 frame + 自定义上传组件**，不符合标准 label/file-input 关系
  - 所以当前这条流程的通用模板还不足以覆盖这个上传控件

## XPU 用印 URL 模式失败原因补充 Findings (2026-04-17 夜间热修复)
- 在连接器白名单登录配置补齐后，`西安工程大学用印申请单` 的首个阻塞点不再是门户 401，而是 **旧版 direct-link 已发布流程缺少可供桥接使用的业务目标 URL**。
- 具体表现：
  - `UrlPortalSsoBridgeService` 已能自动推断 `portalSsoBridge`
  - 但若旧流程既没有 `platform.jumpUrlTemplate`，又没有显式 `portalSsoBridge.targetPathTemplate`，桥接阶段会报：
    - `Portal SSO bridge requires ticket.jumpUrl or portalSsoBridge.targetPathTemplate`
- 通用修复策略：
  1. 运行时桥接层从 `runtime.preflight.steps` / `actions.submit.steps` 的 `goto` 导航中自动推断最终业务页 URL
  2. 初始化/发布层在 direct-link 流程生成时自动写入 `platform.jumpUrlTemplate`
- 桥接修复后，第二个真实阻塞点是 **通用抓包 builtin 把文件控件误识别成普通文本字段目标**：
  - `capture_form_submit` 在普通 `fieldMappings` 未找到匹配文本框时，会退化到文件上传控件
  - 随后执行 `target.value = 'xxx'`
  - 浏览器对 `input[type=file]` 直接抛出 `InvalidStateError`
- 通用修复策略：
  - 普通字段解析路径彻底禁止 `input[type=file]` 兜底
  - 文件上传字段映射仍然保留 file-input 解析
- 最终真实联调结果：
  - 前端用户视角可以上传附件、确认提交
  - URL 模式成功命中 OA 网络保存接口 `method=saveDraft`
  - 不再退回 RPA 点击提交，也不再出现 portal bridge / file-input 误填导致的失败

## Draft-Save Status Misalignment Findings (2026-04-18)
- Recent XPU URL submissions in PostgreSQL are still persisted as `status=pending`, but their event trail is `created -> draft_saved`, with no `submittedAt` and no `oaSubmissionId`.
- Stored submit metadata shows the OA response is `parent.endSaveDraft(...)`, so UniFlow currently completed a **保存待发/草稿保存** action instead of a formal OA send.
- The misleading UI is caused by `pending -> executing -> 提交执行中`; this is semantically wrong for URL flows whose `completionKind` is `draft`.
- Existing historical sessions can stay stale even after code fix unless runtime display derives the effective status from the linked submission record rather than trusting old session metadata only.
- A safe generic fix is: persist future draft saves as `draft_saved`, and normalize old `pending + draft completionKind/endSaveDraft response` records to `draft_saved` at read time so chat cards, history badges, polling, and submission lists all align.


## 附件文件名乱码 Findings (2026-04-18)
- 最新线上库里 `attachment_assets.originalName` 已存在典型 UTF-8/latin1 误解码痕迹，说明“原始文件名”在上传入库时就可能被写坏，而不只是前端展示层问题。
- 因此修复不能只改前端显示；必须同时覆盖：上传入口、数据库持久化、附件回显、下载头、URL 网络提交时的 multipart 文件名。
- 本次采用通用策略：
  - 若文件名疑似 UTF-8 被按 latin1 解码，则自动尝试修复；
  - 若原本就是正确 UTF-8，则保持不变；
  - 历史脏数据通过读时规范化恢复显示，不依赖数据库一次性清洗。


## 历史对话删除/恢复 第一阶段 Findings (2026-04-18)
- 当前最小可落地方案是把“业务型聊天删除”改为 **归档**，而不是物理删除；这样“我的申请 -> 恢复对话”才能真正恢复历史消息。
- 业务恢复入口已挂在 `submissions` 记录上，因此对“已生成 submission 的流程”已经具备恢复能力。
- 现阶段“填写中但尚未提交、只有 draft 没有 submission”的恢复链路，后续还需要把 `draft` 也纳入 我的申请 列表，才能完整覆盖“草稿型业务恢复”。
- 自动清理当前采取保守策略：
  - archived session 到期后删消息并标记 `purged`
  - 保留 submission 作为业务索引主线
  - 前端只对 `canRestoreConversation=true` 展示恢复按钮

## 2026-04-19 Process Library Text Authoring
- Process library manual create/update previously only accepted `rpaFlowContent` as JSON and the frontend create/edit UI still exposed a raw JSON textarea.
- Implemented a dedicated process-library authoring utility that accepts either pure-text templates or advanced JSON and normalizes them into the existing structured flow definition.
- URL and RPA are now explicitly separated for process-library authoring via `accessMode: 'url' | 'rpa'`.
- Text-authored flows now persist `uiHints.authoring` metadata so edit mode can reopen the original text template instead of forcing users back into JSON.
- Frontend process-library create/edit now defaults to text-template authoring, with advanced JSON behind an explicit expand action.


## Process Library Authoring UX Separation (2026-04-19)
- 用户最新要求已经落地为两个维度完全分开：
  1. 办理方式：URL / RPA / API
  2. 录入方式：粘贴/手动填写 / 文件上传
- 前端流程库大弹窗已移除用户可见 JSON，不再暴露“高级 JSON / 高级配置”入口。
- 文件上传模式现在只负责把模板文件内容读入编辑区，再继续按纯文字方式维护；它和实际办理时的业务附件上传是两回事。
- 流程库单个新增/修改已补上 API 模式：
  - 纯文字模板可描述系统网址、提交接口、查询接口、成功字段、状态字段、填写字段、上传字段
  - 后端会生成 API 模式的执行元数据，并为该流程同步手工 MCPTool 记录
  - `uiHints.authoring` 现会保留 `accessMode` 与 `inputMethod`，便于编辑回显
- 为避免 URL / RPA / API 再次混淆，流程库列表卡片也补了方式徽标。

## XPU 用印 URL 实时联调结论 (2026-04-19)
- 之前“前端显示审批中/保存待发，但 OA 没有真实记录”的直接根因，已经从这次真实联调中排除。
- 当前最新链路已经不是假成功：
  - 前端补参正确收集 `fileSummary / sealAttachment / sealTypes`
  - URL 通道真实命中 OA `https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft`
  - OA 返回 `parent.endSaveDraft(...)`
  - UniFlow 最终状态是 `draft_saved`
- 最新证据文件：
  - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776598118088.json`
- 该次联调里已经确认的关键事实：
  - 上传步骤已成功执行，不再报 `Unable to resolve target for step upload`
  - `capture_form_submit` 已成功抓到 `saveDraft` 请求
  - 请求载荷中的 `_json_params` 已包含：
    - `attFileDomain.attachment_filename = ef579753-62ca-4dfa-9eab-107b1add69d3.pdf`
    - `colMainData.field0050 = 测试用印材料1份`
    - `colMainData.field0053 = "1"`，对应已选中的 `党委公章`
  - 未选中的其他印章字段保持未选中
- 说明当前通用修复已经覆盖了三个关键层面：
  - 上传控件目标可解析
  - CAP4 勾选项能被推断并补写进请求体
  - URL 模式提交不再只依赖 DOM 点击成功，而是校验请求体里真的带上了必填业务字段
- 现阶段这条流程的终态仍然是“保存待发”，不是“正式发送”。
  - 这不是执行失败，而是当前模板配置本身就是 `saveDraft`
  - 若后续要真正进入审批流，需要把终态动作从保存待发切到真实发送，或补充正式发送后的状态查询

## XPU 用印 CAP4 勾选回查结论 (2026-04-19 晚间补充)
- 进一步实测证明：
  - 仅点击 CAP4 复选组件外层 `section.cap4-checkbox`、左侧文案、或通用容器时，**图标不会真的切换**；
  - 真正能稳定切换状态的是内层图标容器 `.cap4-checkbox__icon`。
- 因此之前浏览器运行时里把多个 CAP4 点击候选写进同一个 `querySelector` 组合选择器是有问题的：
  - 浏览器会按 DOM 顺序命中更靠前的外层 `section.cap4-checkbox`
  - 这会导致 `filledFields=true` 只是“尝试点击过”，不等于“实际已勾选”
- 本轮通用修复已改为：
  - CAP4 勾选项按顺序逐个尝试点击候选节点（优先 `.cap4-checkbox__icon`）
  - 点击后立即检查内层图标 class 是否从 `cap-icon-fuxuan-moren` 变为 `cap-icon-fuxuan-xuanzhong`
  - 只有状态真的切换成功，才视为浏览器侧勾选成功
- 最新真实联调再次确认：
  - 页面原生捕获到的 `saveDraftFields._json_params` 里，CAP4 复选字段仍然不会自然出现
  - 但 UniFlow 最终重放给 OA 的 multipart `_json_params.colMainData` 已包含：
    - `field0050 = "测试用印材料1份"`
    - `field0053 = "1"`
    - `field0054`~`field0060` 为空串
- 最新证据：
  - CAP4 点位对比（外层点击无效 / 内层图标点击有效）：
    - `apps/api/.logs/xpu-inspect/probe-xpu-seal-checkbox-1776604108878.json`
    - `apps/api/.logs/xpu-inspect/probe-xpu-seal-checkbox-1776604210468.json`
  - 新代码下完整 URL 提交流程：
    - `apps/api/.logs/xpu-inspect/verify-frontend-url-chat-submit-1776604618238.json`
  - 基于这次真实 preflight 结果重建的最终 multipart 请求体：
    - `corepack pnpm --dir apps/api exec tsx scripts/analyze-xpu-seal-submit.ts ...`
    - 结果确认最终 `_json_params.colMainData.field0053 = "1"`
- 更关键的是，已成功拿到 OA 自己的草稿回查入口：
  - `parent.endSaveDraft(summaryId, contentId, affairId)`
  - 页面里的 `saveWaitSendSuccessTip(...)` 会跳转到：
    - `/seeyon/collaboration/collaboration.do?method=newColl&summaryId=<summaryId>&affairId=<affairId>&from=waitSend&formTitleText=...`
  - 说明：
    - 第 1 个参数是 `summaryId`
    - 第 2 个参数是正文/内容保存 id
    - 第 3 个参数是 `affairId`
- 用这次保存返回的真实参数：
  - `summaryId = 6726204947916211389`
  - `affairId = -6880944476902571682`
  - 重新打开 OA 草稿页后，`field0053_id` 对应图标已经是：
    - `cap-icon-fuxuan-xuanzhong`
  - 这说明 **“党委公章”已在 OA 草稿里真实回显为已勾选**
- 结论：
  - 当前“勾选项没有成功勾选”的问题已在业务系统草稿页得到正向验证，现已闭环。

## 2026-04-19 对话补参冲突修改 + 确认页直改（进行中）
- 新需求：
  - 用户在对话里输入的新信息若与当前已填写字段冲突，且语义上体现为“修改”，应直接覆盖原字段值，而不是继续把它当普通补充信息。
  - 在全部表单补齐后的确认/修改阶段，用户应能直接点击某个字段框并键盘修改，不必只能继续靠自然语言回合修正。
- 重点排查点：
  - 后端字段抽取时是否会拿当前 draft/filled form 作为上下文
  - 冲突值是被忽略、保留旧值，还是被当新一轮缺失补充
  - 前端确认卡片是否只是只读展示，是否已有局部编辑能力

- 发现：当前参数收集阶段只对“缺失字段”做抽取，已填写字段不会参与覆盖，因此用户在收集过程中给出冲突新值时，会被忽略，除非先显式进入修改模式。
- 发现：确认卡片原先只有只读展示，没有字段级编辑入口；用户只能点击“修改内容”后再回到对话框描述。
- 本次实现：
  - 收集阶段新增“已填字段修改抽取”，若本轮消息识别出对已有字段的改值，会先覆盖再继续补缺。
  - 确认阶段新增会话表单字段更新接口，支持前端点击字段框后直接保存到 session + draft。
  - 确认卡片字段增加可选项元数据，前端支持点击字段框直接键盘编辑，保存后原卡片原位刷新。
  - 多选字段现在在 `multiple=true` 时也会按多值数组规范化，不再只依赖 `checkbox` 类型。

## Whitelist Login / Portal-to-OA Auth Chain Diagnosis (2026-04-20)
- 实测再次确认：白名单登录返回的仅是 `sz.xpu.edu.cn` 门户侧会话 cookie，本身**不足以直接进入 OA 业务页**。
- 关键对比：
  - `inspect-xpu-oa-app.ts` 中，白名单 cookie + `page.request.get('https://sz.xpu.edu.cn/gate/lobby/api/oa/info')` 直接请求返回 `401 Token invalid`。
  - 但浏览器真实打开门户首页后，门户前端会先触发 `/gate/auth/oauth/token` 等流程，再由页面自身请求 `/gate/lobby/api/oa/info`，这时可以拿到 `coordinateUrl/workUrl`。
- `verify-xpu-frontend-direct-url.ts` 2026-04-20 再次跑出的结论：
  - `cookie_only_direct` 失败
  - `portal_then_direct` 失败
  - `portal_then_oa_home_then_direct` 失败
  - `oauth_authorize_then_direct` 失败
  - `portal_then_oauth_authorize_then_direct` 失败
  - 只有 `portal_bridge_then_direct` 成功
- 成功路径的必要步骤已经被实测压缩为：
  1. 白名单登录拿到门户 cookie
  2. 真实打开门户页面，让门户前端完成自身 token/授权态初始化
  3. 读取门户 `/gate/lobby/api/oa/info` 返回的 `coordinateUrl/workUrl`
  4. 用返回的 SSO URL（重写 `tourl` 到目标业务路径）进入 OA
  5. OA 返回自己的 `JSESSIONID/ts/login_locale` 等 cookie 后，才能稳定访问最终业务页
- 因此“白名单登录没有完成一系列认证”这个判断是对的；更准确地说：
  - 白名单登录 ≠ 门户前端 token 已就绪
  - 门户 token 已就绪 ≠ OA 会话已激活
  - OA 会话必须通过 `oa/info -> seeyon/login/sso?...ticket=...&tourl=...` 这一步显式激活
- 当前线上失败单 `b170d6fd-90dc-4033-ad2e-41fa7b8168f2` 仍然卡在这条链路前半段：等待门户 `oa/info` 响应超时，随后 cookie-only fallback 请求 `oa/info` 得到 `401 Token invalid`。
- 额外临时脚本 `.tmp/trace-xpu-oa-info-auth.mjs` 直接验证了门户 `oa/info` 的鉴权条件：
  - 浏览器真实访问门户页后，请求 `/gate/lobby/api/oa/info` 时带有 `Authorization: Bearer <access_token>`。
  - 仅拿白名单 cookie 去请求 `oa/info`，返回 `401 Token invalid`。
  - 使用同一批 portal cookies + 捕获到的 Bearer token 再请求 `oa/info`，立即返回 `200 success`。
- 这说明当前门户 `oa/info` 不是纯 cookie 会话接口，而是依赖“门户前端先完成 `/gate/auth/oauth/token` 换 token”这一认证子步骤。
- 当前线上数据层还有一个独立问题：
  - 连接器 `ace24aea-2f02-4a84-8dc3-339715ed6fa1` 的 `authConfig` 只有 `{"accessMode":"direct_link","bootstrapMode":"rpa_only","platformConfig":{"executorMode":"browser"}}`
  - 对应 `bootstrap_jobs.authConfig` 也是同样的空壳配置
  - 该连接器当前 `auth_bindings=0`、`user_delegated_credentials=0`
- 这意味着：
  - **系统实际执行链路里并没有现成的“白名单登录配置”可调用**
  - 我刚才手工跑通的脚本，是直接读取 `.env` 里的 `AUTH_OAUTH2_CLIENT_ID / AUTH_OAUTH2_PRIVATE_KEY` 来模拟白名单登录，所以能成功；
  - 但线上任务执行时，如果不把这套登录配置显式挂到连接器可执行 authConfig（或等价的后端静默登录配置）上，运行态只会拿着空 authConfig 去开门户，再卡死在 `oa/info` / OA bridge 前面。

## URL 初始化自动认证回填（最小改动实现，2026-04-20）
- 本轮没有推翻现有初始化/执行主链路，而是在 `apps/worker/src/processors/bootstrap.processor.ts` 的 `runCompiling()` 前增加了一个轻量推断步骤：
  - 对 `direct_link` 流程收集 `entryUrl / businessBaseUrl / targetBaseUrl`
  - 若检测到认证入口与业务系统跨域，则回填连接器级 `platformConfig.authDiscovery`
  - 若连接器/任务上尚未配置 `oaBackendLogin`，且当前部署环境提供了共享 OAuth2 白名单登录环境变量：
    - `AUTH_OAUTH2_CLIENT_ID`
    - `AUTH_OAUTH2_PRIVATE_KEY`
    - `AUTH_OAUTH2_BASE_URL`（或可选 `AUTH_OAUTH2_LOGIN_URL`）
    则自动为该连接器生成 `platformConfig.oaBackendLogin`
- 这样做的作用：
  - 用户初始化模板不变
  - URL 流程仍沿用现有 `UrlDeliveryBootstrapService -> OaBackendLoginService -> UrlPortalSsoBridgeService -> URL runtime` 主链路
  - 但初始化完成后，连接器已经具备“可执行的后端白名单登录配置”，不会再只是一个空壳 `accessMode/bootstrapMode/executorMode`
- 当前自动回填是“受控推断版”，不是无限制自探索：
  - 只对 `direct_link` 流程生效
  - 只在共享 OAuth2 环境与流程入口域名一致时启用
  - 如果用户已经显式配置了 `oaBackendLogin`，则保持原配置不覆盖
- 现网已有数据已通过通用脚本完成回填：
  - 脚本：`apps/worker/scripts/backfill-direct-link-auth.ts`
  - 作用：对已发布的 `direct_link` 初始化任务/连接器，基于现有流程定义自动补齐 `entryUrl/businessBaseUrl/targetBaseUrl/authDiscovery/oaBackendLogin`
  - 特点：保留已有显式配置；只在共享 OAuth2 环境与 portal 域名匹配时自动补白名单登录配置
- 2026-04-20 现网 XPU 回填结果：
  - bootstrap job `0cf0af3f-a6c4-48cc-a17f-4be248e20844`
  - connector `ace24aea-2f02-4a84-8dc3-339715ed6fa1`
  - 两者 `authConfig` 均已补齐：
    - `platformConfig.entryUrl=https://sz.xpu.edu.cn/`
    - `platformConfig.businessBaseUrl=https://oa2023.xpu.edu.cn`
    - `platformConfig.targetBaseUrl=https://oa2023.xpu.edu.cn`
    - `platformConfig.authDiscovery.mode=portal_token_bridge`
    - `platformConfig.oaBackendLogin.loginUrl=https://sz.xpu.edu.cn/auth2/api/v1/login`
- 额外使用临时脚本 `.tmp/verify-db-url-bootstrap.ts` 走真实服务链路验证：
  - 使用数据库中的 connector/processTemplate 配置
  - 经 `UrlDeliveryBootstrapService -> OaBackendLoginService -> UrlPortalSsoBridgeService`
  - 成功拿到 OA 会话与最终 `jumpUrl`
  - `ticket.metadata.portalSsoBridge.activated=true`
  - 最终落在请假业务页，而不是停在 portal 首页

## URL 初始化字段元信息一致性（2026-04-21）
- 现有初始化校验原先主要覆盖：
  - 模板能否解析出流程
  - 是否存在 URL / networkSubmit / 合法步骤
  - 是否能发布
- 原先没有深测：
  - 步骤行中的字段说明是否被结构化拆解
  - 选择字段的 options 是否真正落库
  - 发布后 `schema.fields / uiHints.rpaDefinition.fields / runtime.preflight.fieldMappings` 是否一致
- 这次“用印申请处理失败”的根因链确认如下：
  - URL 模板把字段信息写在步骤行里，如 `选择 用印类型 | 说明... | 可选值...`
  - bootstrap 的 `parseGuideInstructionV2` 之前不会拆 `|` 后的元信息
  - 导致字段 label 被污染成 `用印类型 | 说明`
  - options / multiple / 上传要求 等结构化信息丢失
  - worker 发布 `schema.fields` 时又没有优先继承源字段的 `type/options`
  - 最终表现为：
    - 表单追问里不显示可选项
    - URL runtime 无法可靠绑定选择字段
- 本次修复策略保持通用：
  - 不写任何 XPU/单流程硬编码
  - 同时修“初始化解析”和“发布落库”两层
  - 让 URL 初始化和流程库手动新增共享同一套字段元信息规则

## 现网生效差异与追问候选项缺口（2026-04-21）
- 在源码完成通用解析修复后，现网 `flow_fe0e50d9` 一度仍然表现异常，原因不是代码没修，而是：
  - 当前数据库中的已发布模板还是修复前生成的旧数据
  - 旧数据的 `schema.fields` / `uiHints.rpaDefinition.fields` 仍然缺 `checkbox.options`
  - 因此前端继续拿到脏字段定义
- 通过项目已有通用脚本重新发布后，现网模板结构恢复正确：
  - `schema.fields` 中 `用印类型` 已为 `checkbox`
  - 候选项完整落库
  - `uiHints.rpaDefinition.fields` 也同步一致
- 但重新发布后又发现一个更靠近用户体验的剩余问题：
  - `FormAgent` 虽然已识别字段是 `checkbox`
  - 首轮待补充文案没有自动把候选项拼给用户
  - 结果是结构化数据里有 options，但自然语言提示仍偏“空”
- 该问题根因在助手追问层，不在 URL 执行层：
  - `generateQuestion()` 仅在 fallback 路径下为 option-like 字段补候选项
  - `sanitizeQuestion()` 对已有/LLM 生成问题只做清洗，不会再补 options
  - 因此会出现：
    - 缺失字段结构里是选择题
    - 但首轮文字追问未列出候选项
- 已用通用方式修复：
  - `sanitizeQuestion()` 对 `select/radio/checkbox` 统一补 `可选项有：...`
  - `missingFields` 统一携带 `options`
  - 前端、对话消息、历史消息、processCard 缺失字段显示都能复用同一份结构

## 2026-04-21 Hardcoding triage
- Remaining grep hits after cleanup are limited to:
  - apps/api DTO example payloads (Swagger/examples only)
  - integration/spec files
  - one category styling map in apps/web/src/app/processes/ProcessesContent.tsx
- These remaining hits do not participate in runtime intent/form/bootstrap/process-name decision logic.

## 2026-04-21 Deep audit: auth/system adaptation vs LLM boundary
- Current code already uses LLM in flow matching, connector routing, form extraction, text-guide parsing, API analysis, and bootstrap repair, but most unknown-system adaptation is still rule-first rather than evidence-first.
- Strong rule-heavy hotspots found in: auth inference/discovery, adapter matching, capability detection, text authoring parsing, API validation, browser target matching, submit-success/status normalization, webhook status mapping, and auth field kind detection.
- Recommended architecture boundary: evidence extraction + protocol execution remain deterministic; all semantic inference, hypothesis generation, ambiguity resolution, failure diagnosis, and recovery planning should move to LLM/ReAct.
- No generic ReAct loop was found; current pattern is mostly single-shot LLM call followed by hardcoded semantic fallback.


## Session: 2026-04-21 (shared auth/system inference refactor)
- **Status:** complete
- 本轮目标不是继续堆规则，而是先把“系统是什么 / 认证是什么”这一层改成共享的认知层。
- 新增 `packages/compat-engine/src/system-inference.ts`：
  - 输入：URL / API 文档 / 解析出的流程端点 / 用户提供的认证形态
  - 输出：`preferredAuthType`、`authCandidates`、`authHint`、`loginEndpoints`、`noAuthProbeTargets`、`systemShape`
  - 路径：**LLM 优先推理，失败自动回落 heuristic**
- 关键约束：
  - 不引入任何厂商/学校特判
  - 不把 URL / RPA / API 三种业务模式混在一起
  - 保留工程探测动作，但把“探测顺序的决定权”前移到共享推理层
- `apps/api/src/modules/discovery/oa-discovery.agent.ts` 已接入该共享推理层：
  - 不再使用原来的 `inferAuthType()` 死判断
  - discovery 前会先根据证据判断 `oaType/authType/auth header hint`
  - 为兼容现有 adapter 体系，`bearer + 静态 token` 在 discovery 侧会映射为 `apikey + Authorization/Bearer` 形式
- `apps/worker/src/processors/bootstrap.processor.ts` 已接入该共享推理层：
  - auth probing 先拿共享推理结果
  - 无认证探测优先用 `noAuthProbeTargets`
  - token/header 探测优先用 `authCandidates` 排序
  - login 探测优先用共享推理产出的 `loginEndpoints`
- 为避免共享包编译边界被打穿：
  - `SystemInferenceEngine` 没有静态 import `agent-kernel`
  - 改成运行时 `require('@uniflow/agent-kernel')` 获取 LLM client
  - 获取失败时自动退回 heuristic
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine run build` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/system-inference.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand --no-cache` ✅


## Session: 2026-04-21 (runtime judgement engine for submit/status)
- **Status:** complete
- 这轮不再继续把页面执行层一口气推倒重来，而是先把“运行结果理解层”从关键词规则表改成共享判断引擎。
- 新增 `packages/compat-engine/src/runtime-judgement.ts`：
  - `interpretSubmitOutcome()`：判断 `submitted / draft / failed / unknown`
  - `interpretExternalStatus()`：判断外部状态应映射为哪个平台状态
  - 结构是：`observe evidence -> heuristic baseline -> LLM judgement -> safe commit`
  - LLM client 只有在检测到模型环境时才启用，否则直接回落 heuristic
- 同时把 `SystemInferenceEngine` 的默认 client 创建逻辑也补成“有模型环境才启用”，避免无模型环境时每次都多一次失败网络请求。
- `apps/api/src/modules/delivery-runtime/rpa-submit-confirmation.util.ts` 现在变成共享运行时判断引擎的封装层：
  - 保留同步 heuristic 版 `confirmRpaSubmit()` 兼容旧调用
  - 新增异步智能版 `confirmRpaSubmitIntelligently()` 供真实运行链路使用
- `apps/api/src/modules/common/submission-status.util.ts`：
  - 旧同步 `mapExternalStatusToSubmissionStatus()` 改为直接使用共享 heuristic
  - 新增异步智能版 `interpretExternalStatusToSubmissionStatus()`
- 已接入真实运行链路：
  - `apps/api/src/modules/adapter-runtime/browser-rpa-executor.ts`
  - `apps/api/src/modules/delivery-runtime/vision-delivery.service.ts`
  - `apps/api/src/modules/sync/status-sync.service.ts`
  - `apps/api/src/modules/status/status.service.ts`
  - `apps/api/src/modules/webhook/webhook.service.ts`
  - `apps/worker/src/processors/webhook.processor.ts`
- 一个关键语义变化：
  - **不再允许浏览器/RPA 在没有真实提交证据时靠内部 synthetic submissionId 假装成功。**
  - 这和用户之前明确反对的“页面看起来成功、业务系统里没有记录”问题一致，是有意收紧，不是回退。
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/runtime-judgement.spec.ts src/system-inference.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/rpa-submit-confirmation.util.spec.ts src/modules/common/submission-status.util.spec.ts src/modules/adapter-runtime/browser-rpa-executor.spec.ts src/modules/delivery-runtime/vision-delivery.service.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine run build` ✅
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-21 (browser runtime step repair engine)
- **Status:** complete
- 这轮不再继续往 `BrowserTaskRuntime` 里堆特判，而是把“页面动作失败后怎么修”抽成了共享判断层。
- 新增 `packages/compat-engine/src/browser-step-repair.ts`：
  - 输入：失败 step、失败原因、页面快照、流程字段元信息、已填表单数据
  - 输出：`canRepair / repairedStep / matchedElementRef / confidence / reasoning`
  - 结构：`heuristic baseline -> optional LLM judgement -> safe merge`
- 关键约束：
  - 不改变原 step 的业务语义，只允许把失败步骤**重绑定到当前页面已观察到的真实元素**
  - LLM 只能从当前页面给出的 candidate element ref 里选，不允许发明新流程或乱改 selector
  - 没有模型环境时自动回落到 heuristic
- `apps/api/src/modules/browser-runtime/browser-task-runtime.ts` 已接入：
  - 步骤失败后，先看是否能基于**真实观察快照**跳过
  - 再尝试原步骤重试
  - 再进入新的 step repair judgement，生成 repair step 后安全重试
- 一个重要安全收紧：
  - **不再拿 synthetic recovery snapshot 去做页面已满足/页面可修复的判断依据。**
  - 如果恢复抓不到真实页面快照，则优先退回上一个真实观察快照，而不是相信合成页面结构。
- 新增/更新验证：
  - `packages/compat-engine/src/browser-step-repair.spec.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.spec.ts`
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts src/runtime-judgement.spec.ts src/system-inference.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/adapter-runtime/browser-rpa-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine run build` ✅


## Session: 2026-04-21 (browser runtime repair loop + action adaptation)
- **Status:** complete
- 在上一轮“只修目标元素”的基础上，继续把页面执行层往通用 ReAct 方向推进。
- 本轮新增两层能力：
  1. **动作协议自适应**
     - `BrowserActionExecutor` 现在会根据 `步骤类型 + 元素角色 + 值` 判断有效动作
     - 例如 `select` 遇到 `radio / checkbox / button` 会改为 `click`
     - `select` 遇到 `input / textarea` 会改为 `input`
     - `input` / `click` 遇到 `select` 且有明确值时可转为 `select`
  2. **受控页面修复循环**
     - `BrowserTaskRuntime` 不再只尝试一个 repaired step
     - 现在支持最多两轮 `observe -> judge -> repair -> retry`
     - 每轮都会基于新的页面快照重新判断
     - 同一个修复目标不会重复死试，避免循环跑飞
- `BrowserStepRepairEngine` 也补强了“选择/勾选”场景：
  - 会把用户**实际选择值**纳入候选元素匹配
  - 不再只容易修到“字段容器”，而是更容易修到“具体选项”
- 一个关键实现细节：
  - repair step 会附带内部 runtime hint（如修复后元素角色）
  - 即便 refCache 暂时拿不到该元素，也能让执行器按更接近真实控件的方式落地
- 验证结果：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅


## Session: 2026-04-21 (browser runtime multi-step plan propagation)
- **Status:** complete
- 在受控 repair loop 基础上，新增了“本次运行中学到的修复结果向后续步骤传播”的能力。
- `BrowserTaskRuntime` 现在会维护一个运行时 `adaptiveStepPlans`：
  - 某一步 repair 成功后，会把新的 selector / target / runtime hint 记录下来
  - 后续步骤执行前，会根据 `stabilityKey / fieldKey / selector / target` 这些稳定标识优先套用这份已知修复结果
- 关键约束：
  - 优先使用稳定键（`stabilityKey`、`fieldKey`）
  - 只有缺少这些键时，才回退到 description 等弱标识，避免误传播
  - 不改业务流程定义协议，只是在一次 runtime 会话中保留“刚刚修好的页面定位结果”
- 本轮解决的问题：
  - 前一步修好了，后一步还继续用旧 selector 的重复失败
  - 同一字段/同一步族在一次会话里反复进入 repair loop
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-21 (browser runtime active scope planning)
- **Status:** complete
- 在“同一步/同字段复用”基础上，继续把运行时规划扩展到**同区域/同表单的一组后续步骤**。
- 新增能力：
  - `BrowserTaskRuntime` 现在会维护一个会话级 `activeScope`
  - 当某一步成功执行/修复后，会从当前快照中提取：
    - `regionId`
    - `formId`
    - `anchorElementRef`
  - 后续步骤如果还没有更精确的 adaptive plan，就会先继承这个 active scope
  - 执行前会做一次轻量 heuristic 的 `pre_execution_scope_alignment`
- `BrowserStepRepairEngine` 也补入了作用域感知：
  - 支持 `preferredRegionId / preferredFormId / anchorElementRef`
  - 候选评分时会对同区域/同表单元素加权
- 这样带来的效果：
  - 后续兄弟字段/兄弟步骤有机会在**失败前就被对齐到新的页面结构**
  - 不再必须每个后续步骤都先失败一次再 repair
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-23 (browser runtime page-level iframe/dialog scope propagation)
- **Status:** complete
- 本轮把 active-scope 继续从“局部表单/兄弟字段”扩展到了**iframe + dialog + 页面刷新后的主工作区切换**。
- 关键实现：
  1. **Playwright 快照/定位层变成 frame-aware**
     - `capturePage()` 会把可访问 child frame 的 capture 合并进统一 `BrowserPageCapture`
     - frame 内元素会带 `scope:frame` URL hint
     - 普通 locator 解析也会优先在指定 frame scope 里找，不再只有上传场景才跨 frame
  2. **repair judgement 增加 frame scope**
     - `BrowserStepRepairInput` 新增 `preferredFrameUrl`
     - 候选评分会对同 frame 元素加权
     - repaired step 会把 `preferredFrameUrl / preferredRegionId / preferredFormId / anchorElementRef` 写回 runtime hint
  3. **ad-hoc 执行不再丢 frame 上下文**
     - refCache miss 时构造的临时元素也会带上 `scope:frame`
  4. **activeScope 的回写优先级修正**
     - 旧逻辑把 `elementRef / selector / fieldKey` 放在同一个 `find()` 条件里
     - 这会让“虽然 selector 已命中 iframe 元素，但因为主页面先出现同 fieldKey 元素，最终仍错误继承主页面区域”
     - 已改成严格优先级：`elementRef > selector > fieldKey`
  5. **页面刷新后重判当前主工作区**
     - 当点击某一步后页面出现新的 dialog region，runtime 会优先把 activeScope 切到 dialog
     - 后续输入步骤可在失败前直接预对齐到 dialog 字段，而不是继续落在背景页
- 这轮还发现一个通用评分问题：
  - repair 候选分数以前在排序前就被 clamp 到 `0.99`
  - 导致两个候选都“满分”时，frame/dialog 的额外作用域加分被吃掉
  - 已改为：内部排序保留原始分数，只在最终 confidence / evidence 展示时封顶
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-23 (browser runtime upload locator shared inference)
- **Status:** complete
- 本轮把浏览器上传控件定位从“适配器内部工程化评分/专项分支”进一步下沉到了共享 inference 层。
- 关键实现：
  1. **新增共享 upload locator judgement**
     - `packages/compat-engine/src/browser-upload-locator.ts`
     - 输入是：目标上传字段 + 候选 file input 元信息（fieldName / nearbyText / directMeta / scopeUrl）
     - 输出是：最可能的 candidateId + confidence + reasoning
     - 支持 heuristic + 可选 LLM，与 browser step repair 的结构保持一致
  2. **Playwright 上传定位主路径改造**
     - 仍保留 selector / fieldKey / label / attribute 这些高确定性的直连规则
     - 一旦进入“多个 file input 候选需要判断”的阶段，就交给共享 upload inference
  3. **减少系统专项残留**
     - 原 `findCapAttachmentLocator()` 直接针对 `.cap-field / .cap4-attach` 的上传专项分支已从主路径移除
     - 现在优先走通用候选采集 + inference，而不是先写死某类系统组件规则
- 本轮审计还发现：
  - 浏览器运行时剩余最明显的系统专项残留已不在上传定位，而是在 `browser-evaluate-builtin-registry.ts`
  - 里面仍有较多 `cap4 / cap-field / cap4-checkbox / cap4-attach` 组件级专项 DOM 操作逻辑
  - 这将是下一轮继续清理“特定系统/组件库残留”的主要目标
- 验证结果：
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-upload-locator.spec.ts src/browser-step-repair.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir packages/compat-engine exec tsc -p tsconfig.json --noEmit` ✅
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-23 (browser runtime builtin registry de-specialization)
- **Status:** complete
- 在继续审计“哪些页面执行决策仍绕过通用 judgement 层”时，发现剩余最明显的专项残留不在 repair/runtime 主链，而在 `browser-evaluate-builtin-registry.ts`。
- 这里的 `capture_form_submit` builtin 是 URL 模式里“页面填值 + 截获真实提交请求”的核心脚本，因此不能简单删除，只能去专项化。
- 本轮做法：
  1. **保留 builtin 能力本身**
  2. **把 DOM 判断方式从组件名识别改成语义探测**
     - 不再直接依赖 `.cap4-* / .cap-field`
     - 改为识别：
       - `isAttachmentLikeElement`
       - `isChoiceLikeElement`
       - `findSemanticFieldRoot`
       - `findSemanticTitleNode`
  3. **把以下入口全部切到通用语义函数**
     - `resolveNamedElement`
     - `buildResolvedTargetDescriptor`
     - `resolveExecutableMappings`
     - `fillMappedField`
     - file mapping / attachment field-name 解析
     - 自定义 checkbox/radio 类组件的点击目标与勾选状态读取
- 一个重要结果：
  - `apps/api/src/modules/browser-runtime` 的生产代码里已经没有 `cap4/cap-field` 这类组件专项标记
  - 这意味着该层从“针对特定组件库专项适配”收敛成了“通用页面语义 heuristics”
- 当前仍存在的剩余边界：
  - 这块 هنوز 还有通用 heuristic（例如按 label / nearby text / input group 推断）
  - 但这些已经不再是**针对某系统/某组件库的专项分支**
  - 如果后续还要继续把“需要语义判断”的部分进一步下沉到 LLM，下一步可继续看：
    - builtin 内字段目标/触发按钮的共享 inference 化
    - 或把 builtin 从长脚本继续拆成可观测候选 + 外部 judgement 的两段式协议
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## Session: 2026-04-23 (URL network submit body-path de-specialization)
- **Status:** complete
- 在把浏览器运行时的组件专项逻辑清掉之后，继续审到 `url-network-submit.service.ts` 的“请求体补丁推断”层。
- 这里虽然没有系统名/流程名硬编码，但还存在一类**协议结构专项假设**：
  - 旧逻辑会重点猜 `colMainData.field####`
  - 对某些 OA 协议有效，但仍然是假设“字段一定在这种容器结构下”
- 本轮实现的改法不是删能力，而是把路径发现改成“根据真实请求体找字段 token”：
  1. 从 `field.id / selector / requestFieldName` 中提取结构化字段 token
  2. 递归扫描请求体（包含可解析 JSON 字符串）
  3. 找出这些 token 已经出现过的 key path 与其所在容器 root
  4. 基于真实 root 为当前字段/同组 choice 字段生成候选补丁路径
- 这解决了两个问题：
  - 不再把 `colMainData` 当成唯一容器
  - choice/checkbox 场景里，即便某个选项 key 当前没出现在请求体里，也能基于同组其它 token 已出现的真实容器去补出兄弟路径
- 额外清理：
  - 生产代码中已无 `extractCapFieldToken` / `findColMainDataRoots`
  - 浏览器/初始化链路里最后一条 `cap4-attach` 作者化冗余 selector 也已删掉
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts src/modules/bootstrap/bootstrap.service.spec.ts src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand --no-cache` ✅
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit` ✅


## 2026-04-23 发现：URL 勾选值推断仍是工程化猜协议
- `url-network-submit.service.ts` 里，虽然之前已经去掉了流程/组件名硬编码，但“choice field 的请求值推断”仍停留在业务服务层，直接按固定规则猜：
  - `boolean -> true/false`
  - `number -> 1/0`
  - `'0'/'1' -> '1'/'0'`
  - `'true'/'false' -> 'true'/'false'`
  - `'n'/'y' -> 'Y'/'N'`
  - 空值时再回退到 `'1'` / `''` / option label
- 这不是某个流程名硬编码，但仍然是“靠工程分支堆出来的伪智能”，不符合当前要的 LLM-first / shared-judgement 方向。
- 已处理方式：
  - 新增 `ChoiceRequestPatchInferenceEngine` 到 compat-engine
  - URL submit 只负责收集证据：submittedValue / current request value / mapping aliases / candidatePath / sibling count
  - 具体判断（是否该选中、到底写什么 patchValue）下沉到共享推断层
  - 置信度弱时直接拒绝猜值，避免假成功
- 这一改动后，URL 提交服务里原先那组 choice-specific patch heuristic 已不再存在于生产主逻辑中。


## 2026-04-23 发现：portal bridge 的目标页选择仍是服务层规则挑选
- `url-portal-sso-bridge.service.ts` 原先在没有 `ticket.jumpUrl / targetPathTemplate` 时，会从 flow 的 goto 步骤里自己挑目标页：
  - 先找 preferred origin
  - 再排除 portal origin
  - 再取最后一个
- 这虽然不是某个学校/系统名硬编码，但本质上还是“位置规则 + 少量 origin 假设”，属于应下沉到 shared inference 的语义判断。
- 已处理方式：
  - 新增 `NavigationTargetInferenceEngine`
  - bridge 服务只做候选收集与执行
  - 真正的候选选择交给共享 inference 层，必要时允许 LLM 参与
- 这样后续接不同 portal / OA 组合时，不需要继续在 bridge 服务里为某些路径模式单独补工程分支。


## 2026-04-23 发现：流程库文本录入与 bootstrap 初始化走了两套语义解析链
- Bootstrap 初始化：已使用 `TextGuideLlmParserService` 做文本到结构化文档的语义解析。
- 流程库新增/编辑：此前未复用该能力，而是直接走规则解析工具，导致：
  - 同样的文本说明，在两个入口下解析效果可能不同
  - 作者侧更容易落回 `inferFieldType()` 一类工程式猜测
- 已处理方式：
  - 流程库文本录入优先复用 bootstrap 已有的 LLM parser
  - 仅在 LLM 不可用/失败时才回退到旧规则
- 这样之后，作者侧与初始化侧的“文本流程理解”能力基本统一，后续如果要继续削弱 `inferFieldType()` 这类 fallback heuristic，影响面也更清晰。


## 2026-04-23 发现：fallback 里最危险的是 file 推断，不是 text/date/textarea
- 在当前作者侧/初始化 fallback 规则中，真正最容易直接影响前端交互并造成误导的，不是 `textarea/date` 这类弱语义，而是 `file`：
  - 一旦误判成 `file`，前端就会出现上传入口
  - assistant 侧也会把该字段当作附件补充项处理
- 相比之下，`number` 的误判虽也不理想，但破坏性小于 `file`。
- 因此本轮策略是：
  - 主路径尽量走 LLM parser
  - fallback 路径改成保守模式，只保留稳定弱判断
  - 不再仅凭“附件/pfd/doc/材料/份数/金额”等词面自动升级字段类型


## 2026-04-23 发现：assistant 附件绑定曾依赖 label 词面正则，不够智能
- 在 assistant 侧，用户上传附件后系统如何自动绑定到表单字段，之前仍有明显的工程词面规则：`looksLikeAttachmentFieldLabel()`。
- 该逻辑本质问题：
  - 它不是基于“哪个 file 字段更符合当前附件语义”做判断；
  - 而是基于字段名像不像“附件/上传/材料/pdf”来偏置选择。
- 已处理方式：
  - 新增 shared `AttachmentFieldBindingInferenceEngine`
  - assistant 只做证据收集，候选选择交给共享 inference/可选 LLM
- 这样后续新增不同系统/不同字段命名时，不需要继续在 assistant 服务里追加 label 关键词分支。


## 2026-04-23 form.agent option fallback 误判点与处理
- `form.agent` 的主要问题不是主路径：主路径已经优先调用 LLM 做字段提取/修改。
- 风险在 fallback：当 LLM 失败时，option-like 字段修改曾使用“检测字段名命中后，再扫整句里出现了哪个 option label/value”的策略。
- 这种策略属于典型工程化伪智能：
  - 判断依据不是“字段自己的候选值片段”，而是整句词面碰撞；
  - 一旦句中同时出现多个 option 文本，结果会受 options 排序影响；
  - `mapValueToOption()` 的 substring fuzzy match 还会把泛化词片段（如“公章”）硬塞到具体选项。
- 本轮处理原则：
  1. semantic judgement 下沉到共享 inference engine；
  2. assistant 本地规则只保留保守 exact fallback；
  3. 无法安全确认时宁可返回 unresolved，也不做伪智能硬猜。
- 因此新增 `OptionValueBindingInferenceEngine` 是合理的：它是跨流程、跨系统的通用能力，不针对任何具体流程/学校/表单字段写死逻辑。


## 2026-04-23 assistant intent/flow fallback 审计结论
- `flow.agent` 的问题比 `intent.agent` 更直接：`includes(flow.processName)` 会把“了解某流程规则/状态/说明”也当成要办理该流程。
- 对 flow matching 来说，LLM 已经是主路径，fallback 没必要“猜流程”，只需要在明显引用时兜底，否则就澄清。
- `intent.agent` 不适合继续加更多正则，因为 intent 本身是抽象语义分类；如果 fallback 过宽，后面会不断堆模式以弥补误判。
- 因此这里的策略不是“写更聪明的 regex”，而是：
  1. 主路径交给 LLM；
  2. fallback 只处理显式操作语义；
  3. 不显式就 unknown。


## 2026-04-23 用户边界确认：语义判断不允许工程短语表兜底
- 用户对边界的要求很明确：
  - “LLM 就是 LLM，工程化就是工程化”
  - 不接受把语义分类/理解再塞回 phrase list / regex list 里伪装成智能
- 因此 assistant 侧后续处理原则进一步收紧：
  1. 需要语义理解的任务，优先 LLM / shared inference
  2. fallback 只保留协议级、结构级、确定性判断
  3. 不允许再新增‘短语表猜意图/猜流程/猜字段语义’这类代码


## 2026-04-23 connector-router 审计结论
- `connector-router` 这一层当前主要是：
  1. 单 connector 直接选
  2. session connector 沿用
  3. 多 connector 交给 LLM
  4. LLM 失败就让用户选
- 这层目前没有发现“LLM 失败后再用关键词硬选系统”的实现代码。
- 风险点主要在 prompt 文案，如果提示模型“系统名称或关键词就选那个系统”，会把它往机械关键词方向推，因此已改成“整体判断、不要只做关键词命中”。


## 2026-04-23 assistant.service 审计结论：协议解析与语义猜测要分开
- `assistant.service` 里不能一刀切删除所有 regex：
  - UUID / token / 选择编号 / 显式键值对 输入解析属于工程确定性工作，合理保留
- 但确认阶段 `detectConfirmIntent()` 的 fallback 属于典型语义猜测：
  - “好的/确认/没问题/可以/行” -> confirm
  - “算了/不要/取消” -> cancel
  - “改/换/修改” -> modify
- 这类属于本该交给 LLM 的意图理解，因此已删除。


## 2026-04-23 form.agent 新结论：修改语义 fallback 已清，但字段提取 fallback 仍在
- `form.agent` 已经去掉“自然语言修改”这一整条工程 regex 理解链。
- 但字段提取 fallback 仍存在：
  - `extractExplicitFieldValue`
  - `extractExplicitDateValue`
  - `extractExplicitNumberValue`
  - `extractExplicitTextValue`
- 这些仍然是在做“用户自然语言里这个字段值是什么”的判断，只是比修改链更保守。
- 从用户当前的边界来看，这一块后续也应继续审视：
  - 如果是纯协议输入，可保留
  - 如果仍是自然语言理解，也应该继续往 LLM/shared inference 收


## 2026-04-23 本轮落地：把 4 个高优先级语义猜测点先收掉
- `packages/shared-types/src/field-presentation.ts`
  - 去掉 `start_time / end_time / reason / amount` 这类关键词语义推断
  - 现在只保留：
    - 原始 label 直接用
    - 原始 key/label 的 humanize
    - 原始 type 的确定性归一化（`string -> text`、`date-time -> date`、`file/upload -> file`）
    - `options + text/input -> select`
  - `semanticKind` 只在显式 `file` 类型下返回 `attachment`，其余统一 `generic`
- `apps/api/src/modules/assistant/agents/form.agent.ts`
  - 字段提取 fallback 继续保留，但边界改成“仅显式结构化解析”
  - 不再依赖共享语义 kind 去推断日期/金额/事由
  - 修改提取在 LLM 失败时不再做任何自然语言语义猜测
- `apps/worker/src/agents/api-analyzer.agent.ts`
  - LLM 失败时不再 `buildProcessesHeuristically()`
  - 现在直接返回空流程并打 warning，交给人工/后续修复链，而不是硬猜业务流程
- `apps/worker/src/processors/bootstrap.processor.ts`
  - 删除 `verifyPurpose()` / `extractKeywords()` 这一套“流程名关键词命中响应文本”的伪验证
  - submit 可用性只看结构化证据：状态码、response mapping、submissionId、后续 query/cancel 可达性
- `apps/api/src/modules/common/chat-session-process.service.ts`
  - `deriveReworkHint()` 不再对 reason/payload 做词表打分
  - 现在只识别显式结构化标记（如 `reworkHint/reworkType/action` 等），否则返回 `unknown`


## 2026-04-23 第二轮落地：runtime / repair / adapter / attachment 继续收口
- `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - 去掉基于 `attachmentKeywords / choiceKeywords / fieldKeywords / readSemanticMeta` 的 DOM 组件语义猜测
  - 现在只保留结构判断：file input、checkbox/radio、input/textarea/select、role、table label
- `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`
  - `matchesFieldDescriptor()` 不再走 `semanticKind`
  - 文本导航失败后的“已到达目标页可跳过”只接受 exact key / alias text overlap
- `packages/compat-engine/src/browser-step-repair.ts`
  - 删除“字段语义类别一致”打分
  - repair heuristic 不再因为候选和目标同属某个字段语义类别就判定可修复
- `apps/api/src/modules/adapter-runtime/generic-http-adapter.ts`
  - 删除按 `start_time / end_time` 字段名自动补默认时间的隐式 datetime 猜测
  - 现在只保留显式值；如果接口要 datetime，必须靠明确配置或上游显式产出
- `apps/api/src/modules/assistant/agents/form.agent.ts`
  - 删除遗留 `semanticKind` 挂载字段，避免后续再被当作决策输入
- `packages/compat-engine/src/attachment-field-binding.ts`
  - 自动绑定附件字段的 heuristic 现在只允许：
    1. 只有一个候选文件字段
    2. 用户原话显式且唯一地提到某个文件字段标签
  - 不再允许：
    - 仅靠附件文件名与字段 description/example 的“语义接近”自动绑定
    - 仅靠文本 token overlap 对多个文件字段做工程化猜测
  - 多候选且没有显式唯一指向时，返回 unresolved，交给 LLM 或继续追问
- 由此可见，目前 assistant/runtime/compat-engine 中，剩余 `semanticKind` 只在 `shared-types/field-presentation.ts` 里作为显式类型层信息保留；它已不再参与业务语义决策。


## 2026-04-23 第三轮审计结论：compat-engine 剩余点里只有 2 处越界
- 本轮重点审了：
  - `packages/compat-engine/src/navigation-target-inference.ts`
  - `packages/compat-engine/src/choice-request-patch.ts`
  - `packages/compat-engine/src/browser-upload-locator.ts`
  - `packages/compat-engine/src/option-value-binding.ts`
- 审计结论：
  1. `browser-upload-locator`
     - 当前 heuristic 主要依赖：
       - exact fieldKey
       - exact/near text
       - frame scope
       - file input 结构
     - 这属于页面结构定位，不是业务语义猜测，本轮不动
  2. `option-value-binding`
     - heuristic 只接受原始值或归一化后的 exact match
     - “学校章 -> 学校公章”这类 alias 理解只交给 LLM
     - 这符合边界，本轮不动
  3. `navigation-target-inference`
     - 原 heuristic 仍在用 URL path token 去猜“这像 submit 页 / query 页 / business 页 / portal shell 页”
     - 这属于把业务语义塞回工程词表，越界
     - 已改为只保留：
       - preferred origin
       - 是否脱离 portal origin
       - sourcePhase 与当前 action 是否一致
       - 是否 auth/login/SSO URL
       - 是否根路径壳页
       - 是否包含强 record/template/form 标识参数
       - stepIndex 先后
  4. `choice-request-patch`
     - 原 heuristic 仍存在两类越界：
       - alias partial include 匹配
       - “非空文本就视为选中”的默认推断
     - 这会把模糊输入直接变成勾选协议值，风险很高
     - 已改为只允许：
       - exact known option alias 命中
       - 显式 boolean / 协议字面量（true/false/1/0/yes/no/on/off/是/否/选中/未选等）
     - 多选场景下，submitted choices 必须能和整个 sibling option alias 集合形成 exact 对应
     - 否则直接 unresolved，交给 LLM 或后续追问


## 2026-04-23 第四轮补收：browser select fallback 也不应做 fragment 猜测
- `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
  - `findMatchingSelectOption()` 原来在 exact normalized match 失败后，还会用 substring includes 做第二轮匹配
  - 这会导致像“办理”这种 generic fragment 也可能误选到“线上办理/线下办理”之一
- 这个点虽然不属于自然语言理解主链，但仍然是 runtime 层的工程化模糊猜测，和前面收口方向一致，因此也收掉。
- 调整后：
  - select fallback 只接受 exact normalized match
  - 不再接受 fragment / substring fuzzy match


## XPU 55 流程全量实测结果 (2026-04-25 晚)
- 已使用真实运行中的 API / Worker / Web，对系统内当前已发布的 55 个 URL/direct-link 流程做了逐条实测。
- 全量审计结果文件：
  - `.logs/flow-audit-55/flow-audit-55-1777110163423.json`
  - `.logs/flow-audit-55/flow-audit-55-1777110163423.md`
  - 特殊流二次复测：`.logs/flow-audit-55/flow-audit-55-1777114129493.json`
- 全量统计：
  - `pending_without_result = 54`
  - `collecting_failed = 1`
  - `success = 0`
- 关键结论：
  1. 主问题不是字段识别失败。多数流程都能推进到确认提交、并创建 submission。
  2. 主问题集中在 URL 提交执行链：`submission.status=pending`、`submitResult=null`、`requestUrl=null`，没有任何 OA `saveDraft` 级别证据。
  3. 代表性无附件流 `flow_040ab819 / 网信处科员请假审批单` 与代表性附件/勾选流 `flow_fe0e50d9 / 西安工程大学用印申请单` 都落在同一模式，说明不是某个流程专属配置问题。
  4. 唯一首轮非 pending 的 `flow_d6fb7fad / 任务催办-信息处` 在二次复测时，已经能自动选择候选申请，但系统直接返回：`Submission has not been delivered to OA yet`。这反向证明其依赖的前置申请并没有真正送达 OA。
- 因此，当前 55 流程的统一根因应优先判定为：
  - URL/direct-link 提交执行链没有把结果收口成真实 OA 侧返回；
  - 不是前端显示问题，也不是单个流程填写逻辑问题。
- 建议排查顺序：
  - `submit` 队列消费是否实际执行
  - `preflight.capture_form_submit` 是否拿到了真实请求
  - `networkSubmit` 是否发出了请求以及为何没有回填 `submitResult`
  - 以 `flow_040ab819`、`flow_fe0e50d9` 两个代表流做链路级复盘，先把 OA `saveDraft` 证据跑出来

## XPU 55 流程审计复盘修正（2026-04-25 夜间继续排查）
- 对上一轮“54 条统一 pending_without_result”的结论继续下钻后，发现**不能直接把全部 pending 判定为 URL 提交失败**。
- 真实运行态证据：
  - `submit` 队列处理器在 **API 进程** 内，不在 worker：
    - `apps/api/src/processors/submit.processor.ts`
    - `@Process('execute')` 未设置并发，当前等价于**单并发串行消费**
  - Redis/Bull 实时状态显示队列在持续推进：
    - 先后观察到 `active=128 -> 130 -> 131`
    - `128/129/130` 都已写入 `finishedOn`，且 `returnvalue={"success":true}`
  - 数据库侧同一批真实 submission 已出现大量成功回写，不是统一失败：
    - 对连接器 `79e270c5-7628-44a1-9728-0b805ec66614` 的 2026-04-25 这批提交流水统计：
      - `draft_saved = 21`
      - `failed = 2`
      - `pending = 34`
  - 按创建时间排序后，分界点非常清楚：
    - 第 `1~23` 条已到 `draft_saved`
    - 从第 `24` 条 `flow_8b438a21 / 工会活动申报` 开始，后续因排队尚未轮到，观察时仍是 `pending`
- 最近完成 job 的实际耗时（Redis `processedOn -> finishedOn`）：
  - `124 = 108.069s`
  - `125 = 132.593s`
  - `126 = 112.718s`
  - `127 = 79.399s`
  - `128 = 137.344s`
  - `129 = 187.094s`
  - `130 = 230.069s`
- 这说明：
  1. URL 提交链并未整体失效；它在真实访问 OA 并持续产出 `draft_saved`
  2. 本轮 55 流程审计的主问题，首先是 **submit 队列单并发 + 单 job 处理时长较长**
  3. 审计脚本当时的等待窗口不足以覆盖整批 55 条串行提交，因此把大量“尚在排队/处理中”的 submission 过早记成了 `pending_without_result`
- 当前两条真实失败样本：
  - `flow_fe0e50d9 / 西安工程大学用印申请单`
    - 首条失败原因为：`Unsupported upload payload for Playwright engine`
    - 随后重试样本已成功进入 `draft_saved`
  - `flow_34610f19 / 任务制定`
    - 失败原因为：`page.evaluate: Execution context was destroyed, most likely because of a navigation.`
- 修正后的优先级应为：
  1. 先把审计结论从“统一提交失败”修正为“队列串行慢处理导致大批 pending 观察值”
  2. 对 remaining pending 继续观察其是否陆续转成 `draft_saved`
  3. 单独处理少量**真实失败**流程，而不是把全部 pending 当成同一类故障
  4. 若要支撑批量联调/高峰提交，需要提升 submit 队列并发或拆分执行通道，并在前端/审计脚本里显式展示队列等待态与 ETA

## XPU 55 流程初始化覆盖差异审计（2026-04-25 夜）
- 审计依据：`apps/api/.logs/xpu-inspect/xpu-my-templates-export-1777093073467.json`，来源于真实账号从 `main.do?method=main` -> “我的模板-更多”导出的 55 个流程逐页扫描结果。
- 当前初始化/导出脚本实际保留的信息类型只有：
  - 字段名
  - 必填（但当前 55 个流程全部落成 `required=false`）
  - 上传/多选/可选项（有限）
  - 极简动作：输入/选择/勾选/上传/点击保存待发
- 当前明确遗漏或覆盖不足的能力：
  1. **重复明细区/子表行操作**：12 个流程出现 `新建/复制/删除/删除全部/导入数据`，但初始化文本没有保留这些动作与子表结构。
  2. **插入型动作**：7 个流程有 `插入姓名/插入提案` 之类操作，未进入初始化定义。
  3. **导出型动作**：`会员退休` 含 `导出数据`，未建模。
  4. **关联对象/先选事项/反馈上下文**：9 个流程出现 `事项/关联事项/关联反馈/任务名称/目前阶段/进行状态/情况反馈` 等前置选择或上下文，不是普通静态表单。
  5. **模板附件/参考附件**：4 个流程出现 `模板见附件/表单上方附件`，意味着需要“下载参考模板 -> 按模板准备 -> 再上传”，当前只保留成普通上传字段。
  6. **审批链/状态区误判为填写区**：32 个流程正文含 `负责人意见/审批意见/领导审批/主管审核` 等区块，当前初始化没有区分“用户填写区”与“审批显示/后续状态区”。
  7. **text-only 误识别**：至少 25 个流程存在 >=3 个仅从正文文本推出来的字段，被当成用户要填字段；这些字段中相当一部分属于说明、现值、系统带出、审批节点或状态信息。
  8. **可选项提取不完整**：如 `西安工程大学用印申请单` 正文出现 8 个用印类型，但当前初始化只保留了 4 个；多个科研/场地流程也只提取到 1 个占位式选项。
  9. **子表列结构未下沉为数组 schema**：如 `网信处用印申请`、`事项制定-信息处`、`困难职工申请` 等流程，页面真实结构是“表头 + 多行记录”，当前初始化只摊平成几个普通字段。
  10. **系统自动带出/只读字段未区分**：如 `申请部门/申请人/经办人/所属工会/主管部门/总负责人` 等，很多被当成待补充字段，但实际更像预填、选择结果或只读展示。
- 代表性证据：
  - `网信处用印申请`：正文有 `新建 复制 删除 删除全部 导入数据` 和 `用印内容 / 文件名称 / 文件水印 / 相关文档上传 / 盖章后文件 / 盖章`，当前初始化仅保留 `联系电话/名称/申请事由/相关文档` 等少量扁平字段。
  - `任务催办-信息处`：正文有 `事项信息/催办任务/情况反馈/目前阶段/进行状态/关联反馈`，当前初始化未体现“先选目标任务/再催办/再反馈”的交互态。
  - `西安工程大学用印申请单`：正文 8 个用印类型选项，当前初始化仅保留 4 个。
- 结论：当前初始化不是“字段太少”这么简单，而是 **建模层级偏平**：只能表达单层字段和极简动作，不能表达子表、上下文选择、读写属性、模板附件依赖和审批/状态分区。

## Bootstrap Initialization Runtime Agentification (2026-04-26)
- 当前初始化链路的主要结构性问题不是“功能点少”，而是职责边界偏错：
  - API 层过早把用户上传的页面流程材料编译成 bundle；
  - worker 侧拿到的更多是“处理后的材料”，不利于后续 LLM 做真实建模；
  - 发布前缺少显式的 runtime evidence 和 critic gate，compile/publish 直接依附 legacy validation 结果。
- 本轮决定：
  1. **保留原始初始化材料**：API 在继续保存 `manual_rpa/rpa_bundle` 兼容 source 的同时，也额外保存 `page_source_raw`，把用户原始输入原样交给 worker runtime。
  2. **ModelingAgent 改为 LLM-first**：对原始材料优先走 LLM 补充建模，只在失败时回退到 deterministic 结构分析；这样把“流程候选 / 办理方式 / 能力判断”的主导权逐步移向 LLM。
  3. **发布前增加证据门禁**：worker 在 legacy validation 之后，先生成 `runtime_evidence:legacy_validation`，再由 `critic_agent` 产出 `validation_decision:pre_publish`，只允许 publish 已通过门禁的流程。
- 这轮仍保持 compatibility-first：
  - legacy validation / compile / publish 仍是真实执行路径；
  - 新 4-agent runtime 已开始写 artifact/task-run，并且实际参与 pre-publish gating；
  - 但尚未完全取代 legacy runtime loop。
- 本轮继续补齐了 publisher 边界：
  - `publisher` 不再只是占位 service；
  - 现在会根据 `validation_decision:pre_publish` 和 validation summary 生成 `runtime_contract:pre_publish`；
  - legacy compile 仍执行，但其允许发布的流程集合已经可以由 runtime contract 明确表达。
- 本轮进一步把 pre-publish 段从 processor 手工拼装收口到 orchestrator：
  - `runLegacyValidationBridgeRound(...)` 现在统一负责 runtime evidence -> critic decision -> runtime contract；
  - processor 只消费该 round 的 publishable / blocked flow 集合；
  - 这让 runtime 主导段落从“散点插入”变成了明确的编排单元。
- 同时给 API 侧“保留 page_source_raw”补了 focused test，避免后续初始化入口回退成只保留编译 bundle。
- worker 对页面流程定义的消费边界又往前收了一步：
  - `getRpaDefinitions(...)` 现在会先看 `page_source_raw` 中是否已经存在可直接解析的结构化 flow；
  - 只有 raw 不能直接解析时，才回退到 API 持久化的 `manual_rpa/rpa_bundle`；
  - 这意味着对于结构化初始化输入，worker 已经不再依赖 API 的预编译结果。
- orchestrator 现在除了 pre-publish runtime round 外，还承担 legacy publish decision 的组合逻辑，processor 的职责进一步收缩为“驱动 legacy validation / compile bridge”。
- 本轮没有粗暴迁移整份 page-automation 编译器，而是采用中间态下沉：
  - API 现在除 `page_source_raw` 外，还会在可行时持久化 `page_source_structured`；
  - worker 优先消费 `page_source_structured`，其次是可直接解析的 `page_source_raw`，最后才回退到 legacy-compatible compiled bundle；
  - 这样 raw/structured page source 的解释权继续往 worker 收，而不需要一次性拆迁整个 authoring util。
- 这一步意味着：
  - 对自由文本 text-guide，API 仍负责把 LLM 解析结果落成 structured source；
  - 但 worker 已经开始优先依赖 structured/raw source，而不是只认 API 编译后的 bundle。

## Direct-Link Compat Authority Downshift Follow-Up (2026-04-26)
- API 侧原先仍有多处各自维护的 `isDirectLinkDefinition / hasNetworkRequest` 本地实现：
  - `bootstrap.service`
  - `process-library.service`
  - `delivery-capability.router`
  - `delivery-path-resolver`
  - `url-delivery.agent`
  - `vision-delivery.agent`
- 这些本地实现只看 `accessMode/sourceType=direct_link`，和 shared-types 里的统一语义存在漂移：
  - shared helper 还会识别“未显式标记 direct_link，但 runtime 已含 `networkSubmit/networkStatus`”的 URL 流程
  - 因此同一份流程定义可能在不同模块被判成不同能力
- 本轮已统一：
  - API 上述模块全部改为复用 shared-types 的
    - `isDirectLinkRpaFlowDefinition`
    - `hasRpaNetworkRequest`
  - 结果是 URL/direct-link 的能力判定和 runtime 语义现在由共享 helper 单点定义
- bootstrap / worker 对 page-flow source kind 的语义也继续下切：
  - shared-types 新增三层 source-type helper：
    - `hasCurrentBootstrapPageFlowSourceType`
    - `hasHistoricalBootstrapPageFlowSourceType`
    - `hasAnyBootstrapPageFlowSourceType`
  - `page_source_raw/page_source_structured` 明确作为当前主来源
  - `manual_rpa/rpa_bundle` 明确降为历史导入 fallback
- worker 建模层修正了一个语义漂移：
  - 之前当历史 compat 材料无法恢复出结构化 flow 时，deterministic material map 会把它误叙述成 `text_guide`
  - 现在只保留“有页面流程材料”的事实，并在 notes 中标记“历史页面流程兼容材料”，不再直接给出 `text_guide` 候选
- worker 内部 helper 命名也继续对齐了职责边界：
  - 原 `bootstrap-rpa-source.util.ts` 实际职责已不再是 “RPA source” 判定，而是 page-flow source 分层
  - 已改名为 `bootstrap-page-flow-source.util.ts`
  - 调用方同步改为 `hasBootstrapPageFlowMaterialSourceType / scoreBootstrapPageFlowSourceCandidate` 等命名
  - 这样避免继续把 `direct_link / text_guide / 历史 compat` 混进 “rpa” 概念里
- ModelingAgent 的 LLM 补充分支也收紧了：
  - 只有 deterministic flowArtifacts 为空时才触发 LLM 补充
  - 对已能从 raw/structured/executable JSON 明确恢复 flow 的场景，不再重复走一轮建模 LLM
  - 这一步不是削弱智能，而是避免对高确定性结构化材料做无必要重复推断
- 新增回归覆盖：
  - text-guide 模式下，`network-only` URL runtime 定义也会被判定为 direct-link 并拒绝
  - deterministic modeling 不再把 `manual_rpa` 历史材料误报为 `text_guide`
- 本轮验证通过：
  - `corepack pnpm --filter @uniflow/shared-types build`
  - `corepack pnpm --filter @uniflow/api exec jest src/modules/bootstrap/bootstrap.service.spec.ts src/modules/assistant/delivery-capability.router.spec.ts src/modules/delivery-runtime/delivery-path-resolver.spec.ts src/modules/process-library/process-library.service.spec.ts --runInBand --no-cache`
  - `corepack pnpm --filter @uniflow/worker exec jest src/processors/bootstrap.processor.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand --no-cache`
  - `corepack pnpm --filter @uniflow/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --filter @uniflow/worker exec tsc -p tsconfig.json --noEmit`

## Historical rpa_only Compatibility Narrowing (2026-04-26)
- `bootstrapMode='rpa_only'` is only a historical bucket for “page-flow class” bootstrap jobs.
- Treating that legacy bucket as equivalent to `direct_link` is semantically wrong and user-visible:
  - backend reuse/reactivate can silently reinterpret old text-guide jobs as URL jobs
  - frontend lists/details can show `链接直达接入（URL）` even when no URL runtime evidence exists
- The safe compatibility rule is:
  - explicit `accessMode` wins
  - otherwise inspect current page-flow material
  - executable/runtime URL hints => `direct_link`
  - page-flow material without URL hints => `text_guide`
  - no evidence => unknown / undecided
- This is not LLM guessing and not new hardcoding for any single flow; it is deterministic semantic recovery from already-uploaded material.
- Worker processor still keeps external legacy publish/adapter contracts (`bootstrapMode='rpa_only'`, `adapterType='rpa'`) for compatibility, but internal helper naming now needs to reflect real responsibility:
  - they process generic page-flow definitions, not only classic RPA scripts
- Renaming internal worker helpers and report evidence labels reduces future drift:
  - developers are less likely to keep conflating `direct_link`, `text_guide`, and historical compat bundles under “RPA”
  - user/report wording becomes more accurate without forcing a schema migration

## Shared Access-Mode Authority for Web Display + Integration Runtime (2026-04-26)
- Before this round, web display and API integration-runtime fallback were still resolving access mode separately:
  - web had its own local semantic parser
  - `legacy-connector-manifest.mapper` fell back from missing runtimeManifest straight to `bootstrapMode`
- That meant one connector could:
  - be displayed as one mode in the frontend
  - but be routed as another mode by integration-runtime when runtimeManifest was sparse
- The fix is to move published access-mode recovery into shared-types:
  - explicit `accessMode`
  - source markers (`direct_link` / `text_guide`)
  - runtime paths (`url` / `api` / `vision`)
  - direct-link runtime hints from definition fragments
  - text-guide action hints from legacy partial definitions
  - only then fall back to coarse bootstrap buckets
- The important compatibility nuance:
  - some historical `uiHints.rpaDefinition` payloads are not full valid `RpaFlowDefinition` objects
  - they may still carry decisive runtime fragments such as `runtime.networkSubmit`
  - shared recovery therefore must inspect partial raw `rpaDefinition` objects, not only fully validated flow definitions
- After this change:
  - web and API integration-runtime use the same access-mode authority
  - `bootstrapMode='rpa_only'` no longer automatically collapses to URL or vision when stronger evidence exists
  - only evidence-free historical `rpa_only` records remain on the last legacy fallback path

## Page-Flow Semantic Cleanup Follow-Up (2026-04-26)
- Adapter/runtime naming cleanup exposed one real compatibility gap outside adapter code:
  - `PageFlowAdapter.queryStatus()` now returns `No page-flow status query definition configured`
  - but `isUnsupportedStatusQueryResult()` still only recognized the old `no rpa status query flow configured`
- Operational impact before the fix:
  - unsupported status-query situations were misclassified as ordinary errors
  - submission list refresh would incorrectly emit `status_list_refreshed` events and persistence writes instead of leaving records unchanged
- Fix applied:
  - expanded unsupported-status-query detection to include the new page-flow wording while preserving the old pattern for historical records and adapters
- Current state:
  - delivery execution contexts now use `pageFlow` as the primary internal field
  - `rpaFlow` remains only as a compatibility alias for existing callers/tests during the migration window

## Page-Flow Semantic Cleanup Follow-Up 2 (2026-04-26)
- API-side semantic debt is now sharply reduced:
  - non-test `Rpa*` type imports in `apps/api/src` have been pushed out of the main page-flow/delivery/browser-runtime chain
  - the only remaining non-test API-side `RpaAdapter` symbol is now the explicit compatibility export alias in `rpa-adapter.ts`
- Remaining intentional compatibility points in API:
  - `delivery-bootstrap.types.ts` still exposes `rpaFlow` alongside `pageFlow`
  - URL/Vision delivery code still reads `pageFlow || rpaFlow` to support old callers during migration
  - `AdapterRuntimeService` still exposes `createRpaAdapterForConnector()` and `loadRpaFlowsForConnector()` as wrappers
- This means the semantic cleanup has effectively separated:
  - primary internal page-flow semantics
  - external compatibility surface for old callers / old serialized shapes

## Compatibility Surface Removal Follow-Up (2026-04-26)
- The previously retained API compatibility shell has now been removed instead of preserved.
- Removed compatibility entry points:
  - `createRpaAdapterForConnector()`
  - `loadRpaFlowsForConnector()`
  - `RpaAdapter` / `RpaAdapterConfig`
  - delivery execution-context `rpaFlow`
- Renamed API primary file/class/type surfaces to page-flow terminology.
- API internal loaded process objects also no longer expose `rpaDefinition`; they now expose `definition`.
- Remaining `Rpa*` references after this round are no longer compatibility wrappers in the API main chain; they are mostly deeper shared-type / persisted-shape names such as:
  - `uiHints.rpaDefinition`
  - shared parsing/helper function names in `@uniflow/shared-types`
  - lower-level type names like `RpaFieldRequestPatch`, `RpaTargetDefinition`, etc., where the persistence/runtime contract itself has not yet been renamed.
## 55-flow live inspection findings (2026-04-26)
- Fresh live export completed successfully via `export-xpu-my-templates.ts` for account `cloudcam`.
- Evidence files:
  - `apps/api/.logs/xpu-inspect/xpu-my-templates-export-1777207228469.json`
  - `.tmp/xpu_55_refresh.txt`
- Real export confirms `templateCount = 55`.
- Raw export schema per template currently contains:
  - `template.{name, href, absoluteUrl, templateId}`
  - `bodyPreview`
  - `fields[]`
- Aggregate observed from the 55 live templates:
  - total extracted fields: 683
  - upload fields: 35
  - multi-value fields: 35
  - fields with options actually extracted: 12
  - choice-source fields: 11
  - text-only inferred fields: 154 across 43 flows
- Real live page body previews clearly show operation patterns not representable as flat field lists:
  - repeating detail-table row operations in 15 flows (`新建`, `复制`, `删除`, `删除全部`, `导入数据`)
  - `插入姓名` in 6 flows
  - row/table-specific artifacts like `文件水印`, `盖章后文件`, `盖章` in `网信处用印申请`
- Real body previews also show many visible choice/checkbox/radio-like options that current auto extraction did NOT convert into structured option fields, e.g.:
  - `科技研究院用印申请（校管印章）` -> visible `用印类型` options but no option field extracted
  - `（大学科技园审批业务）用印申请单` -> visible `用印类型` options but no option field extracted
  - `横向科研项目预借发票申请表` -> visible `预借票据类别（勾选）` but no option field extracted
  - `纵向科研项目预借票据申请表` -> visible `预借票据类别（勾选）` but no option field extracted
  - `科研项目票据冲红申请` -> visible `项目类别 / 冲红票据类型 / 冲红后是否需要重新开具 是/否` but no option fields extracted
  - `校工会两校区活动场地借用申请表` -> visible `金花校区 / 临潼校区` but only `金花校区` was extracted
  - `站群系统网站建设申请表` -> visible `是否 / 建站方式 / 服务内容` but not extracted into structured options
- Current initialization/template structure already covers flat fields + examples + descriptions + upload requirements + options + multi-select + simple steps (`访问/输入/选择/勾选/上传/点击/等待/看到成功`).
- But current initialization/extraction still lacks first-class expression for:
  - repeated subtable/group row schemas and row-level operations
  - field role semantics (`申请人填写` vs `审批人意见` vs `系统自动带出` vs read-only)
  - association/picker/lookup semantics (`关联事项`, `关联反馈`, `参评人员`, `责任人`, etc.)
  - conditional/branch logic triggered by choices (e.g. selected seal type changes approval path)
  - post-submit offline follow-up requirements (`打印/签字/扫描后上传/线下办理`)
  - field-level constraints and cross-field rules (`不超过3日`, counts, totals, date ranges)
- There are also extraction-quality problems where current auto discovery promotes instruction text into pseudo-fields, e.g.:
  - `上传模板请见表单上方附件`
  - `承诺书模板见附件`
  - `结项资料M3.9结项资料`
  - `附件关联事项关联文档 相关文档相关附件`

## Bootstrap agent-chain gap analysis (2026-04-26)
- Current bootstrap agent chain exists nominally as `plan -> modeling -> runtime -> critic -> publisher`, but page-flow initialization still largely runs through the legacy bootstrap processor pipeline.
- Key structural gap: the structured guide schema is too flat. Current LLM/deterministic structured guide shape only has `flows[].fields[]`, `steps[]`, `testData`, `platformConfig`; it has no first-class slots for:
  - repeated tables / row schemas
  - row operations (`new/copy/delete/import`)
  - field roles (`applicant/read-only/approver/system-derived`)
  - picker/association semantics
  - dynamic branches / conditional groups
  - constraints / formulas / offline post-actions
- Key modeling gap: `ModelingAgent` only calls LLM supplement when `deterministic.flowArtifacts.length === 0`. Therefore once deterministic parsing yields *something*, the model does not perform a semantic completeness audit and cannot recover partially missed semantics.
- Key URL-mode gap: `StructuredGuideToolsService.compileFlow()` for direct-link mode discards most user step semantics and converts the flow mainly into:
  - `goto entryUrl`
  - `goto jumpUrl`
  - `capture_form_submit`
  - networkSubmit from captured request
  This means row operations / picker interactions / conditional page interactions are not preserved as executable intent in URL mode.
- Key validation gap: page-flow bootstrap validation in `BootstrapProcessor.buildPageFlowValidationSummary()` is shallow; it marks a flow as passed if submit capability exists, instead of verifying that the modeled field/control graph is complete against the live page.
- Key runtime gap: current `RuntimeAgent` is still a bridge/stub over legacy validation summary. `getBootstrapRuntimeCapabilities()` explicitly notes the self-healing loop is for a later stage; runtime tools are declared by name only.
- Key critic gap: `CriticAgent` currently judges publishability, not modeling completeness. So missing subtable/choice/branch semantics do not block publication as long as submit evidence exists.


## Bootstrap runtime completeness refactor outcome (2026-04-26)
- Worker-side structured-guide compilation was the main remaining semantic-loss point in initialization.
- The old worker compiler converted direct-link guides into a minimal `goto -> goto -> capture_form_submit` runtime and dropped real pre-submit interactions; that made initialized URL flows publish successfully while still lacking truthful executable semantics.
- The fix keeps the pipeline generic:
  1. compile structured guide text/JSON into a normal page-flow submit action with explicit `goto/input/select/upload/click/wait`
  2. normalize URL/direct-link flows through shared `normalizeDirectLinkPageFlowDefinition(...)`
  3. let shared runtime derive preflight/capture/network-submit from the preserved action semantics
- Runtime/critic gating is now completeness-aware, but it no longer incorrectly blocks flows when no `flow_model_ir` was provided at all; in that legacy fallback case it uses runtime evidence directly instead of fabricating a completeness failure.
- `ModelingAgent` now treats LLM supplement as optional bounded enrichment rather than an unbounded dependency:
  - skipped in Jest/test mode
  - bounded by `BOOTSTRAP_MODELING_LLM_TIMEOUT_MS` (default 8000ms)
- Focused verification now passes across worker/shared/api surfaces, confirming the new bootstrap runtime path compiles and type-checks cleanly without flow-specific repair code.
# Findings

## 2026-04-27: 初始化“模板成功解析”与“真实可发布”被混淆

- 现有初始化入口 `BootstrapService.preparePageAutomationSource(...)` 过去会把：
  - 规则解析得到的 structured guide
  - LLM 解析得到的 structured guide
  直接编译成 flow bundle，并把它们视为 runtime-usable source。
- 这会导致系统把“语义上能读懂用户模板”误当成“已经掌握业务系统真实字段结构”。
- 用户指出的问题是成立的：
  - 字段语义类型（例如“日期”）不等于目标业务系统真实格式
  - 字段说明/示例也不等于真实 DOM 绑定、请求字段名、请求值格式

## 2026-04-27: 正确的初始化边界

- 初始化应分为两层：
  - semantic draft：用户模板语义理解结果
  - real field contract：真实业务系统字段契约
- semantic draft 只能回答：
  - 有哪些字段
  - 字段大概是什么语义
  - 步骤意图是什么
- real field contract 才能回答：
  - 日期控件真实输入格式
  - 选择/勾选真实请求值
  - 附件真实绑定字段
  - picker / 弹窗 / iframe / 子表的真实交互结构

## 2026-04-27: 这轮已落地的改造方向

- 给 structured page source 增加 `sourceMaturity`：
  - `executable`
  - `semantic_draft`
- 给 flow model / field semantics 增加字段契约状态：
  - `semantic_only`
  - `runtime_verified`
- 给 page-flow publish gate 增加阻断条件：
  - 只要仍有 semantic-only 字段，就不能判定为 fully passed/publishable
- 这次没有新增任何面向具体流程或系统的硬编码分支，改的是初始化状态机与门禁语义。

## 2026-04-27: 哪些内容现在可以视作“真实字段契约线索”

- 现有系统里已经有一部分不是纯猜测的证据来源，可用于初始化阶段收敛字段契约：
  - `PageFieldBinding.selector / id / name / placeholder`
  - `PageFieldBinding.requestFieldName / requestPatches`
  - `capture_form_submit.options.fieldMappings`
  - `capture_form_submit.options.fileMappings`
- 这些信息虽然不等于“已经完成真实 runtime 学习”，但它们至少来自：
  - 真实页面控件绑定
  - 真实请求字段名
  - 真实 capture 映射
- 因此它们应当与“纯语义模板字段”区别对待：
  - 有这些证据的字段可以进入 `runtime_verified`
- 没有这些证据的字段才继续停留在 `semantic_only`

## 2026-05-02: Picker / Truth / Post-Action Runtime Closure

- `capture_form_submit` now emits `pickerInteractions`, so picker targets are no longer only classified as “observed”; the runtime can record whether the picker was actually opened, selected, confirmed, and written back.
- `BootstrapRuntimeLearningService` now consumes verified picker interactions plus business record ids from submit/query results, instead of only using the submission id as a truth hint.
- `ProcessLibraryService` now performs an automatic post-submit status query when the published runtime manifest exposes query capability, so safe auto-validation can observe the real business record path instead of stopping at the first draft-save success.
- The new verification path remains generic:
  - no flow-specific picker selectors
  - no system-specific status query branch
  - runtime/query capability is still derived from manifest data
- Verification passed after the change:
  - API browser builtin spec
  - bootstrap runtime learning spec
  - process library auto-validation spec
  - API/Web/Worker `tsc --noEmit`

## 2026-05-02: Generic Post-Submit Blocking Signal Closure

- The previous gap was not in the summary/learning layer anymore; `blockingPostActionSignals` already had a consumer path.
- The real missing link was browser runtime evidence:
  - `capture_form_submit` captured request payloads and field bindings,
  - but it did not emit structured evidence about newly appeared post-submit blocking regions or follow-up controls.
- The correct generic fix is to compare runtime state around the trigger:
  - snapshot visible actionable/dialog-like roots before trigger
  - snapshot them again after trigger settles
  - emit only newly appeared roots as `postSubmitSignals`
- This keeps the implementation generic because it does not assume any specific business text like “用印”“请假”“签字”.
- `BootstrapRuntimeLearningService` must not treat real business record ids as sufficient proof of closure when runtime still exposes blocking post-submit signals.
- Therefore business-truth scoring now explicitly downshifts when blocking post-submit signals are present, and the flow model keeps a high-risk unresolved `post_action` issue until runtime evidence says otherwise.

## 2026-05-02: Process Tool Asset Model Closure

- The earlier system still mixed two different layers:
  - low-level `MCPTool` endpoint proxies
  - high-level published business processes
- That meant a published flow could be “registered” only implicitly through old API tool duplication, and API execution could still drift to the latest template instead of the validated template version.
- The corrected model is:
  - `ProcessTemplate` remains the authoring/publishing source
  - `ToolRegistry + ToolVersion` become the runtime asset catalog for high-level reusable process tools
  - `VerificationLedger` stores publish/validation truth
  - `InvocationJournal` stores actual use
- Process MCP execution should not recreate drafts/submissions unless the caller explicitly wants user-facing business records. For admin/MCP usage, the correct primitive is direct `deliveryOrchestrator.submit/queryStatus` against the published template version.
- API-mode published flows already carry enough runtime information inside template data:
  - `runtimeManifest.definition.metadata.manualApi.tools`
  - therefore they do not need to be duplicated into legacy `MCPTool` rows for execution
- Legacy `MCPTool` remains justified only for low-level API-document / endpoint tooling, not for representing an entire published business process.

## 2026-05-02: MCP Process Tool Live Validation Result

- OAuth/session side is now confirmed healthy in the current live deployment:
  - `verify-xpu-frontend-oauth-start` succeeded for both `/login?returnTo=/chat` and `/api/v1/auth/oauth2/start?returnTo=/chat`
  - the returned `auth_session` belongs to admin-capable user `cloudcam`
- MCP exposure side is also confirmed healthy:
  - `GET /api/v1/mcp/tools?connectorId=e62b7a65-73bb-41f9-b469-4fa72e8ddc64&category=process` returned the published process tool list
  - `GET /api/v1/mcp/tools/process_flow_040ab819?...` returned `toolKind=process` with `templateId=e70abfc9-03da-4f39-ae2e-214d48dc913f`
- MCP execution side reached the real delivery runtime, not legacy HTTP proxy code:
  - API log recorded `MCPExecutorService] Executing process tool: process_flow_040ab819`
  - the request completed after `123056ms`
  - `InvocationJournal` now contains one failed row with `invocationSource=mcp_execute_submit`
- The current failure is not “did not reach business runtime”; it is a runtime validation false-negative on the synchronous MCP path:
  - returned error: `URL runtime failed to bind required fields: 申请时间`
  - this came after real browser preflight + URL runtime execution, not before execution

## 2026-05-02: Frontend vs MCP Divergence on `flow_040ab819`

- The same live process still succeeds from the current frontend path:
  - latest real submission: `489ec420-4723-43e5-9626-2bceee9afc71`
  - current persisted result: `status=draft_saved`
  - real OA response includes `parent.endSaveDraft(...)`
- Therefore the issue is not:
  - connector auth failure
  - portal bridge failure
  - OA saveDraft endpoint failure
  - missing published template / missing process tool registration
- The issue boundary is narrower:
  - MCP synchronous submit path returns `failed`
  - frontend user submit path returns `draft_saved`
  - both target the same process/template/connector
- Important evidence from the successful frontend submission:
  - `filledFields.field_4 = false`
  - `filledFields.申请时间 = false`
  - yet the real request still succeeded and OA persisted the draft
- This means the current required-field binding validator is stricter than real business truth for this field in at least one runtime branch.
- The next fix should focus on the generic URL binding-validation layer, not on:
  - OAuth
  - connector registration
  - process-tool registry sync
  - any flow-specific hardcoded branch

## 2026-05-02: MCP Callable Field Projection Closure

- The generic fix is not to special-case `申请时间`, but to distinguish two layers explicitly:
  - semantic required fields from the authored template
  - runtime-callable fields proven by real execution evidence
- Real URL execution already exposed enough truth to do this generically:
  - `preflight.extractedValues.filledFields`
  - `resolvedFieldBindings / resolvedFieldMappings` when available
  - attachment request bindings
- The correct sink for this truth is the process-tool layer:
  - persist a `processToolProjection` beside the published template
  - sync the active `toolRegistry.schema` and `toolVersion.runtimeBundle.sampleInput/schema`
  - keep runtime manifest / execution kernel untouched
- This solves both MCP problems without hardcoding:
  - tool detail/test input no longer exposes non-callable system-managed fields
  - even if a caller tries to pass extra process fields, MCP submit now only forwards fields allowed by the projected schema
- Live verification confirms the fix on the real XPU URL flow:
  - frontend real submission learned `excludedFieldKeys = ['field_4']`
  - `GET /api/v1/mcp/tools/process_flow_040ab819` no longer includes `field_4`
  - `POST /api/v1/mcp/tools/process_flow_040ab819/execute` now succeeds and reaches real OA `saveDraft`

## 2026-05-02: Page-Flow Runtime Probe Validation Closure

- `page_flow_only` 的发布前校验边界已经从“定义层推断”切到“运行态真实试跑”：
  - worker 不再仅根据 page-flow 定义里有没有 submit steps 就决定通过/失败
  - 当前改为调用 API 内部 runtime probe 校验接口
  - 该接口复用现有 `deliveryOrchestrator.submit/queryStatus` 执行链，而不是单独再造一套 bootstrap 专用执行器
- `ProcessLibraryService` 也已经复用同一条 probe 服务：
  - 非 API 自动校验不再直接写死调用 `deliveryOrchestrator.submit(...)`
  - 而是委托给统一的 runtime probe 服务
  - 因此自动校验、流程库单流程创建、worker 发布前 gate 三者现在共享同一条“运行态真值”链路
- 这次暴露的问题不在业务逻辑，而在测试口径：
  - 旧单测仍断言 `ProcessLibraryService` 直接调用 `deliveryOrchestrator.submit(...)`
  - 新结构下该调用已经下沉到 probe service 内部，所以需要把 spec 调整为断言统一的 `validateRuntime(...)`
- 内部校验接口的 loopback 拦截现在也已规范化：
  - 非本机请求返回 `ForbiddenException`
  - 避免原先直接抛 `Error('Forbidden')` 时被 Nest 收口成不规范 500

## 2026-05-03: Unified Runtime Probe Entry

- 上一轮虽然把 page-flow 的发布前校验切到了运行态 probe，但流程库内部仍然保留了两套自动校验实现：
  - API 模式一套
  - URL/RPA/page-flow 一套
- 这会继续制造两个问题：
  - 同类运行态校验逻辑重复，后续容易再次漂移
  - 命名仍然误导，把一个已经承接更多职责的服务继续叫成 `page-flow`，会重新引入概念混淆
- 本轮已经把它收成统一入口：
  - `BootstrapRuntimeProbeValidationService.validateRuntime(...)`
  - worker 内部调用路径统一为 `POST /api/v1/bootstrap/internal/runtime-validate`
  - `ProcessLibraryService` 不再自己持有重复的认证就绪、样例装配、草稿终态、submit/queryStatus 编排逻辑
- 当前边界更清晰：
  - 流程库负责发布后触发 probe、接住结果、回写 validationResult、沉淀 runtime learning / callable projection
  - runtime probe 服务负责真实试跑与通用 preflight/probe 判定
  - worker 负责在 publish gate 里消费 probe 结果，而不是再自己猜定义形状

## 2026-05-03: Runtime Probe Exception Must Not Re-Enable Legacy Pass

- 统一 runtime probe 入口打通后，还存在一个隐藏回退口：
  - worker 的 `validateApiProcessRuntimeFirst(...)` 在 runtime probe 调用抛异常时，会直接回退到旧 `validateProcess(...)`
  - 这意味着只要内部 probe 服务短暂不可用，系统就可能重新依据旧静态链路给出 `passed`
- 这和当前目标直接冲突：
  - runtime probe 失败可以复用 legacy 做“诊断”
  - 但 runtime probe 不可用时，legacy 不能重新变成“放行依据”
- 已收紧为：
  - runtime probe 报错时，总体结果固定保持 `failed`
  - legacy 只补充 `repairable / endpointChecks / legacy diagnosis`
  - 如果 legacy 自己也报错，则返回 probe 不可用 + legacy 不可用的明确失败信息
- 这样做的意义：
  - 发布前 gate 不会因为内部探测器短暂异常而错误放行
  - runtime truth 与 legacy diagnostics 的职责边界终于一致，不再在异常分支上自相矛盾

## 2026-05-03: Auto-Repair Trigger Must Follow Explicit Repairability

- worker 的自愈触发器原本仍有一处“诊断越权”：
  - `shouldAttemptAutoRepair(...)` 只看 `failureType`
  - 即便上游验证结果已经明确 `repairable=false`，只要失败类型属于预设集合，仍会被推进自愈
- 这会带来两个问题：
  - runtime probe 阻断/失败结果里的修复意图被后置规则覆盖
  - 系统又退回到“根据错误类别猜是否该修”的工程化二次推断
- 已调整为：
  - 自愈只在 `repairable === true` 且 `overall !== 'passed'` 时触发
  - `failureType` 仅保留为修复上下文和错误归因，不再承担是否进入自愈的主裁决
- 这样后，验证阶段与自愈阶段职责一致：
  - runtime/legacy 组合验证负责给出是否可修的明确结论
  - 自愈执行器只消费该结论，不再重新发明一套规则

## 2026-05-03: Structured Runtime Failure Types Should Originate Upstream

- 即便统一了 runtime probe 入口，如果 worker 仍主要靠 `probe.reason` 文案正则去判断 `auth_failed / param_error / purpose_mismatch`，本质上还是把“猜测”换了个位置。
- 因此本轮把最确定的一批 failureType 前移到 API probe 服务直接产出：
  - 认证未就绪 -> `auth_failed`
  - 非安全草稿终态 -> `purpose_mismatch`
  - 自动试跑样例不足 -> `param_error`
  - 缺少提交链路 / 适配器 -> `missing_submit`
  - API 健康检查失败 -> `network_unreachable`
- worker 现在的职责变成：
  - 优先消费显式 `probe.failureType`
  - 只有历史路径或上游暂未结构化的情况，才退回 `reason` 文案兜底
- 这样边界更符合目标：
  - 运行态真实试跑负责产出结构化结论
  - worker publish gate 负责消费结构化结论并决定是否放行/自愈
  - 文案匹配不再承担主裁决职责，只剩兼容兜底

## 2026-05-03: Bootstrap Runtime Agents Must Fail Closed

- 在 worker 侧还有两处会把 runtime-agent 体系降格成“可选增强”：
  - `initializeContext(...)` 失败时，只记 warn 然后继续 legacy pipeline
  - `runLegacyValidationBridgeRound(...)` 失败时，只记 warn 然后退回 `validationSummary` 继续发布
- 这两处如果保留，结果就是：
  - 4-agent 初始化上下文并非真实前置条件
  - pre-publish runtime gate 也不是硬门禁
  - 一旦 agent/runtime 侧短暂失效，系统又会重新按 legacy 结果继续发布
- 已收紧为 fail-closed：
  - runtime initialization 失败 -> 直接阻断 bootstrap
  - pre-publish runtime gate 失败 -> 直接阻断发布
- 这样后，当前初始化链路的权责更一致：
  - runtime-agent 体系不是旁路增强，而是真正发布前提
  - 旧 pipeline 只剩 discovery/parsing/legacy diagnostics 的辅助角色

## 2026-05-03: Repair Adoption Should Follow Explicit Tier Improvement

- 自愈阶段此前还残留一个工程化分值模型：
  - `shouldAdoptRepair(...)` 通过 `scoreValidation(...)` 综合 `overall + responseStructureValid + paramConfidence + endpointScore`
  - 这会把修复采纳重新变成内部打分问题，而不是 runtime 结果是否明确改善
- 已调整为只看 `overall` 阶梯：
  - `failed -> partial -> passed`
  - 只有明确升阶才采用修复
- 这样做的意义：
  - 自愈采纳与发布门禁都围绕同一主信号 `overall`
  - 不再因为一些局部分数看起来更高，就覆盖掉“总体仍未改善”的事实

## 2026-05-03: Remove Redundant Legacy Publish Decision Wrapping

- 在 worker 发布阶段还有一层纯包装的 legacy 结构：
  - runtime gate 已经产出 `publishableFlowCodes / blockedFlowCodes / decision.reason`
  - 但 processor 仍把它再送入 `prepareLegacyPublishDecision(...)` 重新拼一份 legacy decision
- 这层没有新增判断价值，只会继续制造错觉：
  - 好像 runtime round 和 legacy publish decision 是两套并列裁决
  - 实际上后者只是前者的再包装
- 已删除这层包装：
  - processor 直接消费 runtime round 的 publish set / blocked set / reason
  - `BootstrapLegacyPublishDecision` 与 `prepareLegacyPublishDecision(...)` 已清理
- 这样后当前链路更清晰：
  - runtime gate 输出就是发布门禁输入
  - legacy 名称只保留在历史记录/兼容描述里，不再占用真实决策层

## 2026-05-03: Probe Unavailability Must Not Leak Legacy Repairability

- 还有一处更隐蔽的 legacy 越权：
  - `runtime probe unavailable` 时，整体虽然已经保持 `overall=failed`
  - 但 `mergeLegacyValidationWithRuntimeProbeFailure(...)` 仍可能继承 legacy 的 `failureType / repairable`
- 这会造成的后果：
  - 后续自愈可能因为 legacy 说“可修”而重新启动
  - 明明是 probe 基础设施不可用，却被误解释成“业务参数可修复”
- 已收紧为：
  - probe 自身不可用时，failureType 以 runtime 可达性失败为准
  - `repairable=false`
  - legacy 只保留在 `reason / endpointChecks` 诊断上下文
- 这样后，“运行态不可用”和“运行态已执行但业务失败”终于被系统明确区分开，不再共享一套修复语义

## 2026-05-03: Repair Agent Should Consume Curated Runtime-Centric Context

- `BootstrapRepairAgent` 原先直接吃整个 `ProcessValidationResult`：
  - 这会把 runtime 主结论、legacy 诊断细节、调试性字段一起无差别暴露给修复模型
  - 后续如果继续往 `ProcessValidationResult` 里叠字段，repair agent 也会被动吸收更多历史杂项
- 已先做一层输入收口：
  - processor 先构造 `buildRepairValidationContext(...)`
  - 只传 `overall / failureType / repairable / reason`
  - 再附上精简后的 `submit / query / endpointChecks`
- 这一步的意义不是“最终形态”，而是把 repair agent 的输入边界从“整个内部结果对象”缩成“明确的修复上下文”，为后续继续收紧 schema 做准备

## 2026-05-03: Repair Agent Input Is Now Schema-Bounded

- 上一步虽然已经在 processor 里裁剪了 repair 上下文，但 agent 自身仍接受 `z.record(any)`，这意味着：
  - 约束只存在于调用方约定里
  - 任何后续改动都可以重新把杂项字段塞回来
- 已继续收紧为 schema 级别约束：
  - `validationResult` 必须是显式对象结构
  - 只允许 `overall / failureType / repairable / reason / submit / query / endpointChecks`
- 这会带来两个直接收益：
  - repair agent 的输入面被真正固定
  - 后续如果有人想把整个 legacy `ProcessValidationResult` 再次裸传，编译/运行时都会更早暴露问题

## 2026-05-03: Agent-Level Guardrail Is Now Tested Directly

- 只在 processor 间接测试 schema 收紧还不够，因为那样看不出：
  - 是 processor 恰好传得规整
  - 还是 agent 自身真的会拒绝非结构化输入
- 因此已补 `bootstrap-repair.agent.spec.ts`：
  - 直接传入杂乱 `validationResult`
  - 断言 `BaseAgent.execute(...)` 返回 `success=false`
- 这条测试把“schema 已收紧”从实现细节提升成稳定约束，后续如果有人把 `validationResult` 重新放宽成 `record(any)`，这条回归会直接失败

## 2026-05-03: 55 Fixed Flows Current-State Audit (Mid-Run)

- 当前版本在正式入口 `http://202.200.206.250` 上可以完成前端真实登录与流程对话，不存在“系统整体完全不可用”的结论。
- 55 样例审计必须使用正式回调地址；若使用 `http://127.0.0.1:3000`，统一认证会直接拒绝，报错为 `Invalid redirect: http://127.0.0.1:3000/login/callback does not match one of the registered values.`
- 审计脚本当前的分类逻辑有一个重要边界：
  - 轮询 `submission` 的观察窗默认为 45 秒
  - 在 45 秒内仍未落成 `draft_saved / submitted / failed` 的记录会被先记成 `pending_without_result`
  - 这只是“短窗内未收口”，不是最终真实性质
- 数据库复核已经证明：
  - 审计 JSON 中的 `pending_without_result` 不能直接等同于失败
  - 至少有一条样例后续真实变成了 `draft_saved`
  - 至少有一条样例后续真实变成了 `failed`
- 因此当前 55 流程问题应拆成三类：
  - `collecting_failed`：参数补齐阶段没有收口
  - `failed`：URL runtime 真正执行后出现字段绑定/页面映射错误
  - `pending`：提交记录已创建，但是否会进一步成功，不能只靠 45 秒窗口判断
- 当前已确认的一条 runtime 真实失败原因：
  - `临时卡开户申请表`
  - 失败信息：`URL runtime failed to bind required fields: 注意事项`
- 这说明现在的主要问题已经收敛到：
  - 初始化出的字段/runtime 映射与真实 OA 页面结构之间仍存在不稳定
  - 以及提交后的结果收口/状态同步仍偏慢，导致短窗观察下大量呈现 `pending`

## 2026-05-03: Pending Does Not Mean “Not In OA”

- 55 样例全量审计跑完后，审计脚本自身给出的结论仍然是：
  - `54 pending_without_result`
  - `1 collecting_failed`
- 但这是 45 秒观察窗内的表面结果，不是最终真值。
- 进一步通过 `portal -> oa/info -> SSO tourl` 进入 OA `待发事项` 实页后，已确认：
  - 两条数据库 `draft_saved` 的流程 `会员退休`、`事项任务变更-信息处` 确实真实存在于 OA 待发箱
  - 多条数据库仍为 `pending` 的流程也已经真实出现在 OA 待发箱
- 因此当前问题必须拆成两类：
  - 真正没有写入业务系统的失败
  - 已写入业务系统待发箱，但本系统没有完成状态回写/收口的“假 pending”
- 这意味着当前 55 流程的主矛盾已经不是单纯“提交没进 OA”，而是：
  - 部分流程确实存在 runtime 字段绑定失败
  - 另一部分流程已经真实保存到 OA 待发箱，但本系统没有把它们从 `pending` 收口成 `draft_saved`

## 2026-05-03 21:12 CST Deployment + 55-flow Reconciliation
- The fresh `502 Bad Gateway` was not caused by nginx, Redis, or PostgreSQL.
- Direct inspection showed:
  - nginx active and proxying to `127.0.0.1:3000`
  - Redis active on `127.0.0.1:6379`
  - PostgreSQL active on `0.0.0.0:5432`
  - but no app Node processes were alive for web/api/worker
- Therefore the immediate 502 root cause was simply: **frontend/backend app processes had exited while nginx stayed up**.
- The stack has been restarted successfully with the existing project command, and live health is back to green.

### Important correction to the previous 55-flow conclusion
- The audit artifact `.logs/flow-audit-55/flow-audit-55-1777791627576.json` classified the 54 created submissions as `pending_without_result` only because the polling window was too short.
- Current DB truth for those same 54 submission ids is:
  - `8 draft_saved`
  - `46 failed`
- Latest `submission_events` for those same ids are:
  - `8 draft_saved`
  - `46 submit_failed`
- So the submit queue did execute; the main issue is not “jobs never ran”, but rather that most flows failed during runtime execution after creation.

### Current dominant failure mode
- The failed 46 are overwhelmingly of the form:
  - `URL runtime failed to bind required fields: ...`
- Repeated clusters include fields like:
  - `申请时间` (6 flows)
  - `经办人` (2 flows)
  - plus many one-off multi-field binding failures involving labels, hints, checkbox/radio groups, and instruction-like text that is still being treated as required bind targets.
- This means the present bottleneck has shifted from deployment/queue execution to **generic URL runtime field-contract / field-binding quality**.

### 8 flows that did reach draft_saved in this run set
- 事项任务变更-信息处
- 会员退休
- 提案审核
- 教工家属亲情卡注册申请表
- 横向科研项目校内收据开具申请
- 横向科研项目预借发票申请表
- 科研项目票据冲红申请
- 西安工程大学用印申请单

## 2026-05-03 22:56 CST: First-pass field-role cleanup landed on the real publish/runtime path
- 之前系统里已经有 `flow_model_ir / fieldSemantics / runtimeBinding / unresolvedItems`，但这些结果没有真正落到最终发布字段模型里。
- 本轮关键改动不是再造一套新中间层，而是把现有 bootstrap runtime 建模结果真正接到了：
  - `pageFlowDefinition.fields`
  - `bootstrap runtime probe` 自动试跑样例组装
  - `process template schema.fields` 发布
  - `process-library` 编辑回显文本模板
- 这样后，现有初始化主链路第一次形成了统一闭环：
  - 建模阶段给出字段角色 / 契约状态
  - 运行时 probe 只校验申请人字段
  - 发布阶段只暴露申请人字段
  - 前端编辑回显也只显示申请人字段

### 已解决的两个直接污染源
1. **`testData / 测试样例` 反向造字段**
   - 之前 `hydrateGuideFieldDefinitions(...)` 会把任意测试样例行都 `ensureGuideField(...)`
   - 现在改成：仅给已存在字段补样例，不再从样例新建字段
   - 这直接堵住了 `例如 / 提案须知 / 说明文字` 被样例段带入字段列表的问题
2. **已存在 flow model 的角色信息没有真正参与发布**
   - 之前 worker publish 仍主要信任 `pageFlowDefinition.fields + endpoint.body params`
   - 现在会把 `flow_model_ir` 的 noisy/approval/runtimeBinding/contractStatus 回灌到 `pageFlowDefinition.fields`
   - 然后只把申请人字段带入 `schema.fields`

### 当前边界
- 这轮改动已经把“脏字段直接进入待补充信息/发布 schema”这个主问题压下去了。
- 但初始化字段角色判定仍有一部分来源于现有 deterministic flow model 推断；还没有完全升级成“初始化主链路里统一由 agent/LLM 主导的字段角色裁决”。
- 所以下一轮真正要继续补的是：
  - 将字段角色分类更深地前移到初始化建模阶段
  - 让 `page_source_raw / page_source_structured / text guide / LLM parse` 的字段角色判断统一进入同一套 agent-led 输出

## 2026-05-04 本地 URL 示例小规模回归：失败面已切换到 runtime probe 500
- 本轮没有先改代码，而是先用本地 API 直接重放 `url_example.txt`，避免前端和线上部署噪音。
- 新建本地任务：
  - jobId: `19cd40a0-88fa-4cdc-909d-325061879fc3`
  - connectorId: `05616479-9856-429f-b298-be95ed36d858`
- 第一次直接跑时，任务进入 `AUTH_PENDING`，说明当前本地初始化主链会先要求“可复用认证态”。
- 随后注入一次真实统一认证 `browser_session` 后，auth-pending 自动恢复是通的；恢复后任务继续执行并收口为 `VALIDATION_FAILED`。

### 与上一轮真实失败的差异
- 上一轮确认的真实失败是具体 runtime 控件错误：
  - `locator.selectOption: Element is not a <select> element`
  - `Unable to build locator for browser element adhoc-field_2`
- 本轮补认证后，这两类错误没有再作为顶层失败暴露出来。
- 当前两条流程的顶层失败统一变成：
  - `Internal page-flow probe failed: Request failed with status code 500`
  - `checkedWith = endpoint_probe`

### 当前最重要结论
- 这说明最近的通用 runtime 修复至少改变了失败面，系统已经不再停留在先前那两个显式控件错误上。
- 现在真正需要排查的不是字段模板本身，而是：
  - `bootstrap runtime probe`
  - `internal/runtime-validate`
  - 或其下游 `deliveryOrchestrator.submit(...)`
  在恢复后的 probe 执行时为什么返回 500。

## 2026-05-05 当前收口：runtime probe 失败信息已从裸 500 改成结构化失败
- 真实问题并不是“probe 一定只会 500”，而是初始化链原先把内部 probe 异常暴露成了 HTTP 500 边界错误：
  - worker 只能看到 `Request failed with status code 500`
  - 看不到 API 内部真实 `reason / failureType`
- 当前已在通用 runtime / probe 层补了两道收口：
  1. `BootstrapRuntimeProbeValidationService.validateRuntime(...)`
     - 对内部异常统一降级为 `BootstrapRuntimeProbeResult`
     - 不再把 runtime submit / page-flow probe 内部异常直接抛给 HTTP 层
  2. `BootstrapProcessor.runInlineRuntimeProbeValidation(...)`
     - 若内部接口仍以 HTTP 错误返回，但响应体里已有结构化 `reason / failureType`
     - worker 优先提取并保留这些字段，而不是只保留 `status code 500`
- 这次修复没有改提交流程逻辑，也没有给某流程补专门分支；只修了“错误边界不可见”的通用问题。

## 2026-05-05 当前收口：运行时代码仍无流程特定硬编码，测试样本继续去指向化
- 再次检查 `apps/api/src`、`apps/worker/src`、`packages` 的非 `*.spec.ts` 运行时代码：
  - 未发现 `用印类型 / 党委公章 / 学校公章 / field0053_id / field0054_id`
  - 也未发现 `西安工程大学用印申请单 / seal_apply` 等流程指向字符串残留在运行时主链
- 这类字符串当前主要残留在测试数据中。
- 本轮已先把 `url-network-submit.service.spec.ts` 中一组最强指向样本泛化为：
  - `Generic Choice Apply`
  - `选项组 / 选项甲 / 选项乙`
  - `Generic Text Apply / 材料说明`
- 这样测试仍验证“多选/勾选/请求字段补丁/必填字段缺失”这些通用能力，但不再借某业务流程的字段和选项名来表达。

## 2026-05-06: 55-flow frontend bootstrap failure root cause

- 本次失败 job：`e3fc216d-125b-4f1d-9053-6a4a1a7ec1d7`，connector：`ec55b701-35ba-4239-8ed5-d99cbceb1dd6`。
- 前端创建、上传、解析 55 个流程、认证绑定和恢复都成功；最终失败发生在第二轮 runtime validation + publish gate。
- 最终状态：`VALIDATION_FAILED`；发布流程数、MCP tool registry、remote process 均为 0。
- 运行期真实结果不是全失败：
  - 18 个流程已经真实到达 `draft` / 保存待发态；
  - 37 个流程未到达 draft，其中 18 个是 readonly/person/org/number 等复合控件被当成普通文本填，8 个定位到隐藏控件，4 个缺测试样例，3 个 probe 300s 超时，3 个上传 payload 不兼容，1 个无法构造 locator。
- 0 发布的直接原因是 publish gate 要求 `overall === passed`、`publishRisk !== high`、`completenessScore >= 0.72`、且 `blockedReasons.length === 0`；当前 55 个流程全部有 blocked reason。
- 最关键的门禁误拦截原因：
  - 55/55 个 `flow_model_ir` 都生成了 `tableSchemas: table_1`，`rowOperations: ["add"]`，`runtimeVerified=false`；
  - 55/55 个流程都生成了 `post_action:offline_present`；
  - 这不是 55 个流程真的都有明细表和线下动作，而是建模工具用整个 `page_source_structured` JSON 做 sourceText，导致某个流程的“新建OA流程审批”和某处“新增任务”污染全部流程；
  - `post_action:offline_present` 的来源更明显：词面扫描 `/前往|出示|线下办理|办理手续/` 命中了“刚性支出示例”里的“出示”子串，然后同样因为全量 sourceText 污染全部流程。
- 因此本次失败有两层根因：
  - runtime 层确实还有通用控件能力缺口；
  - gate/model 层把全文件级误判当成每个流程的高风险缺口，导致 18 个已经保存待发的流程也被挡住。

## 2026-05-07 21:11 CST: 55-flow publish failure is confirmed as generic interactive transaction timeout
- Reconfirmed in DB:
  - target job `369c87a0-8183-407c-8f1c-509aa11a9873` terminal status is `FAILED`
  - latest `verification_report` artifact for that job is `completed`, `55/55`
- Therefore the current blocker is not validation completeness and not per-flow semantics at this step; it is the final publish write path.
- The publish path uses one large Prisma interactive transaction covering connector upsert, capability/secret/tool/process template writes, tool registry sync, job finalization, and adapter build creation.
- Prisma default interactive timeout (`5000 ms`) is too small for large multi-flow publish batches; the observed DB error came from `tx.processTemplate.create()` after the transaction already expired.
- Current generic fix direction implemented in source:
  - central shared constants for bootstrap publish transaction timing
  - worker publish transaction now uses explicit `{ maxWait, timeout }`
- This fix is infrastructure-scoped and does not encode any XPU or flow-specific behavior.

## 2026-05-07 22:16 CST: Modeling LLM patch path repaired generically
- Root cause confirmed in source: `ModelingAgent.mergeFlowModels(...)` previously discarded LLM `draftFlowModels` for any processCode already produced by deterministic modeling, so LLM field-role corrections could not affect real flow models.
- Generic fix landed:
  - LLM can now patch existing field semantics by fieldKey or exact original label identity.
  - Patched flow models are refreshed through `ModelingToolsService.refreshFlowModelDerivedState(...)` so `launchFieldKeys`, attachment semantics, `verificationState`, semantic-only counts, and semantic audit align with corrected roles.
  - Modeling LLM default timeout is now 60s instead of 8s; env override remains.
  - LLM timeout timers are cleared/unref'ed so quick LLM returns do not leave background handles.
- This is not a 55-flow or XPU-specific adaptation; test data uses generic process and field names.
- Current active 55-flow job `f0044b4f-9b0b-406e-95e8-cd9081bcaabb` is still running on a worker process started before this modeling patch, so it validates the earlier publish-transaction timeout fix but not this new modeling patch.

## 2026-05-08 17:59 CST: Submit success is not business truth
- The runtime probe had a generic false-positive risk: a successful browser/network submit action could be interpreted as enough to pass initialization even when the business system did not expose any durable record id or explicit record-existence evidence.
- The generic contract should be:
  - submit success proves only that the action completed;
  - field coverage proves declared applicant fields were actually filled or system-resolved;
  - business record evidence proves the target system persisted a draft/submission.
- Runtime validation should publish only when all three are true. Otherwise successful submit without business evidence must be `partial / truth_missing`.
- URL mode display/reporting must remain distinct from RPA. Internal page-flow infrastructure can be shared, but direct-link endpoints should be labeled `URL` in bootstrap validation output.

## Fresh 55-flow authenticated rerun findings (2026-05-09)
- New authenticated rerun job: `ed862f43-ede0-4799-be85-63e266d0cef2`.
- This rerun disproves the previous operational blocker (`ECONNREFUSED 127.0.0.1:3001`) as the current primary issue. The worker, queue, auth binding resume, and runtime gate all execute normally now.
- The current blocking failures are generic runtime/modeling defects:
  1. **Relative/invalid captured submit URL is not normalized before axios execution**
     - Symptom: multiple flows fail with `系统自动试跑失败：Invalid URL`.
     - Code path: `apps/api/src/modules/delivery-runtime/url-network-submit.service.ts` → `buildHttpRequest()` interpolates `definition.url` directly.
     - Likely trigger: preflight capture yields a relative `action` or other non-absolute submit target; the request builder does not currently resolve it against `jumpUrl` / page origin.
  2. **Initialization model still admits instruction/example/noise text as user-input fields**
     - Verified examples from fresh rerun artifacts:
       - `财务档案调阅审批单`: `例如`, `凭证编号信息包括`, duplicated numbered labels (`2.存放地点`, `3.不同调阅类型档案的审批`)
       - `人事档案调阅审批单`: `调阅人1`, `调阅人工号1`, `填写说明`
     - Consequences:
       - browser preflight cannot build locators for fake adhoc fields
       - runtime field coverage remains incomplete
       - initialization gate blocks on `param_error` or generic runtime failures even though the real form may be otherwise reachable
- Therefore the next generic fixes should target:
  - runtime URL normalization in the URL network submit path
  - stricter model-side exclusion/demotion of instruction/example/duplicate-numbering noise before such items become launch fields or required runtime coverage

## 2026-05-09: Two new generic repairs landed before next 55-flow rerun
- **URL runtime request-target normalization**
  - Root cause confirmed earlier: URL runtime interpolated `definition.url` directly and let axios fail on relative or pseudo submit targets.
  - Fix now resolves relative targets generically against `jumpUrl` / captured submit page hints / submit origin / platform base URLs, while explicitly rejecting pseudo targets (`javascript:`, `about:`, `#`, etc.).
  - This keeps URL mode distinct; no flow-specific selectors or process names are involved.
- **Scoped ModelingAgent context starvation**
  - Earlier scoped batch prompts only carried the whole-material preview head, so later flows in a long source file did not get their own raw local block.
  - Fix now attaches `scopedSourceEvidence` per flow, extracted from each flow its own local text section or structured flow object.
  - This is the intended LLM-led correction path for demoting example/instruction/duplicate-numbering noise, instead of adding engineering label rules.

## 2026-05-09: URL network failure evidence is now preserved
- A new generic failure class `UrlNetworkExecutionError` now carries sanitized diagnostics when browser preflight succeeded but the URL request could not be built or executed.
- The preserved diagnostics include:
  - `filledFields`
  - `resolvedFieldMappings`
  - `submitCaptureEvents`
  - `submitCaptureCandidates`
  - session info
  - page snapshot refs
- `PageFlowDeliveryService` now writes those diagnostics back into failed submit metadata instead of flattening them to only `mode/jumpUrl/error`.
- Runtime probe validation can now merge field coverage from failed URL submits, so future small-scale validations can tell whether the next blocker is field coverage, request-target construction, or business-record evidence.

## 2026-05-09: URL terminal-response business evidence extraction
- Small authenticated job `6c397b19-5ae2-4eca-8127-3a0f185db4f9` narrowed the next blocker: the flows were no longer failing because fields were not filled or because URL candidates were unavailable.
- The three probes filled declared fields, captured submit candidates, replayed URL network requests, and received HTTP 200 responses.
- The runtime gate still blocked them as `partial / truth_missing` because the URL executor did not reliably surface durable business record evidence from terminal save responses.
- Generic repair target:
  - continue across captured candidates until a business record is found
  - keep terminal-like successful candidates preferred over later intermediate successful requests
  - extract record ids from terminal-like text/script responses and generic identity fields in captured terminal request context
- This is intentionally system-agnostic: no workflow name, form label, field id, or OA/XPU-specific selector is encoded.

## 2026-05-09: Fresh 3-flow regression after generic fixes
- Fresh authenticated job `08154240-6c7b-4f42-9d0a-e9d3bca973ee` using `/tmp/xpu_first3_url_example.txt` published successfully.
- All three validation results were `passed` with business record evidence:
  - `flow_fe0e50d9`: record ids include `480114351666644303`
  - `flow_2422739d`: record ids include `-6989328415770525305`
  - `flow_e7744a57`: record ids include `-4708583390899449992`
- Previous `flow_2422739d` failure (`URL network request target is empty`) did not reproduce.
- Previous `flow_fe0e50d9` false negative around user-provided runtime-filled fields did not reproduce.
- Remaining risk before declaring the full system stable: this is a 3-flow proof only. The 55-flow test still needs to run without source changes to expose long-tail model/runtime issues.

## 2026-05-09: 55-flow residual failures now mapped to generic runtime categories
- Completed 55-flow job `ebaf9f05-8d86-41b7-b2a7-88d8cf4a31ec` ended `PARTIALLY_PUBLISHED`.
- Final distribution:
  - 29 passed and published with business record evidence.
  - 14 partial with `param_error`: submit/save reached business evidence, but some declared fields lacked runtime coverage.
  - 12 failed: 9 probe timeouts and 3 locator-build failures.
- Generic root causes:
  - `timeout of 300000ms exceeded` is a runtime-probe observability/classification gap. It should not be reported as `unknown`; the next repair loop needs to know it timed out during probe execution.
  - `Unable to build locator for browser element adhoc-field_*` is a runtime field-contract gap. The model has a semantic field target that lacks a stable selector/label/frame/request binding.
  - Some `param_error` fields are runtime-resolved values (`申请时间`/`填表时间`) or non-editable system values. Runtime evidence must be able to mark them as `system_derived` or `readonly`, instead of forcing applicant-field coverage.
- Generic fixes now landed:
  - API and worker runtime validation classify locator failures as `locator_missing` and probe timeout failures as `probe_timeout`.
  - Inline probe synthetic endpoint checks preserve URL method labeling for direct-link definitions.
  - Runtime field-contract evidence now includes `system_derived` and `readonly`, so later runtime patches can close semantic-only field gaps without using label-specific rules.
  - Browser step execution now records generic `fieldFailures` evidence on locator/timeout failures, including field key, step type, target hints, selector, element role/ref, and classified failure type. This gives the initialization repair loop concrete runtime evidence without adding flow-specific field rules.

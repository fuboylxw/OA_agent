## 2026-05-26 真实初始化测试记录
- 测试入口：
  - `node .tmp/run-local-url-bootstrap.js`
- 本次创建任务：
  - `jobId = ca334b9a-964d-49e5-bde1-08125f34aa60`
  - `queueJobId = 43a04450-0571-4c8b-94c0-cb13efa3a3a7`
- 状态变化：
  - 初始 `CREATED`
  - 后续进入 `VALIDATING`
  - 最终 `PARTIALLY_PUBLISHED`
- 报告摘要：
  - `oclLevel = OCL0`
  - `coverage = 0.17`
  - `confidence = 0.5`
  - `risk = medium`
  - `recommendation = Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`

## 2026-05-29 失败原因与结构缺陷分析
- 对最近一次真实初始化任务 `e491713c-5e1a-4eb0-9631-357604371502` 做了源码和 artifact 对位。
- 已确认当前失败不是全局服务故障，而是两条流程在 runtime contract / field probe 层未收敛：
  - `西安工程大学用印申请单` 卡在 `用印类型`
  - `信访登记` 卡在 3 个未验证字段 + 9 个 DOM 绑定不唯一
- 已确认一个结构性误判：
  - submit 成功但字段覆盖不足时，API 层把失败类型落成 `param_error`
  - worker 层再把 `param_error` 翻译成“用户初始化材料有问题”
- 已确认一个批量状态模型问题：
  - 单流程通过与整批禁止发布混写，导致最终 `VALIDATION_FAILED` 覆盖了已通过流程的真实状态
- 本轮未改代码，仅记录现状和后续优化方向。

## 2026-05-29 根因进一步下钻
- `用印类型` 已确认是多选真实回读不完整，不是模板字段缺失。
- `信访登记` 的 `登记人/信访日期` 已确认命中 `_format` / 标签镜像节点，读回拿到的是字段名，不是用户值。
- `材料附件` 已确认上传后读回抓到的是整页杂讯文本，不是附件列表展示区。
- 已确认更深结构问题：
  - `buildFieldProbeResults(...)` 的 `verified` 依赖 `merged.filled`
  - `merged.filled` 又不会在后续 `businessVerified/readbackVerified` 提升后重新计算
  - 导致同一字段出现“field probe 已验证但 coverage 仍未填充”的双真值分裂
- 已确认这会直接造成：
  - 字段 artifact 中 `readbackVerified=true`
  - 但 `probeStatus` 仍为 `needs_probe`
  - 最终 critic 继续输出“声明字段未被真实覆盖”

## 2026-05-27 21:51 CST 运行时修复收敛
- 先完成源码与最新日志对位，确认真实阻断点已从“认证/同步失败”转移到 runtime repair / candidate / readback 质量。
- 已修改：
  - `packages/compat-engine/src/browser-step-repair.ts`
  - `apps/api/src/modules/browser-runtime/browser-action-executor.ts`
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`
  - 对应 spec 文件
- 已新增/更新回归：
  - `packages/compat-engine/src/browser-step-repair.spec.ts`
  - `apps/api/src/modules/browser-runtime/browser-action-executor.spec.ts`
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.spec.ts`
- 已通过的局部验证：
  - `corepack pnpm --dir packages/compat-engine exec jest src/browser-step-repair.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts --runInBand`
- 当前下一步：
  - 重启 `api/worker/web`
  - 用 `url_example.txt` 再跑真实初始化
  - 检查三条流程是否从“候选池被裁掉 / 多选误判 / 超时熔断”中恢复

## 2026-05-27 23:29 CST 字段探针账本贯通与协议耗尽诊断
- 本轮继续处理三个共性问题：复杂控件不稳定、同一字段反复打转、字段级验证没有彻底闭环。
- 已修改 `apps/api/src/modules/adapter-runtime/page-flow-executor.ts`：
  - 新增通用 `PageFlowFieldProbeAttempt`，让执行器结果可以携带字段级探针尝试账本。
- 已修改 `apps/api/src/modules/adapter-runtime/browser-page-flow-executor.ts`：
  - 浏览器 runtime 的 `fieldProbeAttempts` 现在透传到页面执行结果。
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-prober.types.ts`：
  - `BootstrapRuntimeFieldProbeResult` 增加 runtime attempt 诊断字段，包括尝试次数、失败次数、失败类型、最近尝试、已耗尽协议。
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - 初始化字段诊断现在从 `submitResult.metadata.preflight.extractedValues.fieldProbeAttempts` 等位置读取字段尝试账本。
  - 字段阻断原因优先使用真实执行失败分类：`runtime_field_probe_timeout`、`runtime_field_locator_failed`、`runtime_field_interaction_protocol_failed`、`runtime_field_readback_failed`。
  - `nextProbePlan.candidateHints` 现在携带 `exhaustedProtocols / lastFailureKind`，供下一轮字段队列避免重复同一路径。
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`：
  - 字段队列候选现在会跳过已耗尽的确定性协议。
  - 确定性协议耗尽时不再沉默或伪成功，而是记录 `deterministic_field_probe_protocol_exhausted` 和 `react_fallback_needed`。
- 已修改 `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`：
  - 浏览器账本优先记录字段探针协议 `fieldProbeProtocol`，保证初始化队列与执行账本协议名一致。
- 已新增/更新回归测试：
  - 字段执行账本会进入初始化 `fieldProbeResults` 并产生协议失败阻断原因。
  - 已耗尽协议不会再次触发同一确定性字段探测。
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 未做真实 OA 初始化复测；本轮是代码层架构贯通与回归验证。

## 2026-05-27 23:55 CST 控件族协议矩阵与受限 ReAct 兜底入口
- 继续完善字段探针队列，避免把“复杂控件”简化为单一协议盲试。
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`：
  - 字段探针候选从单协议改为控件族协议矩阵：
    - 文件类：`file_attachment / direct_input`
    - 日期类：`date_with_format / direct_input / picker_dialog`
    - 选择类：`choice_group / picker_dialog / direct_input`
    - picker 类：`picker_dialog / choice_group / direct_input`
    - 表格类：`table_cell / direct_input`
  - 已失败协议会被过滤，剩余协议按顺序尝试。
  - 负反馈从“协议”扩展为“协议 + selector + elementRef”，防止受限 ReAct 又选回同一条失败路径。
  - 增加受限 ReAct 兜底候选入口，复用 `BrowserStepRepairEngine`，只允许从当前页面已有候选元素中选择入口，不能自由发明 selector 或直接判成功。
  - ReAct 候选执行后仍进入原字段写入工具和 readback/business verification，不降低成功标准。
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-prober.types.ts` 与 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - 字段诊断新增 `runtimeExhaustedTargets`，并下沉到 `nextProbePlan.candidateHints.exhaustedTargets`。
- 已更新测试：
  - 字段队列验证选择类字段会按多协议尝试。
  - 验证同协议同目标失败后不会被确定性探针或 ReAct 兜底再次执行。
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-task-runtime.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 未做真实 OA 初始化复测。

## 2026-05-26 OCR 读回兜底实现
- 修改 `apps/api/src/modules/browser-runtime/browser-action-executor.ts`：
  - 结构化读回不足时，追加“元素截图 -> OCR -> 原有 readback 匹配规则”兜底
  - OCR 仅作为字段级 `readbackVerified` 证据，不改变最终业务成功标准
- 新增 `apps/api/src/modules/browser-runtime/browser-ocr-readback.service.ts`：
  - 使用 `tesseract.js`
  - 单例、串行队列、失败后可退回旧行为
- 修改 `apps/api/src/modules/browser-runtime/browser-engine-adapter.ts` 与 `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`：
  - 增加 `captureElementScreenshot(...)`
  - Playwright 实现会保存元素级截图到 `tmp/browser-runtime/field-readback-ocr/`
- 修改 `apps/api/src/modules/browser-runtime/browser-runtime.types.ts` 与 `apps/api/src/modules/adapter-runtime/page-flow-executor.ts`：
  - 增加 OCR 诊断字段
- 新增回归测试：
  - 结构化读回只拿到字段名时，OCR 命中可把字段判定为 `readbackVerified=true`
  - 结构化读回失败且 OCR 也不匹配时，仍保持失败，不伪成功
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-26 真实数据测试记录
- 尝试直接执行 `scripts/test-complete-workflow.sh`，脚本因 CRLF 换行导致 bash 解析失败，未进入实际接口测试。
- 改用 `corepack pnpm exec tsx scripts/test-submission-flow.ts` 进行真实接口测试：
  - API health 返回 `200`
  - `POST /api/v1/assistant/sessions` 返回 `404`
  - action matrix 的 `/submissions` 调用返回 `401`
  - `GET /api/v1/status/my` 返回 `404`
- 当前活跃日志仍指向旧会话，未产生新的 `api/worker/web` 运行日志。

## 2026-05-26 结构化字段回读增强
- 目标：解决日期、伪下拉、勾选类字段在真实初始化中长期停留为 `located`、`readbackVerified=false` 的问题。
- 修改 `apps/api/src/modules/browser-runtime/browser-runtime.types.ts` 与 `apps/api/src/modules/adapter-runtime/page-flow-executor.ts`：
  - 为字段 outcome 增加 `readbackObservedKind`、`readbackObservedValues`，让后续探针和验证层拿到结构化回读证据，而不只是单个字符串。
- 修改 `apps/api/src/modules/browser-runtime/browser-engine-adapter.ts`：
  - 新增通用 `observeFieldState(...)` 接口。
  - stub 引擎同步实现基础版本，保持测试和降级链路一致。
- 修改 `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`：
  - 新增通用 `resolveLocatorForReadback(...)`。
  - 新增 `observeLocatorFieldState(...)`，按真实 DOM 采集：
    - 当前值
    - 选中项文本/值
    - 勾选状态
    - 隐藏值
    - 配对的 `_format` 日期展示输入值
    - 控件容器内的显示文本
  - 目的：让日期/选择类字段的验证不再依赖单一 `textContent`。
- 修改 `apps/api/src/modules/browser-runtime/browser-action-executor.ts`：
  - 字段回读现在优先使用 `observeFieldState(...)` 的结构化结果。
  - `choice_selected` 改为按“所有请求选项是否都出现在真实选中结果中”验证，不再只做一个模糊字符串比较。
  - 普通输入字段改为对比结构化观测值集合，兼容格式化日期、隐藏值和显示值。
- 新增/更新测试：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-26 运行时字段探测接入页面真相快照
- 本轮开始按“页面真相 -> 候选控件排序 -> 探测步骤下沉”的方向落第一段实现，不引入新顶层 agent。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`：
  - `executeQueue(...)` 新增接收 `baselineSnapshot / baselineExtractedValues`。
  - 在真正执行 `field_probe_queue` 前，先基于上一次真实预跑留下的 `finalSnapshot + fieldOutcomes` 建立字段候选控件集合。
  - 候选排序信号包含：`fieldKey / label / text / selector / role / frame hint / region / 既有 outcome 实际 selector`。
  - `buildProbeStep(...)` 现在优先使用排序后的最佳候选，把 `selector / repairedElementRole / preferredRegionId / preferredFrameUrl` 连同更完整的 `locatorHintTexts` 一起下沉到浏览器层。
  - 同一字段不再只尝试一个入口，而是按页面真相排序后的候选顺序依次探测；只有候选具备字段身份、标签、既有 outcome、hint 等强信号时才会进入候选集。
  - `region/form` 上下文现在正式进入候选模型和 `locatorHintTexts`，用于降低同页重复字段串位风险。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - `retryFieldProbeQueueIfNeeded(...)` 现在会把初次真实预跑里的 `finalSnapshot / extractedValues` 传给字段探测执行器。
  - 新增 `resolveExecutionBaselineSnapshot(...)` 和 `resolveExecutionBaselineExtractedValues(...)`，从 `submitResult.metadata / packet` 中提取页面真相和字段回读线索。
- 这一步的意义：
  - 让字段探测从“纯注入弱 hint 盲探”进入“先消费真实预跑页面，再探测”的模式。
  - 还没有完全做到真正的工具化闭环，但已经把 `page truth` 正式接进 `field_probe_queue`。
- 新增/更新验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-26 真实初始化测试记录
- 测试入口：
  - `node .tmp/run-local-url-bootstrap.js`
- 本次创建任务：
  - `jobId = c5e440b5-8300-4693-8280-0be7a950f92e`
  - `queueJobId = 53e0e751-6f47-494c-ae58-d84a8928b97f`
- 状态变化：
  - 初始 `CREATED`
  - 过程中到过 `VALIDATING`，阶段信息依次显示 `1/3`, `2/3`, `3/3`
  - 最终 `PARTIALLY_PUBLISHED`
- 报告摘要：
  - `oclLevel = OCL0`
  - `coverage = 0.17`
  - `confidence = 0.5`
  - `risk = medium`
  - `recommendation = Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 页面流汇总：
  - `page_flow_validation: 1 passed, 2 partial, 0 failed`

## 2026-05-30 差分字段探针与强弱证据拆分
- 本轮目标不是补某个流程，而是修初始化阶段剩余的通用字段探测缺陷：
  - 共享文本输入框/文本域下，页面 DOM 能写入但不能稳定证明真实请求字段归因；
  - `UI 读回成功` 与 `真实业务字段验证成功` 混在一起，导致日志和发布门禁语义混乱；
  - 字段复探队列只消费初次 `needs_probe/blocked` 字段，会漏掉“初次看似通过、但本质只有 UI 读回”的泛 selector 字段。
- 已修改：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`
    - 字段复探执行时新增单字段差分探针：对 `text / textarea / number` 且 `direct_input/table_cell` 协议的字段，把目标字段值改写为唯一探针值，其余字段保持基线值不变。

## 2026-05-31 API runtime 真值收敛修复
- 已确认两处结构性问题并完成定点修复：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - `mergeFieldProbeRefinedExecution(...)` 现在会保留“初次已确认 business truth 的 queryResult”，避免字段复探后的未确认 query 结果把已确认真值冲掉。
    - 这一步只影响 runtime 结果合并，不放宽成功标准，也不把弱 query 信号升级为业务真值。
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `field_probe:*:runtime_result` artifact 不再把整轮全量 `probeAttempts` 原样复制到每个字段中。
    - 现在字段级 artifact 仅保留当前字段相关的 `field_probe` attempts，`submit/status_query` 这类全局 attempts 作为上下文保留。
- 已新增回归测试：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
    - 覆盖“初次 query 已确认，但字段复探后的 query 结果未确认”时仍保留初次 business truth。
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
    - 覆盖字段级 artifact 只保留当前字段相关的 `field_probe` attempts。
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
- 下一步：
  - 重新 build/start `api,web,worker`
  - 用 `url_example.txt` 再跑真实初始化
  - 重点验证 `flow_e7744a57` 是否不再出现：
    - `probeSummary.confirmedBy = dynamic_query_status` 但 `businessRecordEvidence.hasBusinessRecord = false`
    - 每个 `field_probe:*:runtime_result` 都挂整轮其它字段 attempts 的污染
    - 字段证据拆分为三层：
      - `uiReadbackVerified`：页面/结构化读回看到了值；
      - `requestVerified`：提交请求中唯一命中探针值；
      - `businessVerified`：状态/结果读回中唯一命中探针值。
    - `field_probe` attempt 详情现在会携带 `uiReadbackVerified / businessVerified / probeRequestedValue / usedDifferentialProbe / readbackPath`。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-prober.types.ts`
    - `BootstrapRuntimeFieldProbeResult` 新增 `uiReadbackVerified`。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - `readbackVerified` 不再等于“页面读回成功”；只有 `businessVerified` 或“非泛 selector 且无共享冲突的强读回”才算强验证。
    - 新增弱 UI selector 判定：`nth-of-type` 等泛定位即使页面读回成功，也不会直接升级为强验证。
    - 字段复探队列新增补漏逻辑：即使当前字段不是 `needs_probe/blocked`，只要是“泛 selector + 只有 UI 读回 + 没有 request/business 强证据”，也会继续进入队列复探。
- 新增/更新回归测试：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts`
    - 文本字段会注入差分探针值；
    - DOM-only 读回不再直接确认字段；
    - 字段累积与最终 consolidation 行为按新强证据语义更新。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
    - “泛 selector + 只有 UI 读回”字段保持 `needs_probe`，不会误升级为 `verified`。
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`

## 2026-05-31 worker 侧 runtime contract 真值拆分完成
- 目标：把 worker 侧“真实可达”和“契约完整可发布”从一个 `publishable/blocked` 二值模型中拆开，避免整批 `retry` 时把已真实可达 flow 混成失败或 blocked。
- 已修改：
  - `apps/worker/src/bootstrap-runtime/contracts/bootstrap-runtime.types.ts`
    - 新增顶层/单流程状态：
      - `runtimeReachableFlowCodes`
      - `contractIncompleteFlowCodes`
      - `flowContracts[].runtimeReachable`
      - `flowContracts[].contractComplete`
      - `flowExecutionContracts[].runtimeReachable`
      - `flowExecutionContracts[].contractComplete`
      - `criticReports[].runtimeReachable`
      - `criticReports[].contractComplete`
  - `apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts`
    - `buildRuntimeValidationEvidence(...)` 现在显式输出：
      - `runtimeReachable = observedRuntime.overall === passed`
      - `contractComplete = effectiveOverall === passed`
    - 收紧 worker 侧强证据判定，使其与 API 侧已修规则一致：
      - 不再把 `request_binding`、`filled`、`requestBound` 单独视为“字段已强验证”
      - 只认 `readback_verified`、`business_verified`、`system_resolved`、`readonly`
  - `apps/worker/src/bootstrap-runtime/agents/critic.agent.ts`
    - 现在在 `retry` 决策里保留：
      - 哪些流程 `runtimeReachable`
      - 哪些流程 `contractComplete=false`
      - 哪些流程才是真正 `blocked`
    - `blockedFlowCodes` 改为只表示“当前仍缺少真实可达证据”的流程，不再等于“所有未发布流程”
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`
    - runtime contract 现在会把 per-flow 的 `runtimeReachable/contractComplete` 写入 artifact
    - 顶层 notes 也区分：
      - 已确认真实可达
      - 已可达但契约未完整
      - 仍未可达
  - `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
    - `runRuntimeValidationRound(...)` 返回值同步增加：
      - `runtimeReachableFlowCodes`
      - `contractIncompleteFlowCodes`
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `combinedFailedProcessCodes` 现在只保留真正失败/未可达流程
    - 不再把“已可达但整批未发布”的流程混进最终失败列表
    - runtime gate 报告补充：
      - `runtimeReachableFlowCodes`
      - `contractIncompleteFlowCodes`
- 已更新测试：
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.spec.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
- 已验证通过：
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec jest src/bootstrap-runtime/bootstrap-publisher.service.spec.ts src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec tsc --noEmit`
- 当前意义：
  - API 侧已经切断“字段复探污染整单真值”；
  - worker 侧现在不再把“整批不发布”误写成“已通过 flow 本身失败/blocked”；
  - 下一步可以在这个更干净的 contract 上继续做真实初始化复测，而不是继续被批次级状态噪声干扰。

## 2026-05-31 下游消费链回归通过
- 继续验证 worker contract 真值拆分后的消费链是否完整。
- 已验证通过：
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm -C /root/BPM_Agent/apps/api exec jest src/modules/process-library/process-library.service.spec.ts src/modules/process-library/process-tool-registry.service.spec.ts --runInBand`
  - `corepack pnpm -C /root/BPM_Agent/apps/api exec tsc --noEmit`
- 额外收口：
  - `process-library.service.spec.ts` 中有两条 direct-link 断言仍把 `保存待发` 语义当成 `submitted`。
  - 已将测试对齐到当前源码真实语义：direct-link 文本模板里如果终态是 `保存待发`，发布定义本身保持 `completionKind='draft'`；自动校验时也是在 `draft` 模式下做安全试跑。
  - 这不是功能回退，也不是本轮 worker 改动导致的问题，而是旧测试预期未同步。
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 当前状态：
  - API 层本地回归已收敛；
  - 下一步应重启服务并重新执行 `url_example.txt` 的真实初始化，重点观察 `信访人诉求 / 问题发生地` 是否拿到字段级 request/business 强证据。

## 2026-05-25 12:33 CST 真实初始化测试记录
- 本轮使用 `node .tmp/run-local-url-bootstrap.js` 创建真实初始化任务：
  - `jobId = 7a4f14b2-d5a8-4a2b-8ec1-382999e131a8`
  - `queueJobId = 2b721deb-57ca-4fb7-ba92-f73651c3ad00`
- 轮询状态从 `CREATED` 进入 `VALIDATING`，随后结束为 `PARTIALLY_PUBLISHED`。
- 数据库 `bootstrap_reports` 记录的总结果：
  - `oclLevel = OCL0`
  - `coverage = 0.17`
  - `confidence = 0.5`
  - `risk = medium`
  - `recommendation = Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 本轮测试结论只记录状态，不展开原因分析。

## 2026-05-25 16:10 CST 字段真值标准与语义身份继续收紧
- 继续针对“字段级 completeness gate 被弱证据污染”的架构问题做第二轮通用收敛，不涉及任何流程/系统特化。
- 修改 `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts`：
  - 建模层 `resolveFieldContractStatus(...)` 不再把 `dom_binding / request_binding / format_verified / option_binding / upload_binding` 当成 `runtime_verified`。
  - 只有 `readback_verified / system_derived / readonly` 这类强真值证据才允许在建模阶段标成 `runtime_verified`。
  - 弱证据仍保留在 `contractEvidence` 中，作为后续 runtime probe 的线索，但不再提前包装成已验证。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - 声明字段与 runtime contract/outcome 的语义对齐不再使用 `id / name / requestFieldName`。
  - 对齐身份现在只保留语义身份：`fieldKey / canonicalFieldKey / aliases / label`。
  - 目的：避免把内部实现字段名、请求路径误当成业务字段语义，降低多字段串位风险。
- 新增回归测试：
  - `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.spec.ts`
    - 可执行 source 中即使存在 request/dom/option/upload 线索，也仍应保持 `semantic_only`
    - 只有 `readback_verified` 才能把字段升级为 `runtime_verified`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
    - `requestFieldName` 不能单独作为字段语义对齐依据
    - `canonicalFieldKey / aliases` 仍可作为合法语义对齐依据
- 本轮验证通过：
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/tools/modeling-tools.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`

## 2026-05-29 11:10 CST runtime interactionDigest 发布链打通
- 目标：
  - 把前面已经落到 `interactionDiagnostics / interactionDigest` 的真实控件交互证据，真正接入 worker 侧的 runtime patch、critic、publisher 和发布后执行定义。
  - 修复“runtime gate 看到了新证据，但 publisher/发布定义没吃到”和“同字段多来源合并时空 write/read contract 覆盖掉已有 diagnostics”这两个结构性问题。
- 已修改：
  - `apps/worker/src/bootstrap-runtime/contracts/bootstrap-runtime.types.ts`
    - `BootstrapFieldSemanticArtifact` 增加 `interactionDigest`
    - `BootstrapFlowExecutionContract` 增加 `interactionDigests`
  - `apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts`
    - 字段 patch 回写 `interactionDigest`
    - `validation_summary` runtime patch 增加 `interactionDigests`
    - `applyRuntimePatches(...)` 把 `interactionDigest` 写回 flow model
  - `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
    - `evaluateRuntimeValidationGate(...)` 返回 `updatedFlowModels`
    - `buildPublishBridgeContract(...)` 优先消费 runtime 回写后的 flow model
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`
    - runtime contract 编译时产出 `interactionDigests`
    - evidence ledger 新增 `interaction:*` 证据项
  - `apps/worker/src/bootstrap-runtime/agents/critic.agent.ts`
    - 复杂控件如果缺少真实 `interactionDigest`，即使 submit/query passed 也不再可发布
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - 发布后的 page-flow step `options.__runtime` 现在可透传 `interactionDigest`
  - `packages/shared-types/src/runtime-field-contracts.ts`
    - preflight -> runtime contract 构造时保留 `resolvedFieldBindings/resolvedFieldMappings` 里的 `writeContract/readbackContract`
    - 修复空 contract 覆盖已有 contract 的合并规则，避免 diagnostics 在多来源归并时被清空
- 这次修掉的根因：
  - `resolved_field_mappings` 在 register 阶段会用空对象覆盖前一条 `resolved_field_bindings` 的 `writeContract/readbackContract`，导致 `choice_group` 这类字段虽然前序真实捕获了 diagnostics，但 worker 最终看到的是空 diagnostics。
  - `runtime_agent` 回写后的新 flow model 没有进入 `publisher`，导致 gate 和发布契约使用的不是同一份运行时证据。
- 新增/更新验证：
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.spec.ts`
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
- 本轮验证通过：
  - `corepack pnpm --dir packages/shared-types exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/bootstrap-runtime/bootstrap-publisher.service.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`

## 2026-05-29 11:30 CST API 执行器开始真实消费 interactionDigest
- 目标：
  - 不再只把 `interactionDigest` 存在 runtime contract / step `__runtime` 里，而是让正式执行阶段直接使用这份已验证交互摘要。
- 已修改：
  - `apps/api/src/modules/browser-runtime/browser-action-executor.ts`
    - `buildAdHocElement(...)` 现在会把 `interactionDigest.requestedChoices / inputFiles / requestFieldName` 转成更强的 `targetHints`
    - `resolveEffectiveAction(...)` 在缺少显式 `interactionProtocol` 时，会根据 `interactionDigest.kind` 把动作纠正为 `select / upload`
    - 新增 `readRuntimeRecord(...)` 读取 `__runtime` 中的结构化 digest
  - `apps/api/src/modules/browser-runtime/browser-action-executor.spec.ts`
    - 新增 digest 驱动的 hint 注入测试
    - 新增 digest 驱动的动作族纠正测试
- 当前边界：
  - 这一步只接入了“定位 hint + 动作选择”
  - 还没有继续把 `interactionDigest` 接入“读回判定/回读比对”层
- 本轮验证通过：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`

## 2026-05-29 11:45 CST interactionDigest 接入执行期读回判定
- 目标：
  - 让正式执行时的字段回读，不只依赖运行时 payload/字符串比对，还能利用初始化阶段已经学到的真实交互摘要。
- 已修改：
  - `apps/api/src/modules/browser-runtime/browser-action-executor.ts`
    - upload 回读：`interactionDigest.inputFiles` 现在可作为预期文件名来源
    - choice 回读：`interactionDigest.requestedChoices` 现在可作为预期选项来源
    - readback element hints：`interactionDigest.requestFieldName` 现在会加入 readback target hints
    - 增加 `resolveDigestAwareRequestedValue(...)`，把 digest 中的真实交互值接入通用回读比对逻辑
  - `apps/api/src/modules/browser-runtime/browser-action-executor.spec.ts`
    - 新增 digest 驱动的 upload readback 测试
    - 新增 digest 驱动的 choice readback 测试
- 当前效果：
  - 同一个流程在正式执行时，如果 payload 已被压缩/替换成内部值，执行器仍可回到初始化时学到的真实 choice/file 语义去验证是否填写成功
  - 这对复杂控件的“写入成功但回读误判失败”问题有直接帮助
- 本轮验证通过：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
- 本轮未执行真实 OA 复测；当前仍停留在“继续收紧字段真值与字段身份模型”，下一步才适合再跑真实初始化验证。

## 2026-05-25 22:45 CST 运行时契约优先发布迁移
- 本轮开始把初始化主真相从 `flow_model_ir + runtime_patch` 往 `runtime_contract` 切，不再只把 `runtime_contract` 当摘要。
- 已修改 `apps/worker/src/bootstrap-runtime/contracts/bootstrap-runtime.types.ts`：
  - `runtime_contract` 新增 `contractVersion = runtime_execution_contract.v1`
  - 新增 `flowExecutionContracts`
  - 每条流程契约现在可携带 `runtimeFieldContracts / networkFieldContracts / learnedQueryRuntime / businessRecordEvidence / evidenceLedger`
- 已修改 `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`：
  - `buildRuntimeContract(...)` 现在会把 validation result + flowModel 编译成可执行契约，而不是只输出 publishable/blocked 列表
  - 新增证据账本生成逻辑，字段、queryStatus、业务记录都可作为独立真值项保存
- 已修改 `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`：
  - `buildPublishBridgeContract(...)` 现在透传字段契约、probe 结果、business truth 和 flowModel，让发布器能生成完整契约
- 已修改 `apps/worker/src/bootstrap-runtime/bootstrap-artifact.service.ts`：
  - 同一 `artifactKey` 的旧 `active` artifact 在写入新版本前会自动归档
  - 目的：消除“同 key 多条 active 真值并存”导致的脏读
- 已修改 `apps/worker/src/processors/bootstrap.processor.ts`：
  - `runCompiling(...)` 现在可把当前轮 `runtime_contract` override 注入到 `getPageFlowDefinitions(...)`
  - 定义合并逻辑新增 `runtimeFlowContract` 入口，发布时优先使用当前轮 runtime 字段契约和 learned query runtime
  - 已补洞：即使已经存在旧的 `flow_definition` artifact，也会再次用本轮 `runtime_contract` override 重合并，不会提前返回旧定义
- 已新增测试：
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.spec.ts`
  - `apps/worker/src/processors/bootstrap.processor.spec.ts` 新增 “runtime contract override 覆盖旧 artifact 定义” 回归
- 已验证通过：
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-publisher.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
- 本轮还未跑真实 OA 初始化；下一步应把同样的“契约优先”继续接到字段探针/真实 runtime 复测上，看它是否直接改善字段入口命中率和发布结果。

## 2026-05-25 23:05 CST 字段探针多锚点定位提示下沉
- 为了提升“直接命中正确入口”的概率，本轮没有去改页面业务逻辑，而是增强了字段探针生成 step 时给浏览器层的定位提示质量。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`：
  - `buildProbeStep(...)` 现在会生成 `options.__runtime.locatorHintTexts`
  - 提示来源包括：字段 label、description、fieldKey、requestFieldName、semantic aliases、groupId、tableId
- 修改 `apps/api/src/modules/browser-runtime/browser-action-executor.ts`：
  - `buildAdHocElement(...)` 新增读取 `locatorHintTexts`
  - 这些 runtime hint 会与原有字段 label/description 一起转成 `targetHints`
  - runtime 下沉的提示会单独标记为 `description = runtime_locator_hint`
- 目的：
  - selector 不稳定或命中错误时，浏览器引擎仍可根据真实字段名、业务标签、技术字段名等多锚点继续推断
  - 不依赖某一条文案，也不需要针对某个流程写死
- 新增/更新测试：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts`
  - `apps/api/src/modules/browser-runtime/browser-action-executor.spec.ts`
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-25 15:25 CST 字段级 Prober 诊断层
- 使用 `planning-with-files` 恢复上下文，确认当前剩余缺口是字段级真实探测能力，而不是再放宽 runtime 成功标准。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-prober.types.ts`：
  - 增加 `field_probe` attempt phase 和 `field_evidence_evaluation` strategy。
  - 增加 `BootstrapRuntimeFieldProbeResult` / `BootstrapRuntimeFieldProbeSummary`。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - 在 `BootstrapRuntimeProbeResult` 中加入 `fieldProbeResults` 和 `fieldProbeSummary`。
  - `buildExecutionResult(...)` 现在根据声明字段、runtime contracts、field outcomes 和回读证据生成逐字段探测结论。
  - `hasFieldCoverageGap` 改为基于字段探测结论判断，避免 request binding 或 bookkeeping 被误当成真实字段完成。
  - 诊断信息中加入字段级结果，便于后续定位“哪一字段缺什么真实证据”。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`：
  - 覆盖 request-bound-only 字段不能通过。
  - 覆盖 readback verified 文本字段通过。
  - 覆盖附件和选项字段必须具备回读证据才通过。
- 继续修改 `apps/worker/src/processors/bootstrap.processor.ts`：
  - `ProcessValidationResult` 透传 `fieldProbeResults/fieldProbeSummary`。
  - `persistRuntimeFieldProbeResults(...)` 优先使用字段探测结果决定 artifact 状态和置信度。
  - 防止旧逻辑因为存在弱 contract 就把字段标成 `verified`。
- 修改 `apps/worker/src/processors/bootstrap.processor.spec.ts`：
  - 覆盖字段探测结果写入 artifact。
  - 覆盖 `needs_probe` 字段即使存在 request/dom contract，也不会被 artifact 标成 verified。
- 继续修改 `apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts`：
  - `buildRuntimePatches(...)` 优先消费 `fieldProbeResults`，将 `needs_probe/blocked` 字段生成 `field_probe_queue`。
  - 字段契约升级时，如果字段探测结果不是 `verified`，即使存在看似 publishable 的 contract，也不会升级到 `runtime_verified`。
  - `buildRuntimeValidationEvidence(...)` 将字段探测结果透传到 process finding，并以字段探测缺口阻断 passed。
- 修改 `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts` 和 `contracts/bootstrap-runtime.types.ts`：
  - 补齐字段探测结果在 runtime gate 输入/证据输出中的类型表达。
- 修改 `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`：
  - 覆盖 `field_probe_queue` runtime patch。
  - 覆盖字段探测缺口会阻断 publish，并透传到 runtime evidence。
- 验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-prober.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir packages/shared-types build`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
- 未执行真实业务系统测试；本轮没有触发 OA 页面或真实提交。

## Session: 2026-05-19 真实业务提交失败修复
- 用户指出当前仍是伪成功：业务系统没有真实记录，没有业务编号，本系统内部说成功无效。
- 本轮目标已重置：先查清最新失败根因，再给可执行方案，再改代码和真实验证；不能降低标准或写流程硬编码。
- 已更新 `task_plan.md` 为本轮计划，覆盖根因证据、方案、实现、验证四阶段。
- 已确认最新失败任务 `a0fabb06-1524-4414-9fbd-0d3acd858fd2` 的三类失败：
  - 请假：真实页面校验拦截，日期/日期时间复合字段未按业务结构写入。
  - 用印：只调用了 `saveOrUpdate`，返回 content id，但没有业务系统可见记录回查，属于 truth_missing，不能当成功。
  - 信访：runtime evaluate 第 20 步超时。
- 已写入 `findings.md`：本轮根因和修复方案。下一步开始修改通用捕获/验证逻辑。
- 已完成第一轮通用修复：
  - `capture_form_submit` 默认保持真实点击优先，点击后没有真实终态请求时不再回退到合成快照候选。
  - URL 网络提交候选选择不再允许 `terminalLike:false` 的捕获请求作为 submit 成功。
  - URL 网络提交候选排序对 submit 优先选择终态候选，避免非终态保存接口因返回内容 id 压过真实终态请求。
- 已补充回归测试，覆盖“非终态候选不能压过终态候选”和“只有非终态候选时不能成功”。
- 已通过验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 复测任务 `548043bf-1698-485b-a381-87f6c02fe537` 和 `6683ce54-4925-4ef4-a868-9be6d19f2249` 都真实执行了 3 次 runtime validate，但仍 `VALIDATION_FAILED`：
  - 请假：点击后没有真实终态候选。
  - 用印：只捕获到 `saveOrUpdate`，被正确判定为非终态，不能再伪成功。
  - 信访：捕获步骤超时。
- 深入诊断发现新的通用根因：`capture_form_submit` 默认 stub 所有非终态网络请求，破坏了“前置保存接口返回后再发起终态流程请求”的真实页面链路。
- 已改为在 `click_first/always_click` 真实点击捕获模式下默认放行非终态前置请求，只拦截终态匹配请求供后续网络回放。
- 已再次通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 继续接手后复查最新任务 `c259874a-5f97-4f1a-aa2f-51863cdf5dc8`：
  - 任务最终仍为 `VALIDATION_FAILED`，不是跳过校验。
  - 用印流程真实触发了 8 个前置网络事件，包括校验、工作流前置事件、两次 `rest/cap4/form/saveOrUpdate`，但未捕获到真正可见草稿/提交终态请求。
  - 源码发现 `createSyntheticSubmitCandidates` 中存在 `terminalLike: terminalLike || true`，会把本应不匹配完成意图的 trigger attribute 候选强制标为终态。
  - 源码发现 `isLikelyTerminalSubmitRecord` 在检查 `saveOrUpdate` 非终态 URL 之前，先让 rawBody 中的 `send/submit` 等词命中终态，导致 `saveOrUpdate` 可被错误标为 `terminalLike=true`。
  - 源码发现 `HTMLFormElement.prototype.submit` hook 记录后总是返回 `undefined`，即使当前记录不是终态且 click-first 模式允许非终态真实放行，也会截断程序化 form submit 链路。
- 已完成第二轮通用修复：
  - 显式非终态 `saveOrUpdate` action 在 rawBody 完成意图判断前优先否决，避免请求体中的 `send` 等业务字段把内容保存接口误判为终态。
  - 去掉 `terminalLike: terminalLike || true`，不再强制 trigger attribute 候选为终态。
  - `HTMLFormElement.prototype.submit` hook 对非终态且允许真实放行的程序化提交调用原始 `submit`，不再截断页面自己的后续提交链路。
- 已补充回归测试并通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 复测任务 `fbe8b592-b6bf-4e51-ac50-0b60e0a682d0` 真实执行 3 次 runtime validate，但仍 `VALIDATION_FAILED`：
  - 修复后 `saveOrUpdate` 不再被误判为终态候选，没有再产生伪候选。
  - 但 `capture_form_submit` 在“点击后没有终态候选”时直接抛错，导致已观察到的网络事件/页面反馈没有写入 artifacts，后续无法判断是页面校验、终态 hook 缺失还是等待时间不够。
- 已完成第三轮通用修复：
  - `capture_form_submit` 在点击后无终态候选时不再直接抛错，而是返回 `submitCaptureFailure`、`submitCaptureEvents`、`submitCaptureCandidates`、页面反馈和 timing。
  - `UrlNetworkSubmitService` 收到 `submitCaptureFailure` 且没有终态候选时直接失败，不构建 fallback 请求，不回退成伪成功。
- 已补充回归测试并通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## Session: 2026-05-19 删除低风险无用表
- 用户明确要求删除无用表。
- 先复核 4 张候选表：`process_steps`、`ui_action_graphs`、`parse_tasks`、`drift_events`；确认当前均为 0 行。
- 复核代码引用：未发现 `apps/api/src`、`apps/worker/src`、`apps/web/src` 对这 4 张表的实际读写；仅剩 `schema.prisma`、历史迁移和共享类型定义中的静态声明。
- 更新 `prisma/schema.prisma`，移除上述 4 个模型及 `Tenant.parseTasks`、`BootstrapJob.driftEvents` 关联字段。
- 新增迁移记录文件：`prisma/migrations/20260519163500_drop_unused_legacy_tables/migration.sql`。
- 删除前备份完成：`.logs/db-drop-unused-tables-20260519-163319/unused-legacy-tables-before-drop.sql`。
- 数据库执行事务删除成功；`post-drop-remaining.txt` 为空，确认 4 张目标表已不存在。
- 删除后验证：
  - `public` schema 用户表数量由 52 降到 48
  - `corepack pnpm run db:generate`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`

## Session: 2026-05-18 数据库表结构审计
- 目标：回答“数据库中是否有多余的表、数据库表是否太乱”。
- 使用 `planning-with-files` 记录审计；本轮只读，不删除、不迁移、不改数据。
- 已确认 `rg` 未安装，后续使用 `find`/`grep`/`psql`。
- 已读取 `prisma/schema.prisma`：共 52 个 `@@map` 表定义。
- 已连接实际 PostgreSQL：`uniflow_oa`，public schema 下 52 张用户表；全部用户表都在 public。
- 已对比 schema 表和实际表：数量均为 52，差异为空；未发现 schema 之外多余业务表。
- 已确认当前库不存在 `_prisma_migrations`，迁移状态不可由 Prisma 标准表追踪。
- 已确认迁移目录同时保留 PostgreSQL 初始迁移和 MySQL 风格历史迁移，迁移历史偏乱。
- 已统计精确行数：24 张表为 0 行；主要数据集中在 `audit_logs`、`chat_messages`、`chat_sessions`、`attachment_*`、`bootstrap_artifacts`。
- 已做源码引用排查：多数 0 行表有实际服务读写路径，不应直接删。
- 初步废弃候选：`process_steps`、`ui_action_graphs`。两表 0 行、无外键、源码无业务读写，仅 schema/初始迁移引用。
- 观察候选：`parse_tasks`、`drift_events`。0 行且未见业务读写，但属于旧设计/预留模型，删除前需确认产品路线。

## Session: 2026-05-18 对话表单选填字段和附件入口缺失
- 目标：查明用户说“我要登记信访”后，为什么表单里没有材料附件上传入口，也没有其他选填字段入口。
- 约束：不能针对信访登记、材料附件或 field_3 写硬编码；应修复所有流程的通用字段展示和提交校验行为。
- 已确认前置故障：最近一次信访登记提交失败在选填附件字段被无条件执行上传，Playwright 收到占位文本后报 `Unsupported upload payload for Playwright engine`。

## Session: 2026-05-19 `url_example.txt` 真实 Runtime 初始化验证
- 新目标：验证使用 `url_example.txt` 初始化时，是否能真正执行 runtime 校验并成功，不能接受 `validationSkipped=true` 的伪成功。
- 已确认前置事实：当前 worker 的 `shouldSkipBootstrapValidation()` 只认 `authConfig.validationEnabled` / `authConfig.enableValidation` 或环境变量 `BOOTSTRAP_RUNTIME_VALIDATION_ENABLED=true`。
- 已确认历史任务 `bbcc09af-1e3c-43d4-b314-2826125c8c4a` 的 `authConfig` 中没有上述开关，因此它虽然发布成功，但真实 runtime 没有执行。
- 已启动 `api/web/worker`，健康检查通过：`/api/v1/health` 返回 database/redis/worker 全部 `ok`。
- 已创建强制真实 runtime 的测试任务：`e93d8932-9ff3-45c7-a96c-c14fafe6d5ee`，创建时 `bootstrap_jobs.authConfig = {"accessMode":"direct_link","bootstrapMode":"page_flow_only","validationEnabled":true}`。
- 已确认这次不是跳过校验：worker 日志显示处理该 job，并实际调用了 3 次 `POST /api/v1/bootstrap/internal/runtime-validate`。
- 真实 runtime 测试结果：任务最终状态 `AUTH_PENDING`，`stalledReason=等待认证绑定或后端登录配置后继续实测`，`lastError=当前没有流程通过发布门禁，但仍存在可重试的运行期失败。`
- 3 个流程全部未通过真实 runtime 发布门禁，`bootstrap_reports.evidence` 中 `runtime_gate` 结果为 `0 passed, 3 partial, 0 failed`，`blockedFlowCodes = ["flow_5773afc6","flow_fe0e50d9","flow_e7744a57"]`。
- 已定位这次真实 runtime 失败的核心原因：runtime 校验阶段使用的是 `bootstrap_jobs.authConfig` 作为 `connectorSeed.authConfig`；该对象只有 `accessMode/bootstrapMode/validationEnabled`，不包含后续 discovery 阶段补全出来的 `platformConfig.authDiscovery/oaBackendLogin`。
- 证据：最终发布后生成的连接器 `e8473a8c-8044-47ae-b6ae-536684949dca` 已经带有完整 `portal_token_bridge` 和 `oaBackendLogin`，但 runtime 校验发生在此之前，因此校验时仍被判定 `auth_not_ready`。
- 结论：使用 `url_example.txt` 在“真实 runtime 必须执行”的前提下，当前系统初始化不能成功；它不是伪成功，而是真实执行后在认证准备阶段被阻断。

## Session: 2026-05-19 真实 Runtime 初始化认证准备修复
- 已修改 [`apps/worker/src/processors/bootstrap.processor.ts`](/root/BPM_Agent/apps/worker/src/processors/bootstrap.processor.ts)，让 inline runtime probe 不再直接复用 `bootstrap_jobs.authConfig`，而是统一走 `inferBootstrapExecutionAuthConfig(...)` 生成 runtime-ready auth config。
- 新增回归测试 [`apps/worker/src/processors/bootstrap.processor.spec.ts`](/root/BPM_Agent/apps/worker/src/processors/bootstrap.processor.spec.ts)，覆盖“job 原始 authConfig 不完整，但 direct-link 运行期已可推导出完整 auth config”这一场景。
- 回归验证通过：`corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`，`43 passed`。
- 重新启动 `api/web/worker` 后，使用真实 runtime 强制校验任务 `c4cd6f20-edfc-443d-8761-a2e57ccf8229` 复测：
  - `bootstrap_jobs.status = PUBLISHED`
  - API 日志出现 3 次 `POST /api/v1/bootstrap/internal/runtime-validate -> 201`
  - `bootstrap_reports` 中 `runtime_gate = 3 passed, 0 partial, 0 failed`
  - `runtime_contract:pre_publish` 明确记录 3 个流程都已“自动实测通过，并成功到达保存待发/草稿态”
- 本轮结论：`url_example.txt` 现在已经可以在“不跳过真实 runtime 校验”的前提下初始化成功，不再卡在 `auth_not_ready/auth_failed`。

## Session: 2026-05-19 重新验证 `url_example.txt` 真实 runtime
- 当前重新发起的初始化任务：`d832da6a-7516-4fa4-be03-e8ecb4678ee7`，队列任务：`10c2bd57-6548-4b3d-962a-fc611d43a406`。
- 这次确实走了真实 runtime，不是跳过分支：
  - worker 日志出现 3 次 `POST /api/v1/bootstrap/internal/runtime-validate -> 201`
  - job 最终进入 `PARTIALLY_PUBLISHED`
  - `bootstrap_reports` 的 `runtime_gate` 结果为 `1 passed, 2 blocked`
- 本次真实结果：
  - `flow_fe0e50d9 / 西安工程大学用印申请单` 通过，`runtime_contract` 明确记录已到达保存待发/草稿态，并带真实业务编号 `-5518063864064490790`
  - `flow_5773afc6 / 科员请假申请` 失败，真实业务页面返回终态阻断：`申请时间为日期时间类型，格式不正确` 且 `请假开始时间不能为空 / 请假结束时间不能为空`
  - `flow_e7744a57 / 信访登记` 失败，runtime probe 在 `index=20, type=evaluate` 超时
- 结论：这次初始化不是伪成功，但也不是全量成功；当前真实状态是“1 个流程真实可达业务系统，2 个流程被 runtime 阻断”。

## Session: 2026-05-20 真实 runtime 失败继续修复
- 接手最新任务 `12a39143-01cd-4bc6-b6da-0e9ff4889e04`，确认最终状态 `VALIDATION_FAILED`，不是伪成功。
- 查 `verification_report:page_flow_progress:*`，确认三类失败：
  - 科员请假申请：业务页面阻断，提示申请时间格式错误、请假开始/结束时间为空。
  - 用印申请单：点击保存待发后捕获到 9 个事件和 1 个 `form.submit`，但因 completionKind/请求意图判断没有生成终态候选。
  - 信访登记：capture evaluate 内部等待被外层 45000ms timeout 杀掉，现场证据未返回。
- 已做通用代码修复：
  - 日期范围字段优先走 `resolveRangeFieldAlternativeTarget`，避免开始/结束字段被泛化时间字段抢中。
  - capture 记录继承实际触发按钮的 `triggerLabel/triggerIntentText/triggerCompletionKind`，让真实点击意图参与终态候选判断。
  - capture 内部 timeout 改为默认 10000ms，并受外层 step timeout 安全余量约束，避免同一时间被外层超时吞证据。
- 已通过验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 复测任务 `4c1cd396-f347-4bc8-8eb3-c127ad9072d1` 最终 `VALIDATION_FAILED`，三条流程都失败在 `URL network response lacks business-system success evidence`，不是跳过 runtime。
- 新证据：
  - 请假/信访只捕获到 `checkTemplate`、`checkAffairAndLock4NewColJson` 前置 XHR，没有终态提交候选。
  - 用印捕获到真实 `form.submit -> collaboration.do?method=send` 和前置 `WFAjax.executeBeforeEvent`，但后端实际执行了前置 AJAX，导致没有业务系统可见记录证据。
- 当前根因判断：
  - 触发按钮解析仍可能选择包含多个按钮的整页/工具栏容器，`triggerLabel` 变成整页文本。
  - 后端候选意图判断没有使用捕获候选里的 `triggerLabel/triggerIntentText/triggerCompletionKind`，且会把请求体字段名里的 `submit` 当成提交动作，导致前置 AJAX 被误判成 draft-compatible terminal candidate。

---

## Prior Session: 2026-05-18 页面数据加载首批优化
- 新增 `/api/v1/process-library?view=summary`，列表页可避开 bootstrap validation/artifact hydration 的重逻辑。
- 新增 `/api/v1/dashboard/home`，首页一次返回 overview + featuredProcesses，不再由前端额外拉完整 process-library。
- 首页、流程库、流程库管理、连接器、提交记录、初始化中心改为 Next server page 预取首屏数据后传入 client content。
- 流程库和连接器 client content 在已有 initial 数据时不再 mount 后立即重复请求。
- 初始化中心同时预取 jobs 和 connectors，轮询只在存在运行中任务且页面可见时触发。
- 提交记录首屏已有 initial 数据时不再立即刷新，并对 focus/visibility 刷新做 10 秒节流。
- 验证通过：
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/process-library/process-library.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/web exec jest src/app/lib/api-client.test.ts src/app/lib/client-auth.test.ts --runInBand`
  - `corepack pnpm --dir apps/web run build`

- 已完成项目结构和页面请求链路梳理。
- 已定位首页、流程库、连接器、提交记录、初始化中心、chat 的主要加载路径。
- 已确认当前瓶颈集中在客户端补拉数据、重列表接口、轮询与详情大 payload。

## Session: 2026-05-18 Runtime Failure Diagnosis
- 查询 bootstrap job `175c9478-2310-4a6f-a88d-37db28068994`，确认最终状态为 `PARTIALLY_PUBLISHED`，当前 connector 为 `6a81ebfb-9ef6-4f05-927e-a762a9498b5b`。
- 确认本轮真实发布了 `flow_5773afc6 / 科员请假申请` 和 `flow_fe0e50d9 / 西安工程大学用印申请单`，`flow_e7744a57 / 信访登记` 没有进入该 connector 的 published 模板。
- 查询 `field_probe:flow_e7744a57:field_12` 与 `field_probe:flow_e7744a57:field_12:runtime_result`，确认 `访件来源` 生成了测试值但未被真实填写，运行器报错为 `Locator is not a native <select> element and no matching selectable option could be resolved`。
- 查询 `critic_report:flow_e7744a57`，确认该流程被阻断的直接原因包括 `访件来源`、`信访人员类别`、`事件类别`、`重要程度` 缺少真实字段契约，以及运行时 select/option 解析失败。
- 当前结论：失败发生在运行时可选项控件解析，不是认证、502、job 创建或整体初始化失败。

## Session: 2026-05-18 Runtime Choice Control Fix
- 修改 `PlaywrightBrowserEngineAdapter` 的非原生选择控件执行路径：只要字段有目标选项且 locator 明确不是原生 `select`，先走通用点击候选项 fallback；fallback 内部再尝试已解析容器、隐藏原生 select、锚点附近选项、全局可见浮层选项和值匹配。
- 补充回归测试覆盖“非原生选择字段没有 select-like class，但打开后出现可见选项”的通用场景。
- 已通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
## Session: 2026-05-18 正式启动报错与测试残留清理
- 目标：清理数据库中 `55流程回归-*` 测试连接器残留，避免正式启动后 worker 自动 schema sync 命中测试数据并报 cookie-session 认证错误。
- 已确认前置原因：服务可启动，报错来自 worker 启动后自动调度 schema sync；测试连接器为 `authType=cookie`，但绑定资产是 `browser_session`，同步发现路径被路由到只认用户名/密码的 `cookie-session` 适配器。
- 用户确认：允许清理测试残留数据；`AUTH_OAUTH2_CLIENT_ID` 和 `AUTH_OAUTH2_PRIVATE_KEY` 在本项目外层 `.env` 中。
- 停止项目服务后确认 3000/3001 无监听，未发现 api/web/worker/node dev 进程。
- 清理范围初查：`connectors.name like '55流程回归-%'` 命中 47 条连接器，其中包括 169 条 `process_templates`、169 条 `remote_processes`、169 条 `mcp_tools`、50 条 `auth_bindings`、50 条 `auth_session_assets`、437 条 `sync_jobs`、26 条 `sync_cursors`、47 条 `bootstrap_jobs`。
- 外键确认：多数连接器关联表对 `connectors.id` 是 `CASCADE`，但 `bootstrap_jobs.connectorId` 是 `SET NULL`，因此必须先删除目标 bootstrap job，才能清理初始化历史残留。
- 已完成全库备份：`.logs/db-cleanup-20260518-215202/full-before-cleanup.dump`。
- 第一轮删除：清理 47 条 `55流程回归-*` 连接器及对应 bootstrap job；清理后发现 1 条同名前缀但 `connectorId=null` 的 bootstrap job，已单独删除。
- 第二轮清理：确认剩余 19 条连接器均为回归/验收/URL 示例/XPU-55/OA-6739e7e2 等测试残留，已备份清单并删除对应 20 条 bootstrap job 和 19 条连接器。
- 清理后验证：`connectors` 表为空；active schema sync 连接器为空；测试命名连接器、测试命名 bootstrap job、孤儿 sync job、孤儿 process template 均为 0。
- `.env` 检查：项目根 `/root/BPM_Agent/.env` 中存在 `AUTH_OAUTH2_CLIENT_ID`、`AUTH_OAUTH2_PRIVATE_KEY`；`apps/api` 和 `apps/worker` 的 `ConfigModule` 均配置了 `resolve(process.cwd(), '../../.env')`，正式启动时能加载项目根 `.env`。
- 非侵入式验证通过：从 `apps/api` 和 `apps/worker` 目录执行 dotenv 加载 `../../.env`，两个 OAuth 后端登录变量均为 set；暂不需要改启动器代码。
- 正式启动验证：`node scripts/dev.js --mode=start --apps=api,web,worker` 构建并启动成功；api/web/worker 进程均在运行。
- 健康检查：`http://127.0.0.1:3001/api/v1/health` 返回 200；`http://202.200.206.250/` 返回 307 跳转 `/login`，不是 502。
- 等待超过 60 秒调度周期后，`sync_jobs` 仍为 0；新启动日志中未出现 `Username and password required for cookie session authentication`、`Dispatched scheduled sync job`、`Sync job failed` 或 `ERROR`。
- 剩余提示：日志仍有 Redis 警告 `default user does not require a password, but a password was supplied`，说明 `.env` 配了 `REDIS_PASSWORD=123456`，但当前 Redis 服务未启用密码；该警告不阻断启动。
## 2026-05-21 对话返回“没有理解意图”排查
- 当前服务健康检查通过，`api/web/worker` 均在运行，`/api/v1/health` 返回 `database/redis/worker = ok`。
- 最新同一句输入 `我要登记信访` 在 14:42:45 已正常识别：LLM intent 返回 `create_submission`，流程匹配返回 `flow_e7744a57 / 信访登记`，最终回复为“正在为您填写‘信访登记’，还差 12 项信息”。
- 数据库同一会话历史显示 14:14:00 输入 `我要登记`、14:16:31 输入 `我要登记信访`，两次 assistant 都写入“抱歉，我没有理解您的意图”。
- 对应旧运行目录 `.logs/runs/2026-05-20-134731_start_api-web-worker` 的 diagnostics 证据显示：14:14 的 `assistant.intent.detect` LLM 调用失败为 `Request failed with status code 503`；14:17 的 LLM 调用失败为 `stream has been aborted`，耗时约 60 秒。
- 源码路径确认：`IntentAgent.detectIntent` 在 LLM 调用异常时进入 `detectIntentConservatively()`，当前保守 fallback 固定返回 `UNKNOWN`；`AssistantService` 对 `UNKNOWN` 返回“没有理解您的意图”。
- 根因结论：这次不是流程语义匹配错误，也不是信访流程不存在，而是当时 LLM 意图识别服务不可用/连接中断后，保守 fallback 返回 UNKNOWN 导致用户看到“没有理解意图”。重启后的当前进程已恢复正常识别。
- 继续追查调用失败原因：当前 `.env` 使用 `https://api.deepseek.com` 和 `deepseek-chat`，默认 LLM timeout 为 60000ms；历史失败中一次 325ms 返回 503，一次 60224ms 后 `stream has been aborted`。
- 使用相同 `.env` 直接调用 DeepSeek 当前已成功：`deepseek-chat -> HTTP 200, 1.317s`；因此当时失败更符合上游服务瞬时 503/连接断流，不是本地固定配置错误。
- 现有日志没有记录 503 的响应体，只能定位到 HTTP 状态和 axios stack；若要下次精确判断服务商错误码/限流/余额/模型不可用，需要增强 LLM error diagnostics。

## 2026-05-21 信访登记处理失败排查
- 用户确认提交后生成 submission `a19e5d5e-87a1-47aa-b12e-230ea8f2d5f7`，表单数据包含 `field_1/5/6/7/8/9/10/11/12/13/14/15/16/17`。
- `submissions.status = failed`，`errorMsg = Browser step timed out after 45000ms: index=20, type=evaluate`，没有 `oaSubmissionId`。
- `submission_events` 显示流程为 `created -> submit_failed`，提交路径为 `url-network`，跳转到了 OA 信访登记页面。
- 拆解 `submitResult`：preflight 有 18 个页面快照，已执行 20 个步骤，字段填写到 `field_17 / 问题发生地` 后，下一步 `capture_form_submit` 未返回。
- 模板第 20 步：`evaluate` builtin `capture_form_submit`，触发按钮文本 `保存待发`，completionKind `draft`，用于捕获真实保存待发请求。
- 失败证据：`submitCapture`、`submitCaptureEvents`、`submitCaptureCandidates`、`submitFields`、`submitRawBody` 全部为空，说明终态请求没有被捕获或脚本未完成。
- 页面快照显示按钮候选 label/text 存在交叉：`#sendId_a` 的 text 是“发送”但 label 是“保存待发”；`#saveDraft_a` 的 text 是“保存待发”但 label 是“发送”。这很可能导致精确匹配“保存待发”时点错或卡住。
- 继续核对字段效果：`field_16 / 上访内容` 和 `field_17 / 问题发生地` 都记录为同一个 textarea selector；snapshot 16 显示上访内容已写入，snapshot 17 填写问题发生地后摘要显示“上访内容 网信处 网信处 问题发生地...”，说明问题发生地很可能没有写到真实字段，而是覆盖/写入了上访内容。
- 代码机制确认：当前 `capture_form_submit` 在进入 12 秒内部捕获等待前会直接执行 `trigger.click()`；如果 OA 页面按钮点击处理同步卡住，脚本不会返回内部超时结果，只会被外层 45 秒 deadline 强杀。
- 当前结论：处理失败卡在 runtime 真实执行阶段，包含字段绑定不干净和终态按钮点击/捕获卡死两类问题；不是 LLM 识别失败，也不是业务流程没找到。
- 深挖确认：`submissions.formData` 已有用户输入，失败不在信息收集；发布模板没有持久化唯一 runtime contract，仍靠语义 label 运行时推断。
- 深挖确认：初始化 artifact 中多个不同字段共享同一泛化 selector，`runtime_agent` 将其当成 `dom_binding`，`critic_agent` 未做 DOM 绑定冲突检测，导致不干净契约被发布。
- 深挖确认：按钮 label/text 交叉来自通用 label 提取对工具栏按钮使用了语义 field root/相邻文本，未优先使用按钮自身可见文本；`capture_form_submit` 又在 evaluate 内同步点击，点击阻塞时诊断数据无法返回。
- 深挖确认：runtime 轮次在 08:21:56 生成了带 runtimeBinding 的新 `flow_model_ir`，模板 08:21:57 发布却没有带上；代码原因是 `runCompiling(bootstrapJob, ...)` 使用旧 job 对象，未重新加载 runtime 轮次新增 artifacts。
- 深挖确认：初始化时信访流程确实捕获过 `saveDraft` 响应和业务侧 ID，但 `queryConfirmed=false`、状态查询链路 skipped；发布标准把响应 ID 当成业务记录证据，没有强制回查 OA 列表/详情。
- 深挖确认：初始化时按钮 `triggerLabel/triggerIntentText` 已是整页文本且 resolve_trigger 超过 9 秒，说明当时触发器定位也不干净，只是那次碰巧拿到 `saveDraft`。

## 2026-05-21 真实业务成功门禁收紧与复测
- 修复测试：`bootstrap-runtime-gate.spec.ts` 中字段契约升级用例补充真实 `businessRecordEvidence.queryConfirmed=true`，避免与业务真值门禁混淆。
- 验证通过：
- `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
- 重启服务后使用 `url_example.txt` 创建任务 `19a68ea6-3b21-4531-978c-dd4ed9d962b4`，旧门禁结果为 `PARTIALLY_PUBLISHED`，只发布用印流程；但证据显示 `queryConfirmed=false`，仍属于响应 ID 伪成功风险。
- 已修改通用门禁：API 侧 `hasBusinessRecord` 只认 `queryConfirmed=true`；worker runtime gate 不再用响应 `recordIds` 兜底放行。
- 再次重启服务并使用同一 `url_example.txt` 创建任务 `4aa821cc-4b79-4252-b756-025262777a31`，真实 runtime 走完 3 个流程后结果为 `VALIDATION_FAILED`，没有发布任何流程。
- 新结果符合“不伪成功”标准：用印和信访都因为缺少业务系统回读确认被 `truth_missing` 阻断，请假仍因未捕获终态提交候选失败。
- 剩余工作：实现初始化阶段的通用 `queryStatus` 学习/验证能力，让系统自动找到业务系统列表/详情页并确认记录可见，而不是只依赖保存接口响应。

## 2026-05-22 提交状态真值模型落地
- 已把运行时提交状态从旧的 `pending/submitted` 粗粒度表达，拆成 `pending / confirming / draft_unconfirmed / submitted_unconfirmed / draft_saved / submitted` 六类语义。
- `SubmissionService.executeSubmission()` 现在的行为：
  - `submitResult.success=false` 直接进入失败分支
  - 请求已发出且拿到回执时，先把 submission 标记为 `confirming`
  - 若 `queryStatus` 成功返回非 error，再升级为 `draft_saved` 或 `submitted`
  - 若 `queryStatus` 失败、未配置或无业务回查证据，只落为 `draft_unconfirmed` 或 `submitted_unconfirmed`

## 2026-05-22 日期区间字段误绑修复推进
- 已复核最新真实失败任务 `bc3c5c90-e8ae-4691-9278-0f18454ee89a` 的 `verification_report:page_flow_progress:flow_5773afc6`：
  - `field_2 / 开始日期` 和 `field_3 / 结束日期` 仍都误绑到了 `#field0001 / 申请时间`。
  - `resolvedFieldBindings` 与 `resolvedFieldMappings` 为空，说明问题发生在字段目标解析阶段，而不是发布阶段丢失。
- 已对 `capture_form_submit` 内的通用日期区间 fallback 做两点收紧：
  - 只在 sibling 中存在明确开始/结束边界标签，或存在与字段说明一致的时间家族上下文时，才允许回退到首末控件。
  - 将初始化字段说明以通用 `semanticHints` 形式并入目标解析，避免仅凭“开始日期/结束日期”这种弱标签去命中不相关的 `申请时间`。
- 本地验证已通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 下一步：重启最新服务并用 `url_example.txt` 再跑一次真实 bootstrap，验证 `flow_5773afc6` 是否从前置校验卡死转为真实终态请求，随后再看用印/信访的真实回查链路缺口。
- `waitForSubmissionSettlement()` 已把 `accepted/confirming` 视为中间态，不会像之前那样过早把回查中的状态当成已稳定结果返回。
- 对话与工作台展示已同步：
  - 未回查成功时不再展示“审批中/已提交成功”
  - 对应状态统一展示为“已受理，待业务确认”或“待人工确认”
  - 只有 `queryStatus` 已确认的记录才展示“已保存待发”或“审批中”
- 后台状态刷新已统一查询入口：
  - `SubmissionService.refreshTrackedSubmissionStatuses()` 改走 `DeliveryOrchestratorService.queryStatus()`

## 2026-05-23 初始化字段契约升级继续推进
- 按用户要求，本轮未继续执行任何真实初始化、真实业务提交或单元测试。
- 已补 `BrowserActionExecutor` 回读路径：字段 readback 优先复用运行时解析出的 `actualFieldSelector/id/name`，不再只依赖原始语义目标。
- 已补 `PlaywrightBrowserEngineAdapter` 取值路径：自定义 `select/radio/checkbox` 容器回读时优先提取已选项文本，减少将字段标题误当成字段值的情况。
- 已补 `packages/shared-types/src/runtime-field-contracts.ts`：把 `resolvedFieldMappings.target.requestFieldName` 与 `fieldOutcomes.actualFieldName/requestFieldName` 继续向上提炼成 runtime contract，避免真实运行时证据在 contract 构建阶段丢失。
- 已补 worker/API 两侧的 flow model 回写匹配逻辑：`RuntimeAgent` 与 `BootstrapRuntimeLearningService` 不再只按精确 `fieldKey` 找 runtime contract，改为按 `fieldKey/label/id/name/selector/requestFieldName` 身份集合匹配，减少“证据已存在但回写升级不到声明字段”的漏识别。
  - `StatusSyncService` 也改走 `DeliveryOrchestratorService.queryStatus()`
  - 目的：让手动查状态、列表后台刷新、后台定时同步共享一套 `queryStatus` 真值标准
- 本轮验证通过：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/submission/submission.service.spec.ts src/modules/assistant/assistant.service.spec.ts src/modules/common/submission-status.util.spec.ts src/modules/common/chat-process-state.spec.ts --runInBand`
- 说明：
  - `status.service.integration.ts` 与 `status-sync.service.integration.ts` 的断言已同步到新语义；但当前仓库对 `*.integration.ts` 的临时单跑仍受 Jest TypeScript transform 配置限制，这属于测试执行配置问题，不是生产代码编译失败。

## 2026-05-22 初始化真实回查学习补齐
- 已在共享类型层新增真实 `queryStatus` 学习辅助，从真实状态查询结果中提炼可复用 `networkStatus` 运行时定义，并只对身份类路径上的值做业务记录 ID 模板化，避免把普通请求头或无关字段误当成业务记录标识。
- 已修复 direct-link 运行时标准化覆盖问题：如果初始化阶段已经学到真实 `runtime.networkStatus`，后续规范化不会再被启发式默认值覆盖；切换 `completionKind` 时也会同步更新 `networkStatus.completionKind`。
- 已把 learned query runtime 接进 worker 和 API 两条初始化链路：
  - worker 会把真实状态查询学习结果写进 `runtime_patch` / `runtimeModelPatch`，发布时再注入最终 page-flow runtime。
  - API 运行时学习服务会把同一学习结果持久化回 `runtime_patch` 和更新后的 `flow_model_ir`。
- 已统一“真实业务确认”标准：
  - bootstrap probe 现在认可 `businessRecordIds` 作为显式业务证据。
  - `SubmissionService` 不再把“`queryStatus` 非 error”直接视为已确认。
  - `DeliveryOrchestratorService.queryStatus()` 只有拿到明确业务记录证据时才停止 fallback，否则继续尝试下一条查询路径。
- 已完成并通过的验证：
  - `corepack pnpm --dir /root/BPM_Agent/packages/shared-types build`
  - `corepack pnpm --dir /root/BPM_Agent/apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir /root/BPM_Agent/apps/worker exec tsc -p tsconfig.json --noEmit`
  - API 单测：`submission-status.util.spec.ts`、`submission.service.spec.ts`、`delivery-orchestrator.service.spec.ts`、`bootstrap-runtime-learning.service.spec.ts`、`bootstrap-runtime-probe-validation.service.spec.ts`、`url-network-submit.service.spec.ts`
  - Worker 单测：`bootstrap-runtime-gate.spec.ts`、`bootstrap.processor.spec.ts`
- 当前剩余未验证项：
  - 还没有在这轮代码上重新做一次真实 `url_example.txt` 初始化验证，因此“初始化学到可复用 `queryStatus` 链路并能真实回查业务记录”的闭环仍需实测确认。

## 2026-05-22 queryStatus 预执行分流修复
- 已定位一个真实执行缺陷：`UrlNetworkSubmitService.runPreflight()` 之前无论 `submit` 还是 `queryStatus` 都固定使用 `runtime.preflight`。
- 这会导致 URL `queryStatus` 运行时错误重放提交前置步骤，而不是执行查询步骤或直接发查询请求。
- 已改为：
  - `submit` 继续使用 `runtime.preflight`
  - `queryStatus` 优先使用 `pageFlow.definition.actions.queryStatus.steps`
  - 如果查询动作没有步骤，则直接跳过 preflight
- 已补回归测试并通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 下一步是重启当前服务并重新用 `url_example.txt` 发起真实 bootstrap，确认 query 阶段是否已摆脱 submit preflight 超时。

## 2026-05-23 02:44:27 真实字段回读与浏览器 queryStatus 证据透传
- 已补齐通用字段真实回读模型：字段契约只有在 `readback_verified`、`request_binding`、`system_derived` 或 `readonly` 等强证据存在时才会被视为 runtime-verified；普通 DOM 命中/步骤执行不再足够。
- 已把浏览器 `queryStatus` 中 `verify_business_record_readback` 产出的 `businessRecordExists/businessRecordId/businessRecordIds` 从 `extractedValues` 升格到 `PageFlowExecutionResult`，并在 `PageFlowDeliveryService` 中透传到 `StatusResult` 和 packet output。
- 这次改动不写流程、字段、系统特判；只定义通用证据结构和真值传播标准。
- 验证通过：
- `corepack pnpm --dir packages/shared-types build`
- `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
- `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec jest src/modules/adapter-runtime/browser-page-flow-executor.spec.ts src/modules/delivery-runtime/page-flow-delivery.service.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
- `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
- `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/delivery-orchestrator.service.spec.ts --runInBand`
- 剩余：需要重启当前服务后，用 `url_example.txt` 做一次真实业务 runtime 初始化验证，确认真实 queryStatus 回读链路能闭环发布。

## 2026-05-25 初始化门禁与部分发布收紧
- 已把批量初始化的发布决策收紧为全量通过才可发布：只要同批次内存在 blocked/failed 流程，就不再产出可发布流程集合，避免 `PARTIALLY_PUBLISHED` 被当成可用链路。
- 已把 API / worker / 前端中会把 `PARTIALLY_PUBLISHED` 当成可复用成功来源的查询入口收紧到 `PUBLISHED`，历史 partial 只保留为旧任务展示和重激活处理，不再参与可用链路学习。
- 已把字段升级门禁收紧为强证据优先：只有 `readback_verified`、`system_derived`、`readonly` 和同等强度证据可进入 runtime_verified；单独的 `request_binding` 不再足以升级可编辑字段。
- 已补充并通过相关单测和类型检查：
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-learning.service.spec.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
  - `apps/api` / `apps/worker` / `apps/web` TypeScript 检查
- 当前仍未做真实业务系统的 `url_example.txt` 运行时初始化复测，本轮只完成了本地门禁收紧和回归验证。

## 2026-05-25 用户输入错误透出
- 已开始处理用户要求：初始化或单个添加流程失败时，如果是用户传入材料/参数问题，需要把具体问题返回给用户。
- 初步定位入口：
  - 初始化：`apps/api/src/modules/bootstrap/bootstrap.service.ts` 与 `apps/web/src/app/bootstrap/BootstrapContent.tsx`
  - 单个添加流程：`apps/api/src/modules/process-library/process-library.service.ts`、`apps/api/src/modules/process-library/process-library-authoring.util.ts` 与 `apps/web/src/app/process-library/ProcessLibraryContent.tsx`
- 已实现：
  - API 全局异常过滤器对 HTTP 400 返回 `code=USER_INPUT_INVALID`、`userMessage` 和 `issues`。
  - 前端新增 `extractApiErrorMessage()`，将数组/结构化错误整理成可读中文，而不是显示 JSON。
  - 初始化列表和详情展示 `lastError/stalledReason`，用户能直接看到失败原因。
  - Worker 对“未识别业务流程”写入中文可修复原因；校验失败中参数/模板/提交接口类问题会汇总为“用户传入的初始化材料存在问题”。
- 已补测试：
  - `apps/api/src/modules/common/all-exceptions.filter.spec.ts`
  - `apps/web/src/app/lib/api-client.test.ts`
  - 更新 `apps/worker/src/processors/bootstrap.processor.spec.ts` 相关断言
- 验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/common/all-exceptions.filter.spec.ts --runInBand`
  - `corepack pnpm --dir apps/web exec jest src/app/lib/api-client.test.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/web exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`

## 2026-05-25 初始化字段网络契约增强
- 已修改共享字段契约和 worker 契约类型：
  - 增加 `readbackPath`
  - 扩展 `verificationStatus` 支持 `request_verified` / `business_verified`
  - `applyNetworkFieldContractsToPayload(...)` 支持 patch 嵌套 JSON 字符串体
- 已修改 `BootstrapRuntimeProbeValidationService`：
  - `buildExecutionResult(...)` 现在把本次初始化试跑 `formData` 传入字段探针判定
  - `buildFieldProbeResults(...)` 新增两类真实证据：
    - `requestVerified`：字段试跑值真实出现在终态 submit 请求中
    - `businessVerified`：字段试跑值真实出现在业务系统 query/readback 结果中
  - 当 `requestVerified && businessVerified` 成立时，自动补出可发布 `requestPatches`，并把字段契约升级到 `business_verified`
  - 选填字段也会参与初始化试跑值生成与字段探测，但运行时不改变“用户不填就不写业务系统”的逻辑
- 已修改浏览器只读回查 builtin：
  - `verify_business_record_readback` 支持 `expectedFields`
  - 输出 `fieldReadbackEvidence` / `fieldReadbackPaths`
- 已补回归测试：
  - API：验证“请求写入 + 业务回查字段值”可升级为 publishable network contract
  - Worker：验证 network contract 可以 patch 嵌套 JSON 字符串体
- 本轮验证结果：
  - `corepack pnpm --dir packages/shared-types build`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap-runtime-prober.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`

## 2026-05-25 独立字段探针执行器接入
- 已新增 `BootstrapRuntimeFieldProbeExecutorService`：
  - 消费 `fieldProbeResults` 中的 `needs_probe/blocked` 字段
  - 顺序构造通用字段探针步骤
  - 仅在真实观测到字段写入/选择/上传证据后，才把该探针步骤累积进后续探测和最终 consolidation run
- 已将执行器接入 `BootstrapRuntimeProbeValidationService.validatePageFlowRuntime()`：
  - 首轮 page-flow probe 结束后，若仍有字段覆盖缺口，会自动触发独立字段探针执行器
  - 若执行器拿到新的最终 probe execution，则使用新的 submit/query 结果重算最终 runtime validation verdict
  - 已将各次字段探针的 `field_probe` 尝试记录与对应的真实 submit/query 尝试聚合到最终 `probeAttempts`
- 已新增/更新回归测试：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
- 本轮验证通过：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`

## 2026-05-25 真实初始化测试记录
- 真实创建初始化任务脚本 `node .tmp/run-local-url-bootstrap.js` 成功返回 job：
  - `9b55d6c0-cef3-4ed1-8322-e2879c7f2fa6`
- 同一 job 后续轮询状态为 `VALIDATING`，当前停留在：
  - `正在校验流程 1/3: 科员请假申请，当前已产出 0/3 条校验结果`
- `node scripts/dev.js --mode=start --apps=api,web,worker` 返回启动失败：
  - `api: port 3001 is already in use`
  - `web: port 3000 is already in use`

## 2026-05-25 初始化失败原因与架构问题复核
- 已对 job `9b55d6c0-cef3-4ed1-8322-e2879c7f2fa6` 的 DB artifact 做二次下钻：
  - `bootstrap_jobs.status = PARTIALLY_PUBLISHED`
  - `runtime_contract:pre_publish` 明确只允许发布 `flow_fe0e50d9`
  - `critic_report:flow_5773afc6` 与 `critic_report:flow_e7744a57` 明确阻断原因都是 completeness gate，不是业务未提交
- 已确认 `科员请假申请` 的真实问题：
  - `开始日期 / 结束日期` 已落到真实字段 `#field0005 / #field0006`
  - 但 runtime contract 只有 `dom_binding + located`，没有 `readback_verified`
  - declared coverage 仍显示 `filled=false`，因此被 gate 拦下
- 已确认 `信访登记` 的真实问题：
  - 9 个声明字段未通过强验证
  - 4 个选择类字段 `访件来源 / 信访人员类别 / 事件类别 / 重要程度` 已有 `dom_binding + option_binding`，但 readback 仍回成标签文字
  - 多个文本/日期字段 readback 为空或回成标签，而不是真实输入值
- 已从源码确认当前架构的 8 个关键缺陷：
  - 字段语义键与真实业务字段键分裂，后续靠 identity 模糊归并
  - identity index 同时使用 `fieldKey/label/id/name/selector/placeholder`，且允许稳定前缀匹配
  - 建模层 `runtime_verified` 与运行验证层 `runtime_verified` 标准不一致
  - declared coverage 只保留强通过结果，中间态丢失
  - field probe 没有精确 selector 时会退回纯文本标签定位
  - field probe 会同时注入 preflight 与 submit steps
  - field probe 只要“观察到填过”就会保留步骤，不要求 readback 真正确认
  - 浏览器 readback 对复杂日期/select 包装控件仍是统一 `extract()`，缺少控件族专用回读策略

## 2026-05-27 真实数据测试前置检查
- live API 健康检查：`GET http://localhost:3001/api/v1/health -> 200 OK`。
- 当前 `.logs/current/session.json` 仍是旧会话 `2026-05-07-131203_dev_api-worker-web`，`endedAt` 已存在，说明当前没有新建测试会话日志。
- `.logs/current/diagnostics/runtime-diagnostics.jsonl` 里可见的是历史 LLM 调用记录，不是本次实时业务提交日志。
- 计划：直接跑现有真实数据入口，记录当前接口、runtime、业务回读是否一致。

## 2026-05-27 真实数据测试结果
- 入口：`node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`
- 创建的 job：`4fed1592-f930-46ca-b3cd-f62e90f989c6`
- 最终状态：`PARTIALLY_PUBLISHED`
- 结果：3 个流程全部跑完，但只有 1 个流程真正发布通过，2 个流程被阻塞。
- 发布通过：`西安工程大学用印申请单`，业务系统回读确认成功。
- 阻塞 1：`科员请假申请`，`开始日期`、`结束日期` 未真正达到 `readback_verified`。
- 阻塞 2：`信访登记`，多项字段仍停留在生成值/未真正 runtime 填写状态。
- 结论：当前真实 runtime 已能到达业务系统并查询回读，但并未达到 3/3 全部可发布。

## 2026-05-27 探针架构调用链核对
- 真实 bootstrap 校验确实会调用新的 API 探针服务：
  - worker 通过 [bootstrap.processor.ts](/root/BPM_Agent/apps/worker/src/processors/bootstrap.processor.ts:6223) 调 `/api/v1/bootstrap/internal/runtime-validate`
  - API controller 入口在 [bootstrap.controller.ts](/root/BPM_Agent/apps/api/src/modules/bootstrap/bootstrap.controller.ts:20)
  - 实际服务入口在 [bootstrap-runtime-probe-validation.service.ts](/root/BPM_Agent/apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts:153)
  - 新字段探针二次执行入口在 [bootstrap-runtime-probe-validation.service.ts](/root/BPM_Agent/apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts:757)
  - 真正执行 `field_probe_queue` 的是 [bootstrap-runtime-field-probe-executor.service.ts](/root/BPM_Agent/apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts:101)
- 结论：不是“改了 A，实际运行走 B”的完全错链问题；新探针代码块确实被用了。
- 但存在残留/重复逻辑，容易造成“看起来还是旧逻辑”的现象：
  - `probeSummary` 仍只统计 `submit/status_query`，不统计 `field_probe`，见 [bootstrap-runtime-probe-validation.service.ts](/root/BPM_Agent/apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts:1905)
  - `page_flow_validation_progress.latestResult` 会在“运行中”阶段复用前一个已完成流程的结果，导致报告交叉污染，见 [bootstrap.processor.ts](/root/BPM_Agent/apps/worker/src/processors/bootstrap.processor.ts:1201)
  - API 侧已经实际执行过字段探针；worker 侧仍会再生成一份 `field_probe_queue` patch 作为阻塞摘要，见 [runtime.agent.ts](/root/BPM_Agent/apps/worker/src/bootstrap-runtime/agents/runtime.agent.ts:955)。这不是实际执行器，但名称相同，容易误判成旧逻辑仍在主导。

## 2026-05-27 探针残留清理完成
- 已清理 `probeSummary` 结构残留：
  - 新增 `fieldProbeAttempts`
  - `confirmedBy` 允许返回 `field_probe`
  - 已同步 API / worker / contract / orchestrator 类型
- 已清理校验进度报告串味：
  - `page_flow_validation_progress.latestResult` 仅在 `completed` 阶段写入
  - `running` 阶段不再复用上一条流程结果
- 已清理 worker 侧误导性的重复摘要：
  - `runtime.agent` 不再单独生成 `patchType = field_probe_queue`
  - 仍保留 `validation_summary.fieldProbeSummary` 与 `fieldProbeResults` 作为字段探测结论摘要
  - 说明文案从“生成后续探测任务”改成“输出字段探测结论”
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`

## 2026-05-27 真实初始化复测
- 入口：`node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`
- 新任务：`e94c3cab-7f54-4acc-8ce5-1cd7b87110c8`
- 最终状态：`PARTIALLY_PUBLISHED`
- 报告摘要：`Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 进度结果：
  - `科员请假申请`：`param_error`
  - `西安工程大学用印申请单`：通过
  - `信访登记`：`param_error`
- 这次复测确认：清理残留后，报告展示更干净，但真实字段探测缺口仍然集中在日期、下拉、选人和联动字段。

## 2026-05-27 协议链路补齐
- 补齐了字段层协议回流：
  - `bootstrap.processor` 在运行时绑定字段时，会把 `interactionProtocol` / `readbackProtocol` 写入 `verification.runtimeContract`
  - `bootstrap-runtime-field-probe-executor` 在生成 probe step 时，会把协议注入到 `step.options.__runtime`
  - `browser-action-executor` 会把协议写回 `PageFlowExecutedStep.fieldOutcome`
  - `BrowserFieldOutcome` / `PageFlowExecutedStep.fieldOutcome` 类型已同步协议字段
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`

## 2026-05-27 真实初始化复测（最新）
- 入口：`node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`
- 新任务：`065746ab-1db7-4a78-8cda-8291deecee49`
- 最终状态：`PARTIALLY_PUBLISHED`
- 报告摘要：`Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 通过：
  - `西安工程大学用印申请单`
  - 业务系统真实回读确认成功，流程可发布
- 阻断 1：
  - `科员请假申请`
  - 真实提交与业务回读已到达，但 `开始日期`、`结束日期` 仍只停留在语义识别结果，未完成真实字段契约验证
- 阻断 2：
  - `信访登记`
  - `访件来源`、`信访人员类别`、`事件类别`、`重要程度` 仍只停留在语义识别结果
  - 同时仍有 10 个字段 DOM 绑定不唯一，需要继续稳定化字段定位

## 2026-05-28 网络层业务语义确认调整
- 用户确认：不能要求所有业务系统都提供可靠的提交后查询/回读路径；允许以网络层确认作为真实成功标准。
- 已明确新标准：HTTP 200 不等于成功；必须是终态业务请求，且响应中有正向业务语义证据、无负向信号、并能提取业务记录标识。
- 已修复运行时提交状态：
  - `saveDraft` / `endSaveDraft` 等强草稿信号优先级高于错误的 `submitted` 标记。
  - `queryStatus` 失败或缺失时，如果 submit 网络响应具备业务真值和记录 ID，可确认 `draft_saved` 或 `submitted`。
  - URL 网络提交元数据不再在缺少明确终态证据时默认写入 `completionKind: submitted`。
- 已修复初始化/流程库发布：
  - 不再把 direct-link URL 流程强制标记为 `submitted`。
  - `normalizeDirectLinkPageFlowDefinition` 不再在没有明确证据时默认写入 `completionKind: submitted`。
- 已验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/common/submission-status.util.spec.ts src/modules/submission/submission.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir packages/shared-types build`

## 2026-05-28 16:50 CST runtime probe 二次收敛
- 这轮先基于任务 `02dafc77-d0ce-447e-9cd5-ae48dc262ec9` 的真实证据继续收敛，不先跑真实 OA 复测。
- 已确认两个结构性问题：
  - 字段探针队列在没有 final consolidation 的情况下，会把最近一次真实探测结果丢掉，导致“探过但结果没进入主评估”。
  - 复杂控件字段即使在浏览器 outcome 中已经表现为 `checkbox/upload/picker/date`，也可能被旧的 `direct_input/structured_value` 显式协议锁死，下一轮继续按错误方式探测。
- 已完成代码修改：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
  - 对应 spec 文件
- 本轮通用改动：
  - `field_probe_queue` 现在增加 `latestProbeExecution`，即使没有 final consolidation，也能把最近一次真实探测执行结果回流到主验证层继续评估。
  - `retryFieldProbeQueueIfNeeded(...)` 现在优先取 `finalProbeExecution`，缺失时回退到 `latestProbeExecution`。
  - 复杂控件协议推断改成“真实控件家族优先于陈旧显式协议”，避免 checkbox/upload/picker/date 被旧 `direct_input/structured_value` 锁死。
  - 默认 `DEFAULT_RUNTIME_PROBE_TIMEOUT_MS` 从 `120000` 提升到 `240000`，原因是最新真实证据表明 SSO 登录和双跳转就可能耗掉接近 120 秒，导致字段探测尚未展开就被统一 timeout 切断。
- 已通过本地验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 下一步：
  - 重启 `api/web/worker`
  - 用 `url_example.txt` 再跑一次真实初始化
  - 对比关注：
    - `科员请假申请` 是否不再在登录/双跳转后被 120 秒统一超时切断
    - `西安工程大学用印申请单` 的复选字段探测结果是否真正回流主评估
    - `信访登记` 的附件与选填字段是否仍被整轮 runtime timeout 吞没

## 2026-05-29 真实初始化阻塞继续收敛
- 已确认任务 `2688a1ea-206a-46ec-aa5e-17fa89ed51f0` 最终状态不是卡住，而是 `VALIDATION_FAILED`。
- 当前真实阻塞已收敛为两个通用问题：
  - `西安工程大学用印申请单`：多选 `用印类型` 存在“部分勾选后提前成功”的风险。
  - `信访登记`：失败字段会继续复用弱读回 selector，例如读回值只是字段标签本身的 `_format` 输入，导致在错误入口上反复重试。
- 本轮已完成的通用修正：
  - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
    - `choice_group` 的前置多策略写入现在统一要求“整组真实读回验证通过”后才能返回成功。
    - 若只勾选到部分值，会继续换后续策略，不再把部分命中当完成。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - `nextProbePlan` 不再继续沿用“读回值仅等于字段标签、且与请求值不一致”的弱 selector。
    - 对非日期类文本字段，`_format` selector 在弱读回失败时会被降级，不再默认复用。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`
    - 当字段没有任何确定性候选时，即使 `needsLlm=false`，也允许进入受限 ReAct fallback 重新从页面真相中选入口。
- 本轮已通过本地验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 下一步：
  - 重启服务。
  - 用 `url_example.txt` 重新发起真实初始化。
  - 重点观察：
    - 用印流程 `field_3=用印类型` 是否从 `needs_probe` 进入 `readback_verified`
    - 信访流程 `field_1/field_8` 是否不再复用 `#field0003_format/#field0007_format`
## 2026-05-29 15:xx CST API 真值链路修正
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - `buildExecutionResult(...)` 改为先构建首轮 `fieldProbeResults`，再把 probe 真值回写到 `runtimeFieldContracts`，随后用增强后的 contracts 重新计算 `declaredFieldCoverage` 与最终 `fieldProbeResults`。
  - 新增 `mergeProbeVerifiedFieldContracts(...)`，不再只接纳 `requestVerified + requestPath` 的字段；只要 probe 已 `verified`，且具备 readback/business/system/readonly 证据，就可回写成 publishable runtime contract。
  - `findFieldValueEvidenceInStatusReadback(...)` 现在通过 `buildStatusReadbackCandidates(...)` 过滤状态结果，递归剔除 `learnedQueryRuntime / expectedFields / executedSteps / stepResults` 等系统自生成字段，避免字段回查自证成功。
- 修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`：
  - 新增用例，验证 `learnedQueryRuntime.expectedFields` 不会被当作真实字段回查证据。
  - 新增用例，验证无 request patch 但有 probe/readback 真值的字段仍可升级到 runtime contract。
- 修改 `url_example.txt`：把 `信访登记` 样例中的 `登记耽误` 修正为 `登记单位`，避免测试样例自身漏传字段。
- 验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-29 复杂控件字段级读回增强启动
- 当前剩余问题不是 submit/query 主链路，而是复杂控件字段值回读证据弱：
  - `verify_business_record_readback` 只用 `expectedFields` 做整页文本包含判断；
  - 没有优先按字段 selector/id/name/label/readback 协议定位控件或附近容器；
  - 多选字段和附件字段容易出现“整页有部分文本/文件名，但无法证明属于该字段”的问题。
- 本轮计划先改通用读回层：
  - `mergeDynamicReadbackExpectedFields(...)` 给 verifier 传入控件类型、协议、selector/id/name/readbackPath 等上下文；
  - `VERIFY_BUSINESS_RECORD_READBACK_SCRIPT` 先按字段目标 DOM/控件/语义容器采样，再保留 document.text 弱兜底；
  - API 验证层继续只接受字段值全量命中，避免部分多选或整页杂讯变成伪成功。

## 2026-05-29 复杂控件字段级读回增强完成
- 已完成通用读回增强，不写任何流程/系统/字段名特判：
  - 动态 queryStatus 回读步骤现在会携带字段 `controlType/multiple/selector/id/name/readbackPath/interactionProtocol/readbackProtocol`；
  - `verify_business_record_readback` 会先按字段目标控件、控件附近语义容器读取值；
  - 若没有目标控件命中，会尝试“字段标签附近文本”作为字段级证据；
  - 对 `choice/file/upload/select/checkbox/radio/picker` 等复杂字段，不再使用无标签上下文的整页文本作为字段证据，避免附件名或选项文本出现在页面别处时伪成功；
  - 多值字段仍要求所有期望值同时命中，避免多选只读回一项却被当完成。
- 已通过本地验证：
  - `corepack pnpm --dir apps/api exec jest --config jest.config.js src/modules/browser-runtime/browser-evaluate-builtin-registry.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest --config jest.config.js src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 尚未执行真实初始化复测；下一步可在用户确认后重启服务并跑 `url_example.txt`，观察用印多选、信访附件/选项字段是否从 `field_verification_incomplete` 收敛。

## 2026-05-29 22:51 CST 真实初始化复测记录
- 启动方式：`node scripts/dev.js --mode=start --apps=api,web,worker`。
- 健康检查：
  - API `/api/v1/health` 返回 `ok`，database/redis/worker 均为 `ok`。
  - nginx `http://127.0.0.1/` 返回登录页 307，不再是 502。
- 测试入口：`node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`。
- 本次 job：
  - `bootstrapJobId = b4c4900a-bcac-4546-a546-180b17d7a3d8`
  - `queueJobId = d7480b76-b1f2-407f-905d-d92864f8b21d`
- 终态：
  - `status = VALIDATION_FAILED`
  - `currentStage = VALIDATION_FAILED`
  - `lastError = 当前批次仅部分流程通过真实运行验证。为避免部分发布造成伪可用，全部流程保持阻断并继续补齐验证。`
- 流程级结果：
  - `科员请假申请 / flow_5773afc6`：passed，5/5 字段 verified，query evidence 成立。
  - `西安工程大学用印申请单 / flow_fe0e50d9`：passed，3/3 字段 verified；`用印类型` 已从阻断项收敛，业务回查补足多选字段证据。
  - `信访登记 / flow_e7744a57`：partial，17 个字段中 14 个 verified，3 个仍需 probe：`field_1 登记人`、`field_3 材料附件`、`field_8 信访日期`。
- 关键失败证据：
  - `登记人` 命中 `#field0003_format`，读回值是字段标签“登记人”，不是请求值“刘兴伟”。
  - `信访日期` 命中 `#field0007_format`，读回值是字段标签“信访日期”，不是请求值 `2026-04-25`。
  - `材料附件` 有 upload binding，但 uploaded listing 读回为页面配置/杂讯文本，未读到 `材料附件.pdf`。
- 本次测试结论：
  - 复杂字段读回增强没有造成伪成功，整批次仍因未全量验证而阻断发布。
  - 相比上轮，`西安工程大学用印申请单` 多选字段已不再阻断。
  - 剩余问题集中在 `信访登记` 的格式化展示节点误绑定和附件上传后列表读回定位。

## 2026-05-30 通用字段验证修复启动
- 本轮接手后确认当前目标不是降低初始化标准，而是修复验证层遗漏真实业务证据和误采弱 DOM 证据的问题。
- 待修复的通用问题：
  - 终态 submit 由多请求组成时，字段值可能出现在 `submitCaptureEvents` 的中间业务请求中，当前只检查最终 selected request 会漏判。
  - `_format` / 标签展示节点可能被当成真实输入/读回节点，导致读回值等于字段标签却参与后续探测。
  - 多个声明字段共用同一个弱 selector 时，不能仅凭该 selector 发布字段契约，必须有独立强网络或读回证据。
  - 字段探测队列如果没有 final/latest execution，当前可能丢失尝试记录，诊断看起来像没有探测过。
- 本轮约束：不写流程、字段、学校系统或测试样例定制逻辑；真实初始化测试等用户明确要求后再跑。

## 2026-05-30 通用字段验证修复完成
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - 字段 request evidence 现在会同时检查最终请求和 `submitCaptureEvents/submitCaptureCandidates` 中的捕获请求。
  - 捕获请求支持 `fields/rawBody/query/headers` 取证，`rawBody` 支持 JSON 和表单编码解析。
  - 从捕获请求得到的 evidence 只用于验证字段确实进入网络链路，不会生成不可执行的 `requestPatch`。
  - 标签回显型读回（读回值等于字段标签且不等于请求值）不再算强读回；覆盖率合并层和字段探针层都已套用该规则。
  - 多个声明字段共享同一 selector 时，不能再仅靠该 selector 的 DOM readback 放行，必须有业务网络/回读等更强证据。
  - 字段探针队列即使没有 `finalProbeExecution/latestProbeExecution`，也会把尝试记录回灌到 `probeAttempts`，避免诊断显示“没有探过”。
- 已新增回归测试：
  - 捕获到的中间提交请求可验证字段值。
  - 捕获请求体中的附件文件名可作为字段网络证据。
  - 标签回显不能作为强读回。
  - 共享 selector 不能作为多个字段的独立 DOM 验证。
  - 无最终执行结果的字段探针队列仍保留尝试记录。
- 已通过验证：
  - `corepack pnpm --dir apps/api exec jest --config jest.config.js src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 本轮未执行真实业务初始化复测。

## 2026-05-30 真实初始化复测结果
- 已按正式 `start` 模式重新 build 并启动 `api/web/worker`，避免用旧 `dist` 产物复测。
- 复测入口：`node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`。
- 本次 job：`54a06711-3167-43df-8b7b-e3648190c386`，queue job：`73dc82d0-92f4-4852-b2b1-15c57802169e`。
- 终态：`VALIDATION_FAILED`，原因仍是“仅部分流程通过真实运行验证，为避免部分发布造成伪可用，全部流程保持阻断”。
- 结果：
  - `flow_5773afc6 / 科员请假申请`：通过。
  - `flow_fe0e50d9 / 西安工程大学用印申请单`：通过。
  - `flow_e7744a57 / 信访登记`：部分通过，17 个字段中 11 个 verified，6 个 needs_probe。
- 与上次相比：
  - `材料附件` 已 verified，网络/业务证据成立。
  - `信访日期` 已 verified，网络/业务证据成立。
  - `信访登记` 剩余阻断从上次 3 个旧问题变成 6 个字段契约稳定性问题，主要来自 selector 不唯一和标签/结构化读回不能形成可发布契约。
- 当前剩余未验证字段：
  - `登记人`：读回值仍为字段标签“登记人”，不是样例值“刘兴伟”。
  - `登记部门`：写入/读回值匹配，但 selector 为 `#field0003`，与其他字段存在共享绑定，不能作为稳定独立契约。
  - `登记单位`：写入/读回值匹配，但 selector 同为 `#field0003`，且 LLM repair 日志显示没有安全候选能直接定位“登记单位”。
  - `信访标题`、`信访人诉求`：读回值匹配，但 selector 是泛化 `input:nth-of-type(1)` 路径，缺少稳定字段身份。
  - `问题发生地`：读回值匹配，但 selector 是泛化 `textarea:nth-of-type(1)` 路径，缺少稳定字段身份。
- 复测中还观察到 API stderr 有 Tesseract OCR 语言包加载失败提示；该问题未直接导致本次 job fail，但会影响 OCR 兜底稳定性。

## 2026-05-30 02:48 CST 删除默认字段后的真实初始化复查
- 用户已从 `url_example.txt` 的信访登记样例中删除 `登记人 / 登记部门 / 登记单位`。
- 重新真实初始化 job：`d18a4db5-d2d6-41a5-a893-406e06ce8c47`。
- 终态：`VALIDATION_FAILED`，原因仍是同批次只有部分流程通过，为避免伪可用阻断发布。
- 结果：
  - `flow_5773afc6 / 科员请假申请`：passed，5/5 字段 verified。
  - `flow_fe0e50d9 / 西安工程大学用印申请单`：passed，3/3 字段 verified。
  - `flow_e7744a57 / 信访登记`：partial，14 个字段中 11 个 verified，3 个 needs_probe。
- 删除字段效果：
  - `登记人 / 登记部门 / 登记单位` 不再出现在字段、步骤、测试样例和阻断项中。
- 当前剩余阻断字段：
  - `信访标题`
  - `信访人诉求`
  - `问题发生地`
- 关键证据：
  - 终态请求包含真实 `saveOrUpdate` 和 `saveDraft`，不是按钮未点击。
  - `saveOrUpdate.rawBody` 中不包含 `信访标题示例 / 信访人诉求示例 / 问题发生地示例`，但包含 `张三 / 谈合作 / 材料附件.pdf`。
  - `fieldProbeResults` 中这 3 个字段 `requestVerified=false`、`businessVerified=false`、`readbackVerified=false`，阻断原因为 `runtime_field_lacks_strong_verification`。
  - 浏览器 `fieldOutcomes` 显示这 3 个字段 DOM 读回匹配，但 selector 与其他字段共享：普通文本字段共用同一个 `input:nth-of-type(1)` 路径，文本域字段共用同一个 `textarea:nth-of-type(1)` 路径。
  - `runtime_patch:flow_e7744a57` 只生成 11 个可发布字段补丁，未生成这 3 个字段的补丁。
- 结论：
  - 本次失败不是模板中三个默认字段导致。
  - 剩余失败根因是字段探针只能证明页面 DOM 被写入，不能证明这些字段写入了业务系统真实 `formmain_0650` 数据模型；因此 gate 正确阻断，没有伪发布。

## 2026-05-30 字段探针真实请求证据修复
- 本轮按通用方案修复，未写流程名、字段名、学校系统 URL 或具体 `field00xx` 特判。
- 修改 `BootstrapRuntimeFieldProbeExecutorService`：
  - 字段探针如果捕获到最终提交请求，不再因为 DOM readback 成功就确认字段。
  - 只有字段值真实出现在捕获到的提交请求目标中，才把该 probe candidate 视为 confirmed。
  - probe attempt 详情新增 `requestVerified / requestPath / submitRequestObserved`，便于后续诊断“页面填了但请求没带上”的场景。
  - 下一轮探针候选支持携带 `elementRef`，优先用元素引用避免重复命中泛化 selector。
- 修改 `BootstrapRuntimeProbeValidationService`：
  - `nextProbePlan.candidateHints` 透传上一次真实执行的 `elementRef`。
  - 请求值匹配收紧，不再允许 `expected.includes(actual)` 这类短值误判；例如请求里只有 `1` 不能证明手机号 `13800000000` 已进入请求。
- 新增回归测试：
  - DOM 读回成功但最终业务请求缺少字段值时，字段探针不能确认。
  - 短值包含关系不能作为 request evidence。
- 已通过验证：
  - `corepack pnpm --dir apps/api exec jest --config jest.config.js src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest --config jest.config.js src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `git diff --check -- apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
- 尚未重新跑真实初始化；下一步如果用户同意，可重启服务后用 `url_example.txt` 复测，观察 `信访标题 / 信访人诉求 / 问题发生地` 是否能进入最终 `saveOrUpdate` 请求。

## 2026-05-30 04:26 CST 字段复探证据回流与批次失败列表修复
- 已修改 `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`：
  - `buildFieldProbeResults(...)` 新增消费整轮 `probeAttempts`，把字段队列复探成功后的 `requestVerified / readbackVerified / queryPacketSuccess` 归一化为字段级强证据。
  - shared-selector 冲突判断从“仅 selector”升级为“selector + elementRef/fieldId/fieldName 更强身份优先”，避免多个字段共用通用 selector 时把已唯一命中的字段继续误判为 `needs_probe`。
- 已修改 `apps/worker/src/processors/bootstrap.processor.ts`：
  - `failedProcessCodes` 不再通过“批次 publish gate 的 allow list”反推，而是直接基于最终 `validationSummary.validationResults.overall !== passed` 生成。
  - 解决 mixed batch 下 `validation_decision:runtime_outcome` 把已通过流程也记成失败的问题。
- 新增回归测试：
  - `bootstrap-runtime-probe-validation.service.spec.ts`
    - shared selector 但具备更强唯一字段身份时允许通过
    - queue field-probe 确认成功后必须升级字段为 `verified`
  - `bootstrap.processor.spec.ts`
    - 整批阻断时 `failedProcessCodes` 只记录真实阻断流程
- 已验证通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
- 下一步：
  - 重启 `api/web/worker`
  - 重新执行 `node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt`
  - 检查 `validation_decision:pre_publish`、`validation_decision:runtime_outcome`、`field_probe:*:runtime_result` 是否真正收敛到只剩真实阻断。

## 2026-05-30 检修与结果落地链补齐
- 已完成检修：确认 `fieldContracts / flowBlueprint` 已在 API probe result 中生成，但原先只停留在结果层，没有完整进入 worker 发布契约和流程库 runtimeValidation 读入链。
- 已修改：
  - `apps/worker/src/bootstrap-runtime/contracts/bootstrap-runtime.types.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-orchestrator.service.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`
  - `apps/api/src/modules/process-library/process-library.service.ts`
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.spec.ts`
- 已补齐：
  - `runtime_contract` 顶层现在携带 `fieldContracts` 和 `flowBlueprint`
  - `process-library` 的 `runtimeValidation.runtimeContract` 现在也携带 `fieldContracts` 和 `flowBlueprint`
- 已验证：
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec jest --runInBand src/bootstrap-runtime/bootstrap-publisher.service.spec.ts`
  - `corepack pnpm -C /root/BPM_Agent/apps/api exec tsc --noEmit`

## 2026-05-30 字段复探结果收敛与 worker 透传修复
- 本轮先查清了真实任务 `d0404746-57a6-46bd-871c-3647f6f4aeeb` 的最终状态和产物，不再盲改：
  - `bootstrap_jobs` 实际已从 `VALIDATING` 正常收尾到 `VALIDATION_FAILED`，不是主任务卡死。
  - `runtime_contract:pre_publish` 已生成，但顶层 `fieldContracts` 仍为空。
  - `runtime_evidence:runtime_validation` 中 `flow_e7744a57 / 信访登记` 被判为 `14/14 needs_probe`，与前面多轮 `field_probe:*:runtime_result` artifact 不一致。
- 已确认两个具体断链：
  - API 侧字段复探后，如果最后一次单字段探针触发新的 `submit:initialize` 超时，会把初始整单真实成功结果整体覆盖掉，导致前面真实 submit/query 证据丢失。
  - worker 侧 `ProcessValidationResult` 没有承接 `fieldContracts / flowBlueprint`，所以即便 API result 已生成，发布桥接与字段级 artifact 也拿不到。
- 已修改：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - 在 `validatePageFlowRuntime(...)` 中新增“初始整单执行 + 字段复探执行”合并逻辑。
    - 当满足“初始整单 submit 成功、字段复探存在 confirmed 字段、最后一次 refined submit 失败”时，保留初始整单真值，不再让单字段探针失败覆盖整单真实结果。
    - 同时把字段复探阶段新增的 `fieldOutcomes / filledFields / fieldProbeAttempts / submitCaptureEvents / submitCaptureCandidates / definition` 合并回初始整单 metadata，用于后续统一建模与 gate 判定。
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `ProcessValidationResult` 新增 `fieldContracts / flowBlueprint`。
    - 页流 runtime probe 结果写入 `validationResults` 时，正式透传 `fieldContracts / flowBlueprint`。
    - `persistRuntimeFieldProbeResults(...)` 写字段级 `runtime_result` artifact 时，也把整轮 `fieldContracts / flowBlueprint` 一并带入，避免字段 artifact 与运行时合同断裂。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
    - 新增回归：`preserves successful initial submit truth when confirmed field probe later times out`
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
    - 补充 `fieldContracts / flowBlueprint` 透传到字段级 artifact 的断言。
- 已通过本地验证：
  - `corepack pnpm -C /root/BPM_Agent/apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm -C /root/BPM_Agent/apps/api exec tsc --noEmit`
  - `corepack pnpm -C /root/BPM_Agent/apps/worker exec tsc --noEmit`
- 下一步：
  - 重启当前 `api/web/worker`
  - 用 `url_example.txt` 再跑一次真实初始化
  - 对比 `flow_e7744a57` 是否仍被最后一次单字段探针失败整体冲回 `14/14 needs_probe`

## 2026-05-31
- 深挖真实初始化任务 `b2fd54d2-acb7-4880-a867-f4355c5bf2cf`，未改代码，仅做源码与数据库/artifact 对位。
- 读取并核对了以下关键链路：
  - `apps/worker/src/processors/bootstrap.processor.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.ts`
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.ts`
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts`
- 当前已确认三条核心事实：
  - `信访登记` 真实 runtime 已执行，不是伪运行；问题在字段契约闭环
  - 字段复探事件没有稳定回流到字段级 artifact，导致 13 个字段统一落成 `runtime_field_not_observed`
  - 动态回查 `expectedFields.label` 发生业务语义漂移，进一步污染字段读回对账
- 当前未改动业务代码，下一步可直接根据这三条链路给出修复方案，而不是继续泛泛测试。
- 继续下钻后，又确认一个更直接的失败机制：
  - 字段复探队列实际只探了 `field_4/6/7/13`
  - `mergeFieldProbeRefinedExecution(...)` 在 `hasConfirmedFieldProbe=false` 时会直接采用 `refinedExecution.execution`
  - 导致初始整单 execution 中的大量字段证据被最后一次单字段复探 execution 覆盖
  - 这解释了为什么最终会出现“只有少数字段留痕，其余字段全部退化为 runtime_field_not_observed”
- 已完成第一轮通用修复并通过局部回归：
  - `mergeDynamicReadbackExpectedFields(...)` 现在优先使用定义中的声明字段名，不再让动态回查候选覆盖用户初始化字段名。
  - `mergeFieldProbeRefinedExecution(...)` 现在无论 refined submit 是否成功，都会先把 refined extractedValues 合并回 initial execution，再决定 queryResult 的取舍；不再让失败或部分成功的单字段复探覆盖掉整单证据。
  - 新增两条单测：
    - 动态回查 expectedFields 保留声明字段名
    - refined field probe execution 不再冲掉 initial execution 的 fieldOutcomes / submitCaptureEvents
  - 已验证：
    - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 对初始化 runtime 做了反证式结构审查，目标是确认“当前方案是否真能避免继续反复踩回同类问题”。
- 已确认最大结构性问题不是某个字段或某个页面，而是字段复探默认重复执行完整终态提交。
- 已形成正式重构方向：
  - 整单层只验证真实业务可达。
  - 字段层默认只做局部交互/中间请求/读回验证。
  - 聚合层统一单一字段状态机。
  - 批次层拆分 `runtime_reachable` 与 `contract_complete`。
- 已把这一轮反证结论和反例边界追加进 `findings.md`，作为后续真正动代码时的设计基线。

## 2026-05-31 start 模式运行产物排查
- 已对比 `apps/worker/src` 与 `apps/worker/dist`，确认当前正在运行的 `start` 模式 worker 仍在吃旧的 `dist/main.js` 产物。
- 直接证据：
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts` 已包含 `runtimeReachableFlowCodes / contractIncompleteFlowCodes / runtimeReachable / contractComplete`。
  - 但 `apps/worker/dist/bootstrap-runtime/bootstrap-publisher.service.js` 仍是旧逻辑：`blockedFlowCodes = 所有未 publishable 流程`，且没有新真值字段。
  - `apps/worker/dist/bootstrap-runtime/agents/critic.agent.js` 也仍是旧逻辑：只按 `publishable / blocked` 二分，没有 `runtimeReachable / contractComplete`。
  - 当前真实初始化任务 `3eca2d4d-4dfe-4af9-a0ff-c9d89058eae9` 产物中出现 `runtimeReachable=null`、`contractComplete=null`，并且 `runtime_contract:pre_publish.blockedFlowCodes` 重新包含已通过流程，与旧 `dist` 行为一致。
- 结论：
  - 这次真实任务里“新状态模型没有落到产物”不是源码逻辑回退，而是运行进程未吃到新构建产物。
- 下一步：
  - 重建 shared/apps 的 `dist`
  - 重启 `api/web/worker`
  - 用 `url_example.txt` 重新发起真实初始化复测

## 2026-05-31 真实真值链与字段 artifact 收口
- 针对最近真实初始化任务 `f9e090ff-415c-41a2-bddc-ec5dbaac3a6a` 继续做源码与 artifact 对位，已确认本轮剩余阻断至少有 3 个结构点：
  - `collectBusinessRecordEvidence(...)` 会把 `submitResult.submissionId / candidateCorrelationRecordIds` 等再次并回 `recordIds`，即使这些值是内部派生的 `RPA-*` 编号，也可能污染“真实业务记录已确认”链路。
  - `field_probe:*:runtime_result` artifact 里很多字段仍停留在初始 `fieldProbeResults`，没有吸收字段复探后的最终 `fieldContracts / probeAttempts` 真相，导致 artifact 看起来像“没探过”。
  - `CriticAgent` 在“部分流程可发布、部分流程仅 runtimeReachable 但 completeness 不完整”时，`decision=pass` 却仍输出“所有候选流程均已通过运行验证与 completeness gate”，文案与终态语义矛盾。
- 已完成源码修正：
  - `apps/api/src/modules/common/submission-status.util.ts`
    - `hasConfirmedStatusQueryBusinessTruth(...)` 现在要求状态查询结果里出现的是“外部业务记录标识”，内部派生的 `RPA-* / RPA-BROWSER-* / VISION-*` 编号不再被当作业务真值。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts`
    - `collectBusinessRecordEvidence(...)` 只汇总外部业务记录标识，不再把内部派生 `submissionId` 或 `candidateCorrelationRecordIds` 并进最终 `recordIds`。
  - `apps/worker/src/processors/bootstrap.processor.ts`
    - `persistRuntimeFieldProbeResults(...)` 现在会用 `fieldContracts + scoped probeAttempts` 重新校正字段级 `fieldProbe`，避免字段 artifact 停留在初始旧状态。
  - `apps/worker/src/bootstrap-runtime/agents/critic.agent.ts`
    - “部分可发布”场景下的 `reason` 改为准确描述“多少流程已通过 gate、多少流程仍 runtimeReachable 但 completeness 未补齐”，不再误报“全部通过”。
- 已补充并通过回归：
  - `apps/api/src/modules/common/submission-status.util.spec.ts`
    - 新增：内部 `RPA-*` 编号不会被当作状态查询 business truth。
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts`
    - 新增：`collectBusinessRecordEvidence(...)` 忽略内部派生业务编号。
  - `apps/worker/src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts`
    - 新增：部分可发布时 `CriticAgent.reason` 不再声称“所有流程均通过”。
  - `apps/worker/src/processors/bootstrap.processor.spec.ts`
    - 新增：字段 runtime artifact 优先反映最终 `fieldContracts` 真相，而不是旧 `fieldProbeResults`。
- 本地验证已通过：
  - `corepack pnpm --dir apps/api exec jest src/modules/common/submission-status.util.spec.ts src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
- 当前还没做新的真实 OA 初始化复测。
- 下一步：
  - 重启实际运行中的 `api/web/worker`
  - 用 `url_example.txt` 重新跑真实初始化
  - 核对 `flow_e7744a57` 是否从“伪业务真值 + 旧字段 artifact”切回真实状态

## 2026-06-03 提交执行慢/失败启动点定位
- 针对提交 `1dd9b5df-fcfc-43b5-8de5-049b51d77031`，查询 DB 确认状态为 `failed`，`oaSubmissionId` 为空，事件只有 `created` 和 `submit_failed`。
- 失败错误为 Playwright `browserType.launch` 180 秒超时，说明慢点发生在浏览器启动握手，不是业务系统提交或字段填写返回失败。
- 新增临时诊断脚本 `.tmp/trace-submit-launch-points.ts`，只执行启动点和安全 `goto`，不执行 `capture_form_submit`，避免触发“保存待发”。
- 诊断复测结果：
  - portal SSO bridge launch 成功，约 1599ms。
  - URL preflight BrowserTaskRuntime launch 成功，约 211ms。
  - 3 个安全 `goto` 均成功，到达 OA 新建页。
- 当前判断：原提交的 3 分半耗时来自实际服务当时浏览器启动握手超时；隔离复测未复现，需后续补生产级 launch 阶段日志、短超时与浏览器启动健康检查，避免一次 launch 卡满 180 秒。

## 2026-05-31 用印类型选择组回归初判
- 针对用户问题“之前架构不是解决了为什么又遇到”，已对比当前工作区与 `13d8b46` 旧快照。
- 结论不是旧选择组代码被完整删除，而是旧路径被新强校验包住后暴露出上下文断链：
  - 旧 `select(...)` 在 `trySelectChoiceOptionsFromCapturedElements / NearAnchor / ByValue / WithinResolvedContainer` 任一路径点击成功后直接返回 `choice_selected`。
  - 当前 `select(...)` 点击后新增 `verifyChoiceGroupSelection(...)`，只有验证通过才返回；该改动是为了避免伪成功，但要求 frame scope / targetHints / observedState 必须完整。
  - 最新失败 artifact 中 `field_3/用印类型` 的 `targetHints` 被压成 `[depth_limited]`，导致 `preferredFrameUrl=null`，而候选实际在 `frame-1`，说明新链路把旧路径依赖的 frame 上下文弄丢了。
  - 当前 page-truth 候选还只像单个 checkbox option 节点，而不是完整选择组模型，验证阶段很容易只看到一个选项或读不全多选状态。
- 因此回归本质是“旧能点中的选择能力还在，但新架构要求真实验证；验证所需运行时快照/选择组上下文被 sanitize/字段探针收敛链路损坏”，不是应该退回旧的无验证成功标准。
- 下一步修复应保持严格标准，通用修复两点：保留 runtime 消费用 `finalSnapshot` 完整结构；选择组从 frame scope + 字段标签发现同组 sibling options，并验证所有目标值，而不是依赖单个 option 节点。

## 2026-05-31 选择组回归通用修复
- 已完成通用修复，不回退到旧的“点到即成功”标准：
  - `UrlNetworkSubmitService.buildFailureDiagnostics(...)` 中 `preflight.finalSnapshot` 改为完整克隆保留，不再被 `sanitizeStructuredData` 深度压缩成 `[depth_limited]`。
  - `PageFlowDeliveryService` 的浏览器执行 metadata 保留完整 `finalSnapshot`，避免非 url-network 路径同样丢失 frame scope / targetHints。
  - `PlaywrightBrowserEngineAdapter.verifyChoiceGroupSelection(...)` 新增两级验证兜底：先从字段标签附近的 DOM 锚点读取目标选项选中状态，再从同一字段组的 captured sibling candidates 合并读回。
  - captured choice 候选筛选升级为 `fieldKey/label/text/targetHints/frame` 同组过滤，避免把其他 checkbox 混入，也避免只依赖单个选项节点。
- 已确认生产代码没有新增具体流程/学校/字段硬编码；具体中文业务名只存在既有或新增测试样例里。
- 已通过聚焦回归：
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/url-network-submit.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/delivery-runtime/page-flow-delivery.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
- 当前未执行真实 OA 初始化复测；下一步如需确认业务效果，应重启服务后跑一次真实初始化任务。

## 2026-06-01 去除截图/OCR成功链路
- 用户明确要求不要用截图/OCR判断字段成功，因为视觉链路不稳定且接近 RPA。
- 当前代码证据：
  - `browser-action-executor.ts` 在结构化字段读回失败时会调用元素截图和 OCR，并可将 OCR 匹配结果升级为 `readbackVerified=true`。
  - 这会让初始化字段成功链路混入视觉证据，与“网络层/结构化验证”目标冲突。
- 本轮目标：
  - 去除 OCR 作为字段成功依据。
  - 不降低校验标准；结构化 DOM 读回失败就暴露失败，由字段协议学习、表单序列化或网络请求差异来补强。
  - 不写流程/字段/系统硬编码。
- 已完成：
  - `BrowserActionExecutor` 不再在结构化读回失败后调用元素截图/OCR，也不再产生 `ocr_visual` 成功证据。
  - bootstrap 字段证据门禁不再接受 `ocr_visual` 作为 readback protocol。
  - Runtime agent 协议白名单移除 `ocr_visual`。
  - shared runtime field readback protocol 类型移除 `ocr_visual`。
  - 删除未引用的 `browser-ocr-readback.service.ts`，避免后续误接回字段成功链路。
- 已验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
- 当前结论：
  - 后续字段成功只能靠结构化 DOM 状态、表单序列化、网络请求差异和业务响应证据。
  - 多选/复选框剩余问题应继续走“选项文本 -> DOM 控件 -> 请求字段路径 -> 选中值”的通用映射探测，不再用截图证明选中。

## 2026-06-01 最新失败原因调查
- 查询最新 bootstrap job：`cd090fe3-792d-41d7-9f32-7255c02bafc3`，状态 `VALIDATION_FAILED`。
- 导出/读取报告 `.tmp/job-cd090fe3-report.json`，确认 3 个流程中 2 个 passed，`flow_fe0e50d9 / 西安工程大学用印申请单` partial。
- 定位唯一阻断字段：`field_3 / 用印类型`，原因是 `runtime_field_lacks_strong_verification`。
- 检查提交捕获事件：业务 `saveOrUpdate` 请求包含 `field0053=1`、`field0054=1` 和附件记录，但当前系统没有证明这两个请求字段对应 `党委公章`、`学校公章`。
- 检查诊断日志：PlanAgent / ModelingAgent / flow batch LLM 请求均因 402 失败，本轮智能体推理退化为 deterministic fallback。
- 检查运行进程与构建时间：当前服务跑的是旧 `dist`，报告里的 OCR 回读证据来自旧构建产物；最新源码变更未被本轮真实测试覆盖。

## 2026-06-01 选项级网络绑定修复
- 已完成通用修复：多选/复选字段的字段探针现在可以把“选项标签/值 -> 请求作用域 -> 请求字段路径 -> 选中值/未选值”保存为 `optionBindings`。
- 已打通证据链：
  - shared runtime contract 支持 `requestScope` 与 `optionBindings` 执行。
  - 字段探针执行器从捕获请求中提取可执行 payload 路径，而不是把诊断路径当成 payload 路径。
  - API runtime validation 将 option-level bindings 作为 request/business verified 证据回流到 fieldProbeResults、fieldContracts、runtimeFieldContracts。
  - worker runtime agent 从 fieldProbeResult 恢复 runtimeBinding 时保留 `optionBindings`，避免 API 到 worker 的另一条路径丢证据。
- 已加启动防护：api/worker 的 `start` 脚本会先检查 `src` 是否比 `dist` 新，防止直接 `pnpm start` 跑旧构建；统一 `scripts/dev.js --mode=start` 仍会先 build。
- 已验证通过：
  - `corepack pnpm --dir packages/shared-types build`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-field-probe-executor.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `node scripts/assert-dist-fresh.js apps/api`
  - `node scripts/assert-dist-fresh.js apps/worker`
- 已检查生产代码未新增具体流程、学校、字段名、选项名硬编码；具体中文业务名和 `field0053/field0054` 只出现在测试样例中。
- 本轮未执行真实 OA 初始化复测，避免未确认时消耗外部系统资源；下一步需要重启/正式启动最新构建后再跑真实初始化确认。
- 2026-06-03 11:50 CST
  - 继续处理用户明确的新目标：不是缩短 180000ms，而是修复 Playwright 启动握手卡死后系统无自愈的问题。
  - 核对当前源码，确认此前新增的 `playwright-launch-manager.ts` 还未真正接入两个生产启动点。
  - 已完成生产代码接线：
    - `apps/api/src/modules/browser-runtime/playwright-browser-engine.ts`
    - `apps/api/src/modules/delivery-runtime/url-portal-sso-bridge.service.ts`
    - `apps/api/src/modules/delivery-runtime/url-delivery-bootstrap.service.ts`
    - `apps/api/src/modules/delivery-runtime/url-delivery.agent.ts`
  - 启动管理器当前行为：
    - 启动时加唯一 marker。
    - watchdog 超时后清理该 marker 对应 Chromium 进程树。
    - retry 后继续尝试启动。
  - 新增单测 `apps/api/src/modules/browser-runtime/playwright-launch-manager.spec.ts`，覆盖“首次卡死 -> 清理 -> 第二次成功”。
  - 修复了两处回归：
    - TypeScript 将 guard options 收窄成仅 `timeout/args`，已显式声明返回 `Record<string, any>`。
    - `url-portal-sso-bridge.service.spec.ts` 的错误断言已改为包含原始错误文本，而不是要求完全等值，因为现在外层会附带“重试后失败”的上下文。
  - 已验证通过：
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-launch-manager.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts --runInBand`
  - 当前状态：
    - 启动卡死问题已在通用启动层完成修复和本地验证。
    - 尚未执行新的真实业务提交复测；如继续，需要重启到最新构建后观察 runtime 日志中 `playwright_browser_launch_*` 事件。
- 2026-06-03 13:40 CST
  - 查询用户最新提交慢/失败问题。
  - 最新失败 submission: `97d3058b-1567-40a3-b2f6-217c63f23463`，流程 `信访登记`。
  - DB 时间线：
    - `created`: `2026-06-03 05:14:53.477 UTC`
    - `submit_failed`: `2026-06-03 05:16:06.590 UTC`
    - 总耗时约 73 秒。
  - 失败错误：
    - `Playwright chromium launch failed after 2 attempt(s) for portal_sso_bridge: playwright_launch_watchdog_timeout:portal_sso_bridge:35000ms`
  - 业务侧证据：
    - `oaSubmissionId` 为空。
    - `submitResult` 为空。
    - `submission_statuses` 为空。
    - 说明没有进入真实业务系统提交阶段。
  - 环境/契约核对：
    - 模板 runtime 中 `headless:false`。
    - API 进程环境存在 `DISPLAY=localhost:11.0`。
    - portal SSO bridge 当前会因此尝试启动有头浏览器。
    - headless 最小启动探测成功，耗时约 1.986 秒。
    - headed 最小启动探测失败，Playwright 提示没有可用 XServer。
  - 当前结论：
    - 慢是两次 portal SSO bridge 有头 Chromium 启动 watchdog 超时叠加导致。
    - 失败是提交前 SSO 浏览器没启动成功，不是业务表单字段或保存待发失败。
  - 后续修复方向：
    - portal SSO bridge 的 headless 判定需要与 BrowserSessionManager 对齐，正式服务端默认/强制 headless。
    - 初始化产出的 `headless:false` 不能在没有 XServer 的正式服务端直接生效。

- 2026-06-03 14:26 CST
  - 按用户要求复查“为什么还是失败，反复验证”，本轮未改生产代码。
  - 最新失败 submission `9947cf7f-a59e-4cbe-a04d-25a2716a8b1e` 与上一条失败 `97d3058b-1567-40a3-b2f6-217c63f23463` 一致：
    - 均为 `portal_sso_bridge` Chromium 启动两次 watchdog 超时。
    - 均只产生 `created -> submit_failed`，`oaSubmissionId` 为空，`submission_statuses` 为空。
  - 已核对发布模板 `28e70ecf-8282-4050-a679-92c6caf8a813 / 信访登记`：
    - runtime 中 `headless=false`。
    - API/worker 进程环境存在 `DISPLAY=localhost:11.0`。
  - 已核对源码与 dist：
    - 普通 browser runtime 会尊重 `BROWSER_RUNTIME_FORCE_HEADLESS=true`。
    - `portal_sso_bridge` 当前不会尊重该变量，只因存在 DISPLAY 就允许 headed。
  - 已做最小 Playwright 探针：
    - `headless:true` 成功，约 1.7 秒。
    - `headless:false` 失败，错误明确为缺少 XServer。
  - 当前结论：
    - 失败点在提交前 SSO bridge 浏览器启动，不在字段填写、附件上传、保存待发或业务系统落库。
    - 之前的启动 watchdog 修复已生效，将 180 秒卡死缩短为两次 35 秒后失败，但没有修复 portal bridge 错选 headed 模式。
  - 下一步修复建议：
    - 让 `UrlPortalSsoBridgeService.resolveHeadlessMode(...)` 与 `BrowserSessionManager.resolveHeadlessMode(...)` 对齐，服务端可通过 `BROWSER_RUNTIME_FORCE_HEADLESS=true` 强制 headless，并在无可靠图形环境时回退 headless。

- 2026-06-03 14:55 CST
  - 已按“解决浏览器启动失败本身，不回避问题”的方向完成源码修复。
  - 本轮改动目的：
    - 不再让 `portal_sso_bridge` 因初始化产物里的 `headless:false` 和伪 DISPLAY 进入不可用的 headed Chromium 启动分支。
    - 收敛 browser runtime 与 portal bridge 两套分叉的 headless 决策，避免同类问题反复出现。
  - 已实施：
    - 新增通用 `browser-headless-mode.ts`。
    - `BrowserSessionManager` 与 `UrlPortalSsoBridgeService` 共用同一 headless 解析规则。
    - 新规则：只有 `BROWSER_RUNTIME_ALLOW_HEADED=true` 且存在显示环境提示时才允许 headed；否则即使流程请求 `headless:false` 也回退为 headless。
    - 保留 `BROWSER_RUNTIME_FORCE_HEADLESS=true` 最高优先级。
    - portal bridge 新增 `portal_sso_bridge_headless_mode_resolved` 运行时事件。
    - browser/vision 结果 metadata 中 `headless` 改为实际 session 运行值。
  - 已验证：
    - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-session-manager.spec.ts src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts src/modules/browser-runtime/playwright-launch-manager.spec.ts --runInBand`
    - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
    - `corepack pnpm --dir apps/api build`
    - `node scripts/dev.js --mode=start --apps=api,web,worker`
    - 健康检查 `http://127.0.0.1:3001/api/v1/health/ready` 通过。
    - 最小复验：模拟 `DISPLAY=localhost:11.0` 且 `requestedHeadless=false`、未配置 `BROWSER_RUNTIME_ALLOW_HEADED`，resolver 返回 `headless=true`，Chromium 启动成功，耗时约 1.678 秒。
  - 当前状态：
    - 新服务已运行在 `.logs/runs/2026-06-03-064949_start_api-web-worker`。
    - 本轮已解决“服务端错误选择 headed Chromium 导致 portal SSO bridge 启动失败”的结构性问题。
    - 尚未在本轮执行真实业务提交流程复测；如继续，需要提交一次真实 `信访登记`，确认失败点是否已推进到浏览器启动之后。

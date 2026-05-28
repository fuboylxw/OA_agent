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

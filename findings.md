# Findings: 数据库表结构审计

## 2026-05-29 最新复测结论（22:51 CST）
- 真实初始化任务 `b4c4900a-bcac-4546-a546-180b17d7a3d8` 最终状态为 `VALIDATION_FAILED`，不是服务故障，发布门禁因“仅部分流程通过”阻断，0 个流程发布。
- 当前已通过真实运行验证的流程：
  - `科员请假申请 / flow_5773afc6`：5/5 字段 verified，query evidence 成立。
  - `西安工程大学用印申请单 / flow_fe0e50d9`：3/3 字段 verified；之前阻断的 `用印类型` 已不再阻断，业务回查补足多选字段证据。
- 当前唯一阻断流程是 `信访登记 / flow_e7744a57`：
  - 字段总数 17，verified 14，needs_probe 3。
  - 未验证字段：`field_1 登记人`、`field_3 材料附件`、`field_8 信访日期`。
- 本次失败的直接证据：
  - `登记人` 命中 `#field0003_format`，读回值为字段标签“登记人”，不是请求值“刘兴伟”。
  - `信访日期` 命中 `#field0007_format`，读回值为字段标签“信访日期”，不是请求值 `2026-04-25`。
  - `材料附件` 有 upload binding，但 uploaded listing 读回是页面配置/杂讯文本，没有读到 `材料附件.pdf`。
- 结论：
  - 多选字段问题已有改善，但仍需警惕“DOM 初次读回不完整、业务回查补足”的判定路径。
  - 剩余核心问题是通用字段定位和字段级读回绑定：格式化展示节点不能当真实值节点，附件上传入口和上传后文件列表必须绑定为同一字段契约。
- 进一步交叉验证：
  - `信访登记` 中多个已通过字段共享同一个 selector，说明不是单字段偶发问题，而是字段绑定模型仍不干净。
  - `field_2 登记部门`、`field_4 登记日期`、`field_5 登记单位` 都绑定到 `#field0003`。
  - `field_7 信访标题`、`field_9 信访人姓名`、`field_10 联系电话`、`field_11 信访人诉求` 共享同一条 `input:nth-of-type(1)` 长 selector。
  - `field_16 上访内容`、`field_17 问题发生地` 共享同一条 `textarea:nth-of-type(1)` 长 selector。
  - 本次 `fieldProbeSummary.needsProbeFields = 3`，但 `probeSummary.fieldProbeAttempts = 0`，数据库中也未出现 `field_probe_queue` artifact；说明未验证字段没有进入二次逐字段重探，问题停在首轮 runtime 结果与 critic gate。
- 新的核心判断：
  - 当前失败不是认证、启动、LLM 解析流程数量、业务保存主请求的问题。
  - 当前失败主要是“字段真实 DOM 绑定 / 读回证据 / 二次字段探测调度”三者之间没有形成闭环。
- 对 `信访登记` 的网络层进一步核对：
  - 捕获到 4 个提交相关事件：两个 `ajaxAction`、一个 `rest/cap4/form/saveOrUpdate`、一个最终 `collaboration.do?method=saveDraft`。
  - 真正承载表单字段值的是 `rest/cap4/form/saveOrUpdate` 的 JSON 体，例如 `formmain_0650.field0007 = 2026-04-25`。
  - 最终终态请求 `saveDraft` 的候选里主要是 `_json_params`、工作流/附件/协同元数据，不完整承载所有业务字段。
  - 当前 `findFieldValueEvidenceInSubmitRequest(...)` 只检查被选中的 `metadata.request.body/query/headers`，没有把 `preflight.extractedValues.submitCaptureEvents` 中的字段保存请求纳入字段级 request evidence。
  - 直接结果是：即使网络层已经真实出现 `信访日期=2026-04-25`、`attachment_filename=材料附件.pdf`，字段级验证仍认为 `requestVerified=false`，只能退回 DOM/OCR 读回；DOM 读回失败后字段被判 `needs_probe`。
- 2026-05-30 修复结论：
  - 字段 request evidence 已扩展到捕获请求链，能从多请求提交中的中间业务请求验证字段值和附件文件名。
  - 捕获请求 evidence 不会生成运行时 request patch，避免把不可执行的 `captureEvents.*` 路径发布成写入契约。
  - 标签回显和共享 selector 被统一视为弱 DOM 证据，不能单独支撑字段发布。
  - 该结论已由单元测试覆盖，但尚未执行真实初始化复测。

## 2026-05-29 最新真实初始化失败结论
- 真实初始化任务 `e491713c-5e1a-4eb0-9631-357604371502` 最终状态为 `VALIDATION_FAILED`，`bootstrap_jobs.lastError` 明确指向两条流程：
  - `西安工程大学用印申请单`
  - `信访登记`
- 当前不是服务崩溃或任务未执行，而是 runtime 已执行到 `VALIDATING -> NORMALIZING` 后，被发布前决策层阻断。
- `科员请假申请` 当前已通过真实运行验证，且业务记录查询回读成功；这说明本轮失败不是全局认证或全局运行时故障。
- `西安工程大学用印申请单` 的当前真实阻断点已收敛到单字段：
  - `field_3 / 用印类型`
  - 证据显示写入协议已识别为 `choice_group`，请求值是 `党委公章, 学校公章`
  - 但读回只确认到 `党委公章`
  - 因而 `readbackVerified=false`，`probeStatus=needs_probe`
- `信访登记` 的当前真实阻断点不是单个 submit 失败，而是字段契约和定位稳定性不足：
  - `field_1 / 登记人`、`field_3 / 材料附件`、`field_8 / 信访日期` 仍为 `unverified`
  - critic 明确记录 `仍有 9 个字段的 DOM 绑定不唯一`
  - 复杂控件真实交互摘要为 `0/6`，说明不是纯文案问题，而是初始化阶段没有稳定拿到真实字段协议
- 当前结构还有一个明确的错误归因问题：
  - `apps/api/src/modules/bootstrap/bootstrap-runtime-probe-validation.service.ts` 中，submit 成功但字段覆盖不完整时会返回 `failureType='param_error'`
  - `apps/worker/src/processors/bootstrap.processor.ts` 又把 `param_error` 当成“用户输入材料问题”
  - 所以 runtime 探测失败会被错误翻译成“用户传入的初始化材料存在问题”
- 当前结构还有一个批量决策问题：
  - `validation_decision:pre_publish` 已明确 `科员请假申请` 可发布、另两条阻断
  - 但 job 终态仍统一打成 `VALIDATION_FAILED`
  - `validation_decision:runtime_outcome.failedProcessCodes` 甚至包含已通过的 `flow_5773afc6`
  - 说明“单流程通过/阻断”和“整批次是否允许发布”在状态模型里被混写了

## 2026-05-29 更深一层根因收敛
- `西安工程大学用印申请单` 的直接失败原因已经非常明确：
  - `用印类型` 的写入协议识别为 `choice_group`
  - 写入动作执行后，读回值只有 `党委公章`
  - 请求值却是 `党委公章 + 学校公章`
  - 因此这是“多选字段真实交互/回读不完整”，不是用户模板少写了字段
- `信访登记` 的 3 个未通过字段存在同一类结构问题：
  - `登记人` 实际命中到了 `#field0003_format`
  - `信访日期` 实际命中到了 `#field0007_format`
  - 这两个 selector 读回出来的不是用户值，而是字段标签文字本身
  - 说明系统命中了“格式化展示/标签镜像节点”，不是最终真实值节点
- `材料附件` 的失败也不是“没上传”，而是上传后读回定位错了：
  - 读回结果是一长串页面杂讯文本，而不是上传文件列表
  - 说明上传控件真实入口和上传后文件列表展示区没有被稳定绑定成同一字段契约
- 当前还有一个更深的状态不一致问题：
  - `field_probe:flow_e7744a57:field_1:runtime_result`、`field_8:runtime_result` 中可以看到 `businessVerified=true` / `readbackVerified=true`
  - 但这些字段的 `probeStatus` 仍然是 `needs_probe`
  - 原因不是 artifact 写错，而是 `buildFieldProbeResults(...)` 判定 `verified` 时依赖 `merged.filled===true`
  - 而 `merged.filled` 来自更早一层 `mergeDeclaredFieldCoverageWithRuntimeEvidence(...)`
  - 那一层只在 `outcome.readbackVerified===true` 或 publishable contract 成立时才把字段视为 `filled`
  - 后续 `businessVerified/readbackVerified` 在字段探针层被提升后，不会回流重新提升 `filled`
  - 结果就是同一个字段会出现“字段探针层已验证，但 coverage 层仍未填充”的结构性分裂
- 这说明当前不是单个流程特殊，而是初始化链路内部存在“两套真值模型不同步”：
  - `declaredFieldCoverage.filled`
  - `fieldProbeResults.probeStatus/readbackVerified/businessVerified`
- 这也是为什么会出现：
  - `readbackVerifiedFields = 16`
  - 但同时 `needsProbeFields = 3`
  - 并且 critic 仍认为“声明字段未被真实覆盖”
- `DOM 绑定不唯一` 的来源也不是空泛告警，而是运行时 gate 的聚合结果：
  - runtime agent 会根据 unresolved field contracts 和 runtime contracts 统计 `conflictingDomBindingFieldCount`
  - 当前 `信访登记` 中大量字段仍靠弱 identity 或错误 selector 对齐，所以被聚合成 `9 个字段 DOM 绑定不唯一`
- 归根到底，当前失败并非一个原因，而是三层原因叠加：
  - 真实交互层：复杂控件或上传/格式化字段没有稳定命中真实值节点
  - 字段验证层：读回与业务回读证据没有统一回流到 `filled`
  - 批次决策层：把“系统探测失败”错误翻译成“用户材料错误”

## 2026-05-31 worker 侧状态模型收敛结论
- 已确认此前还有第二条结构性污染链，不在 API runtime，而在 worker 的 contract / critic / publisher / processor：
  - `critic` 在“部分流程真实通过、部分流程未通过”的场景下会统一给出 `retry + publishableFlowCodes=[]`
  - `publisher` 再用“非 publishable 即 blocked”的方式构造 `runtime_contract`
  - `processor` 最后继续把“所有未 passed 流程”都混进 `failedProcessCodes`
- 直接后果：
  - 即使某条流程已经真实可达，也会在 artifact 中被写成：
    - `publishable=false`
    - `runtimeVerified=false`
    - `blocked`
  - 后续读取 runtime contract 或 runtime outcome 时，就无法区分：
    - “这条流程本身未跑通”
    - “这条流程其实已跑通，但整批次因为其它流程未通过而没发布”
- 本轮已完成的结构修正：
  - worker 侧 contract 和 critic 增加了两层显式真值：
    - `runtimeReachable`
    - `contractComplete`
  - `blockedFlowCodes` 现在只表示“当前仍缺少真实可达证据”的流程，不再等于“所有未发布流程”
  - `contractIncompleteFlowCodes` 单独表示“已真实可达，但字段契约/完整性仍未补齐”的流程
  - `processor` 的 `failedProcessCodes` 现在只包含真正失败/未可达流程，不再误伤“已可达但整批未发布”的流程
- 同时修正了 worker 侧另一处判定偏差：
  - `RuntimeAgent` 的强证据判定之前仍会受 `request_binding / filled / requestBound` 等弱证据影响
  - 现在已与 API 侧收紧规则对齐，只认：
    - `readback_verified`
    - `business_verified`
    - `system_resolved`
    - `readonly`
- 这一步的结果不是让更多流程“通过”，而是让 artifact 的真值不再自相矛盾，为后续真实初始化复测提供可用诊断基线。

## 2026-05-31 真实复测产物仍旧值的直接原因
- 已确认最新真实初始化任务 `3eca2d4d-4dfe-4af9-a0ff-c9d89058eae9` 的异常产物，不是新源码逻辑失效，而是运行中的 `start` 进程仍在使用旧 `dist`。
- 证据对位：
  - `apps/worker/src/bootstrap-runtime/bootstrap-publisher.service.ts`
    - 已实现 `runtimeReachableFlowCodes / contractIncompleteFlowCodes`
    - `flowContracts[].runtimeReachable / contractComplete`
    - `blockedFlowCodes` 只表示“仍未真实可达”
  - 但 `apps/worker/dist/bootstrap-runtime/bootstrap-publisher.service.js`
    - 仍是旧逻辑：`blockedFlowCodes = 所有未 publishable 流程`
    - 没有 `runtimeReachableFlowCodes / contractIncompleteFlowCodes`
    - `flowContracts` 也没有 `runtimeReachable / contractComplete`
  - `apps/worker/src/bootstrap-runtime/agents/critic.agent.ts` 已实现 `runtimeReachable / contractComplete`
  - 但 `apps/worker/dist/bootstrap-runtime/agents/critic.agent.js` 仍只按 `publishable / blocked` 二元判断
- 与真实任务产物完全吻合：
  - `runtime_evidence.processFindings[].runtimeReachable = null`
  - `runtime_evidence.processFindings[].contractComplete = null`
  - `validation_decision:pre_publish.runtimeReachableFlowCodes = []`
  - `runtime_contract:pre_publish.blockedFlowCodes` 又重新包含 `flow_5773afc6`、`flow_fe0e50d9`
- 结论：
- 当前需要先修正运行产物，再继续判定真实初始化剩余的字段探测问题。
- 否则任何基于当前任务产物的“状态模型是否还错”的分析都会混入旧 `dist` 噪音。

## 2026-05-31 `b2fd54d2-acb7-4880-a867-f4355c5bf2cf` 真实初始化失败深挖结论
- 本次真实初始化任务最终状态为 `VALIDATION_FAILED`，三条流程结果为：
  - `flow_5773afc6` 科员请假申请：`passed`
  - `flow_fe0e50d9` 西安工程大学用印申请单：`passed`
  - `flow_e7744a57` 信访登记：`partial`
- `信访登记` 当前不是“没跑真实 runtime”，而是“真实 submit/query 走了，但字段契约没有建立起来”：
  - `runtime_contract:pre_publish` 中 `runtimeReachableFlowCodes` 已包含 `flow_e7744a57`
  - 但 `contractIncompleteFlowCodes` 只有 `flow_e7744a57`
  - `fieldProbeSummary` 为 `verifiedFields=1 / needsProbeFields=13`
- 已确认 `信访登记` 的字段级问题不是局部 3 个字段，而是除 `field_3=是否匿名` 外其余 13 个字段都没有形成最终可发布字段契约：
  - `field_3` 是唯一 `businessVerified=true`、`readbackVerified=true`、`matchedRuntimeFieldKey=field_3` 的字段
  - `field_1/2/4/5/6/7/8/9/10/11/12/13/14` 全部停在 `probeStatus=needs_probe`
  - 这些字段的统一阻断原因为 `runtime_field_not_observed`
- 字段级 artifact 进一步证明了“字段复探结果回流不完整”：
  - 大多数字段的 `field_probe:*:runtime_result` 中 `probeAttemptsLen=11`，只包含整单 `submit/status_query`
  - `field_4/6/7/13` 的 artifact 里虽然出现了 `fieldProbePhasesInArtifact=2`
  - 但 `runtimeAttemptCount` 仍然是 `0`
  - 说明字段级 `field_probe` 事件并没有被 worker 侧 `filterFieldScopedProbeAttempts(...)` 正常归属回声明字段
- 这次真实任务里 `field_probe` 事件不是完全没有，而是“主摘要和字段 artifact 看到的不是同一套 attempt”：
  - `fieldProbeSummary` / `probeSummary` 显示 `fieldProbeAttempts=8`
  - 但 `runtime_evidence:validation.processFindings[].probeAttempts` 中没有保留这些 `field_probe` 事件
  - `field_probe:*:runtime_result.probeAttempts` 里也大多只剩 `submit/status_query`
  - 结论：字段复探队列执行结果在 API -> worker artifact 归档链路中存在丢失或被替换
- 动态业务回查还存在第二条独立问题：`expectedFields` 的 label 在生成时已经漂移
  - 日志 `api.bootstrap.dynamic_status_discovery` 中，`flow_e7744a57` 的 browser 候选把：
    - `field_9` 写成 `信访方式`
    - `field_10` 写成 `身份`
    - `field_11` 写成 `事项类别`
    - `field_12` 写成 `事件级别`
    - `field_13` 写成 `涉及单位`
    - `field_3` 甚至写成 `是否紧急`
  - `mergeDynamicReadbackExpectedFields(...)` 会优先保留 options 侧传入的 label，再拼上 `formData`
  - 因此一旦 LLM 候选给错 label，后续 `verify_business_record_readback` 会按漂移后的 label 去 DOM/文本里找值
  - 这会放大读回证据和声明字段之间的对账失败
- 最终汇总状态仍有明确错误：
  - `validation_decision:pre_publish` 中 `decision=pass`、`publishable=true`
  - 但同一个 artifact 里 `criticReports` 又明确标出 `flow_e7744a57.publishable=false`、`contractComplete=false`
  - `validation_decision:runtime_outcome` 则写成 `decision=block`、`finalStatus=VALIDATION_FAILED`
  - 同时 `reason` 仍是“所有候选流程均已通过运行验证与 completeness gate。”
  - 结论：最终状态汇总文案和布尔决策仍未按 `runtimeReachable / contractComplete / publishable` 三层语义正确分离
- 当前根因已可分成三条清晰链路：
  - 字段复探执行链：字段复探确实发生，但字段级 attempt 没有稳定回流到最终字段 artifact
  - 动态回查映射链：LLM 生成的业务展示 label 漂移被保留下来，污染了读回验证
  - 最终汇总链：pre_publish / runtime_outcome 的 reason 与 decision 仍存在自相矛盾

## 2026-05-31 更进一步的直接失败机制
- 已进一步确认，本次失败不是“用户初始化里字段名不精确”，而是系统没有把精确字段名持续作为强约束执行到最后。
- 当前字段名在候选定位里的使用方式偏弱：
  - `bootstrap-runtime-field-probe-executor.service.ts` 中 `buildCandidateIdentitySet(...)` 只把 `fieldKey / label / requestFieldName` 放入 identity 集合作为候选排序信号
  - `rankSnapshotCandidates(...)` 虽会按这些 identity 给页面元素打分，但只要命中到共享输入框或泛 selector，也可能继续往下执行
  - 也就是说，字段名目前更像“排序提示”，还不是“必须命中该字段真实入口”的硬约束
- 本次 `信访登记` 的字段复探队列实际只探了 4 个字段：
  - `field_4 信访标题`
  - `field_6 信访人姓名`
  - `field_7 联系电话`
  - `field_13 上访内容`
  - 每个字段各尝试 2 次，共 8 次 `field_probe`
- 其余字段没有真实探针事件：
  - `field_1 材料附件`
  - `field_2 登记日期`
  - `field_5 信访日期`
  - `field_8 信访人诉求`
  - `field_9 访件来源`
  - `field_10 信访人员类别`
  - `field_11 事件类别`
  - `field_12 重要程度`
  - `field_14 问题发生地`
  - 这批字段在最终 `field_probe:*:runtime_result` 中 `fieldProbePhasesInArtifact=0`
- 造成这一现象的直接结构问题已基本锁定在“复探结果合并策略”：
  - `validatePageFlowRuntime(...)` 先跑一遍整单 probe，得到 `initialResult`
  - 然后 `retryFieldProbeQueueIfNeeded(...)` 只对少数字段做单字段复探
  - 再进入 `mergeFieldProbeRefinedExecution(...)`
  - 这里的关键逻辑是：
    - 只要 `hasConfirmedFieldProbe` 不成立，就直接返回 `refinedExecution`
    - 不再保留 `initialExecution.execution`
  - 结果：
    - 最终 `buildExecutionResult(...)` 使用的是“最后一次单字段复探”的 execution
    - 不是“初始整单 execution + 单字段复探补充”的合并 execution
- 这会直接引发一个放大失败：
  - 初始整单运行中已观测到的很多字段 evidence / fieldOutcomes / submitCaptureEvents
  - 会在复探后被最后一次单字段 execution 覆盖
  - 因而最终 14 个字段里只剩：
    - `field_3` 还能靠业务回查留住
    - 被单字段复探过的 4 个字段还能留下 `field_probe` 痕迹
    - 其他字段则退化成 `runtime_field_not_observed`
- 这也解释了为什么当前现象看起来会“越复探越差”：
  - 不是字段名错了
  - 不是用户给的初始化字段名不准
  - 而是字段复探后的 execution 选择策略把前一轮整单证据冲掉了
- 另外，4 个被实际复探的字段也都失败在同一个层面：
  - 它们命中的都是共享 `input:nth-of-type(1)` / `textarea:nth-of-type(1)` 泛 selector
  - `blockingReason=runtime_field_lacks_strong_verification`
  - 说明就算字段名精确，当前系统也没有把“字段名 -> 真实专属控件入口”的绑定学稳，仍然退化成共享输入框的弱定位

## 2026-05-26 真实数据测试记录
- 测试入口：
  - `bash scripts/test-complete-workflow.sh`
  - `corepack pnpm exec tsx scripts/test-submission-flow.ts`
- 测试结果：
  - `scripts/test-complete-workflow.sh` 直接被 shell 解释器拒绝，报出 `\r` 和 `syntax error: unexpected end of file`，属于测试脚本本身的换行格式问题。
  - `test-submission-flow.ts` 真实调用现网 API 时，`POST /api/v1/assistant/sessions` 返回 `404`，`/submissions` 的 action matrix 返回 `401`，`GET /api/v1/status/my` 返回 `404`。
  - `curl -I http://localhost:3001/api/v1/health` 返回 `200 OK`，说明 API 存活，但测试脚本所依赖的接口组合没有全部可用。
- 日志现状：
  - `.logs/current/session.json` 仍然指向旧会话，且已结束。
  - `.logs/api-runtime.log`、`.logs/worker-runtime.log`、`.logs/web-runtime.log` 仍为空。
  - 这次测试没有通过 `scripts/dev.js` 建立新的日志会话，因此没有生成新的运行日志目录。

## 2026-05-26 OCR 字段读回兜底实现结论
- 已确认 OCR 不能替代最终业务真值，但可以补足当前字段级读回盲区：
  - 结构化 DOM 读回拿到的是字段标签、容器文本，而不是真实显示值
  - `extract(...)` 因定位漂移或控件封装失败，直接抛错或返回空
- 本轮实现边界明确为“只补 `readbackVerified` 生成链路”，不新增任何单独成功出口：
  - `BrowserActionExecutor.enrichFieldOutcomeWithReadback(...)` 先走既有 `observeFieldState + extract`
  - 只有结构化读回不足时，才调用新增的 `captureElementScreenshot(...)`
  - 截图交给 `browser-ocr-readback.service.ts` 用 `tesseract.js` 识别
  - OCR 文本仍复用既有 `isReadbackConsistentWithRequest(...)` 匹配规则
- 新增的通用能力：
  - `BrowserEngineAdapter.captureElementScreenshot(...)`
  - `PlaywrightBrowserEngineAdapter.captureElementScreenshot(...)`
  - `BrowserFieldOutcome / PageFlowExecutedStep.fieldOutcome` 增加：
    - `readbackSource`
    - `readbackScreenshotPath`
    - `readbackOcrText`
    - `readbackOcrConfidence`
- 设计约束：
  - OCR 命中只能让字段级 `readbackVerified=true`
  - 不能绕过 runtime gate、publish gate、query/readback business truth
  - 不能把截图/OCR 命中当成业务系统“已提交/已落库”的证明
- 验证结果：
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/browser-action-executor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-browser-engine.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`

## 2026-05-27 字段探针反复打转的新增结论
- 之前底层浏览器 runtime 已能记录字段级尝试账本，但该账本没有进入 `PageFlowExecutionResult` 和初始化验证结果。
- 直接后果是：
  - 初始化层只知道某字段 `needs_probe/blocked`，不知道失败是定位、协议、回读还是超时。
  - 字段队列没有“已失败协议”的记忆，容易再次生成同一个确定性探测步骤。
  - 报告层只能输出笼统的 `runtime_field_lacks_strong_verification`，难以指导后续工具选择。
- 本轮已确认的正确收敛方向：
  - 字段执行器每次尝试必须以字段身份、控件族、协议、阶段、失败类型记录账本。
  - 初始化验证必须消费账本，而不能只看最终 `fieldOutcomes`。
  - 字段队列必须把耗尽协议作为负反馈输入，避免同一路径重复执行。
  - 确定性工具耗尽后只能进入受限 ReAct/LLM 决策入口，且仍必须由读回和业务真值工具确认，不能由 LLM 直接宣告成功。

## 2026-05-27 复杂控件协议设计结论
- 单一 `interactionProtocol` 不足以覆盖复杂控件。日期、选择、picker、文件控件在不同系统中可能共享业务语义，但真实输入方式不同。
- 通用解决方式不是按字段名或流程名写适配，而是：
  - 先按控件族生成协议矩阵。
  - 每个协议尝试后记录字段、协议、selector、elementRef、失败类型。
  - 后续探针过滤已经失败的协议和目标组合。
  - 当确定性协议矩阵耗尽时，才让受限 ReAct 在当前页面已有元素中重新选择入口。
- 受限 ReAct 的边界必须保持：
  - 不能自由浏览。
  - 不能发明 selector。
  - 不能绕过 readback/business verification。
  - 只能产出下一次要调用哪个受控工具和哪个已观测页面元素。

## 2026-05-26 真实初始化测试记录
- 测试入口：
  - `node .tmp/run-local-url-bootstrap.js`
- 本次创建任务：
  - `jobId = ca334b9a-964d-49e5-bde1-08125f34aa60`
  - `queueJobId = 43a04450-0571-4c8b-94c0-cb13efa3a3a7`
- 最终状态：
  - `bootstrap_jobs.status = PARTIALLY_PUBLISHED`
  - `bootstrap_jobs.currentStage = PARTIALLY_PUBLISHED`
  - `bootstrap_reports: oclLevel = OCL0, coverage = 0.17, confidence = 0.5, risk = medium`
  - `page_flow_validation = 1 passed, 2 partial, 0 failed`
- 记录字段：
  - `科员请假申请`
  - `西安工程大学用印申请单`
  - `信访登记`

## 2026-05-26 结构化字段回读增强结论
- 已确认当前初始化剩余的两个主要失败面，不是“完全没命中字段”，而是：
  - 命中了字段，但 `readbackVerified=false`
  - 复杂控件回读时只拿到字段名/容器文本，拿不到真实选中值或格式化后的显示值
- 旧 readback 逻辑的结构性问题：
  - `BrowserActionExecutor.enrichFieldOutcomeWithReadback(...)` 基本只依赖 `engine.extract(...)` 返回的一段字符串
  - 对日期字段，这容易只读到隐藏值或错误节点，错过同名 `_format` 展示输入
  - 对伪下拉/勾选容器，这容易读到控件标签文本，而不是当前选中项
- 本轮已开始把回读验证改成控件家族友好的结构化观测：
  - 浏览器引擎新增 `observeFieldState(...)`
  - Playwright 侧会采集：
    - 直接输入值
    - 选中项文本/值
    - `checked / aria-checked`
    - 隐藏值
    - 与字段配对的 `_format` 输入值
    - 控件容器中的显示值
  - 执行层现在优先使用结构化观测结果判定 `readbackVerified`
- 这一步解决的是：
  - “日期字段明明填进去了，但只因为读错节点而一直是 `located`”
  - “伪下拉/伪单选已经命中并完成点击，但回读阶段只能拿到字段标签”
- 这一步还没有完成：
  - 真实 OA 全链路复测，确认 `科员请假申请` 和 `信访登记` 是否因为这次回读增强而从 `partial` 进入 `publishable`
  - 复杂子表、弹窗、跨行字段的独立字段契约探针
  - 字段级真实写入方式彻底收敛为“观察 -> 写入 -> 回读 -> 落合同”的稳定闭环

## 2026-05-26 页面真相快照正式接入字段探测结论
- 已确认当前仓库其实早就具备了页面快照和元素引用基础设施：
  - `BrowserTaskRuntime`
  - `PageSnapshotGenerator`
  - `ElementRefCache`
  - `BrowserPageSnapshot.interactiveElements`
- 之前没有真正发挥作用的原因不是“没有快照”，而是 `field_probe_queue` 没有把真实预跑留下的页面快照当主输入。
- 旧逻辑的问题：
  - `BootstrapRuntimeFieldProbeExecutorService` 基本只消费 `fieldProbeResults.nextProbePlan.candidateHints`
  - 再把这些 hint 拼成单个 `PageStepDefinition`
  - 这导致字段探测对真实页面现场几乎没有记忆，重复探测时仍接近盲探
- 本轮已把这条断链补上：
  - `BootstrapRuntimeProbeValidationService.retryFieldProbeQueueIfNeeded(...)` 现在会把初次真实预跑里的 `finalSnapshot / extractedValues` 传入字段探测执行器。
  - `BootstrapRuntimeFieldProbeExecutorService` 现在会：
    - 基于 `finalSnapshot.interactiveElements` 枚举候选控件
    - 结合 `fieldOutcomes` 中上一轮观测到的 `actualFieldSelector / actualFieldKey`
    - 为每个声明字段做候选排序
    - 把最佳候选的 `selector / role / region / frame hint` 下沉给浏览器层
    - 在首选候选失败时，按页面真相排序后的候选顺序继续尝试，而不是立即退回纯弱 hint
    - 只允许具备字段身份、标签、既有 outcome 或 target hint 等强信号的页面元素进入候选集，避免“全页所有有 selector 的控件都被当候选”
    - 将 `region/form` 名称和摘要纳入 `locatorHintTexts`，给浏览器层推断器额外的页面上下文
- 这一步解决的是：
  - “字段探测完全不记得刚刚真实跑过的页面长什么样”
  - “同一个字段第二次探测仍从零开始弱匹配”
  - “同页重复字段缺少分区上下文，容易串到错误控件”
- 这一步还没有完全解决：
  - 子表、弹窗、多行重复字段的强作用域探测
  - 复杂控件的真实绑定验证仍主要依赖既有浏览器层 readback，而不是独立 binding diff 工具
  - 还没有把 `field_probe_queue` 从“注入步骤”彻底重构成“observe -> enumerate -> probe -> verify -> commit contract”的工具闭环

## 2026-05-26 真实初始化测试记录
- 测试入口：
  - `node .tmp/run-local-url-bootstrap.js`
- 创建任务：
  - `c5e440b5-8300-4693-8280-0be7a950f92e`

## 2026-05-27 运行时真实失败原因进一步收敛
- 本轮直接对 `2026-05-27 13:00` 之后的新服务日志做了源码对位，确认当前剩余失败不是“旧进程”或“跑错代码”。
- `url_example.txt` 最新真实初始化任务 `0011285d-4ee4-4f4c-9504-a30d06d1a97e` 的三个核心阻断点已收敛为通用运行时问题：
  - `科员请假申请`：repair/retry churn 消耗完整 probe budget，最终以 `probe_timeout` 结束，卡在 `browser_task_submit_step_snapshot_completed` 之后。
  - `西安工程大学用印申请单`：真实 draft 已落业务，`field_1/field_2` 已验证，但 `field_3=用印类型` 多选字段仍未被完整确认为集合值。
  - `信访登记`：不是 LLM 误判，而是传给 `compat.browser_step_repair` 的候选池在 select 类步骤上被裁得过窄，只剩 `查看流程 / 关联文档 / 附件删除图标` 这类无关元素，导致后续修复无从进行。
- 已确认的结构性原因：
  - `packages/compat-engine/src/browser-step-repair.ts` 的 `select` 兼容角色过窄，只接受 `select/radio/checkbox`，而真实 OA 中大量选择触发器表现为 `input/button/link/unknown`。
  - `browser-step-repair` 的语义证据主要看 `label/text/fieldKey`，没有把快照里已有的 `targetHints` 一并纳入高权重匹配，导致自定义 picker 触发器即使带语义提示也无法进入精确修复链路。
  - `apps/api/src/modules/browser-runtime/browser-action-executor.ts` 对请求值的可比对拆分此前没有统一拆分 `、，;` 这类多选分隔符，导致多选请求可能被当成单个长字符串比较。
  - `apps/api/src/modules/browser-runtime/browser-evaluate-builtin-registry.ts` 的 `verify_business_record_readback` 对 `expectedFields` 原先按单字符串做 `includes`，会把多值字段误降为单值验证。
  - `apps/api/src/modules/browser-runtime/browser-task-runtime.ts` 之前只有“单次步骤 timeout”，没有“整轮 runtime 剩余预算约束”，某个字段的 retry/repair 可持续吞掉整轮 probe 时间。
- 本轮已实施并通过局部测试的修复方向：
  - `browser-step-repair`：
    - `select` 候选角色放宽到 `select/radio/checkbox/button/link/input/unknown`
    - `targetHints(label/value/description)` 正式进入弱候选和精确候选评分
  - `browser-action-executor`：
    - 请求值统一按 `, \n ， 、 ; ；` 拆分为多值候选
    - 多选读回验证现在可正确按集合比对
  - `verify_business_record_readback`：
    - `expectedFields[].value` 支持数组或分隔字符串
    - 业务页面回读时要求多值字段的每个值都能在页面文本中找到
  - `browser-task-runtime`：
    - 加入“整轮 runtime 剩余预算”概念
    - `retry / repair execute / repair planning / pre-execution scope alignment` 都受剩余预算约束
    - 预算耗尽时直接停止更深的 repair 链路，不再把整轮 120 秒全部烧光
- 测试结果：
  - `bootstrap_jobs.status = PARTIALLY_PUBLISHED`
  - `bootstrap_jobs.currentStage = PARTIALLY_PUBLISHED`
  - `bootstrap_reports: oclLevel = OCL0, coverage = 0.17, confidence = 0.5, risk = medium`
  - `page_flow_validation = 1 passed, 2 partial, 0 failed`
  - `runtime_gate = 1 passed`
  - `validation_gate = 1 passed`
- 记录字段：
  - `科员请假申请`
  - `西安工程大学用印申请单`
  - `信访登记`
- 本轮只记录结果，不展开原因分析。

## 2026-05-25 22:45 CST 运行时契约优先发布架构结论
- 已确认旧问题不只在字段探测，发布阶段也存在“新真值算出来了，但发布仍读取旧 artifact / 旧 flow_model_ir”的结构性错位。
- 具体表现：
  - `runtime_contract` 之前只是 publishable/blocked 摘要，不足以承载真实字段写入方式、真实 queryStatus 链路和证据账本。
  - `runCompiling(...)` 发布时虽然能拿到 `prePublishRound.runtimeContract`，但旧逻辑仍主要通过 `bootstrapJob.artifacts` 里的 `flow_definition / flow_model_ir` 合并定义。
  - 如果当前轮计算出的字段契约、learned query runtime 没有被直接注入发布阶段，就会出现“本轮 runtime 学到了，但最终模板还是旧的”。
- 本轮已把这部分开始收敛：
  - `runtime_contract` 升级为 `runtime_execution_contract.v1`
  - 每条 flow contract 现在可以携带：
    - `runtimeFieldContracts`
    - `networkFieldContracts`
    - `learnedQueryRuntime`
    - `businessRecordEvidence`
    - `evidenceLedger`
  - `runCompiling(...)` 现在支持把本轮 `runtime_contract` override 注入 `getPageFlowDefinitions(...)`
  - 即便旧 `flow_definition` artifact 已存在，也会再次用当前轮 `runtime_contract` 重新合并，而不是提前返回旧定义
- 这一步解决的是“当前轮真值没有真正进入最终发布模板”的问题；它还没有解决“字段探针一开始就命中错误入口”的问题。

## 2026-05-25 23:05 CST 字段探针命中率增强结论
- 已确认当前浏览器引擎本身并不是完全不会推断，它已有 `findInferredControlLocator(...)`，会综合：
  - 控件周边文本
  - `name/id/validate`
  - 同行/同单元格文本
  - anchor 到 control 的几何位置
- 问题在于字段探针生成 step 时，下沉给浏览器层的 hint 过少，之前通常只有：
  - 单个 selector，或
  - 单个 label
- 这会导致 selector 一旦不稳定、label 一旦重复，就退化成全页弱匹配。
- 本轮已增强为多锚点提示：
  - 字段 label
  - 字段 description
  - fieldKey
  - requestFieldName
  - semantic aliases
  - groupId / tableId
- 这一步解决的是“浏览器层明明有推断能力，但上层没有给够线索”的问题；它还没有把 frame/region 作用域彻底接到 field probe queue 中。

## 2026-05-25 真实初始化测试记录
- 本轮真实初始化任务：
  - `7a4f14b2-d5a8-4a2b-8ec1-382999e131a8`
  - `queueJobId = 2b721deb-57ca-4fb7-ba92-f73651c3ad00`
- 最终状态：
  - `bootstrap_jobs.status = PARTIALLY_PUBLISHED`
  - `bootstrap_jobs.currentStage = PARTIALLY_PUBLISHED`
- `bootstrap_reports` 总结：
  - `oclLevel = OCL0`
  - `coverage = 0.17`
  - `confidence = 0.5`
  - `risk = medium`
  - `recommendation = Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 本轮只记录测试结果，不展开失败原因分析。

## 2026-05-25 第二轮架构收敛结论
- 已确认建模层此前存在“弱证据提前升级”的问题：
  - `apps/worker/src/bootstrap-runtime/tools/modeling-tools.service.ts` 只要看到 `dom_binding / format_verified / option_binding / upload_binding` 就会把可编辑字段标成 `runtime_verified`。
  - 这与 runtime gate 的真值标准不一致。runtime gate 仍要求 `readback_verified / business_verified / system_derived / readonly` 一类强证据。
  - 直接后果是：flow model / verificationState / 前端摘要会出现“模型看起来已验证，但真正 runtime completeness 还没过”的错觉。
- 本轮已将建模层标准收紧为：
  - 可编辑字段只有在拿到 `readback_verified` 这类强证据时，才允许变成 `runtime_verified`。
  - `dom_binding / request_binding / option_binding / upload_binding` 现在只作为线索保留，不再作为发布级真值。
- 已确认字段语义对齐此前仍混入内部实现身份：
  - `BootstrapRuntimeProbeValidationService` 原先在 declared/runtime 对齐时仍使用 `id / name / requestFieldName`。
  - 这些值属于页面实现名或请求路径，不是业务字段语义。它们会把“请求字段恰好相似”误当成“同一声明字段”，尤其容易污染日期/选择/附件字段。
- 本轮已将 declared/runtime 对齐身份收紧为：
  - `fieldKey / canonicalFieldKey / aliases / label`
  - `id / name / requestFieldName` 继续保留在运行合同中给执行器消费，但不再参与语义对齐判定。
- 新增回归后可以锁住两类错误：
  - 不能只靠 `requestFieldName` 就把 runtime contract 认成声明字段
  - 合法的语义别名链路 `canonicalFieldKey / aliases` 仍然能对齐，不会因为收紧身份而完全失配
- 这一步解决的是“字段模型已验证但其实没验证”和“内部字段名污染语义对齐”两个核心架构问题；它还没有解决浏览器 readback 对复杂控件读不准的问题。

## 2026-05-25 字段级 Prober 诊断层实现
- 本轮实现的是通用字段级证据评估层，不是针对 55 个流程或某个字段的适配代码。
- 新增 `BootstrapRuntimeFieldProbeResult` / `BootstrapRuntimeFieldProbeSummary`，用于表达每个声明字段的 `verified / needs_probe / blocked / skipped` 状态、证据来源、回读状态、请求绑定状态、阻断原因和下一步探测计划。
- `BootstrapRuntimeProbeValidationService.buildExecutionResult(...)` 现在会同时输出：
  - `fieldProbeResults`
  - `fieldProbeSummary`
  - `diagnostics.details.fieldProbeResults`
  - `diagnostics.details.fieldProbeSummary`
- Worker 侧 `ProcessValidationResult` 现在透传 `fieldProbeResults/fieldProbeSummary`，并在 `field_probe:*:runtime_result` artifact 中保存字段探测结论。artifact 状态优先使用字段探测结论：`verified -> verified`、`needs_probe -> active`、`blocked -> blocked`、`skipped -> skipped`。
- Runtime agent 现在优先使用 `fieldProbeResults` 判断字段缺口：
  - `needs_probe/blocked` 会生成 `runtimePatches.patchType = field_probe_queue`，包含字段顺序、目标、缺失证据、候选 selector/requestFieldName/controlFamily。
  - `needs_probe/blocked` 字段不会因为 runtime contract 里有 DOM/request 绑定而被升级为 `runtime_verified`。
  - runtime evidence 的 process finding 会带回 `fieldProbeSummary/fieldProbeResults`，供 critic/publisher 和后续调度判断。
- 可编辑字段只具备 `request_binding` 时，会被标记为 `needs_probe` 和 `request_binding_without_readback`，不会因为请求字段存在就被当作真实填入业务表单。
- 字段通过条件仍遵守当前真值标准：真实回读、系统派生、只读等强证据；附件和选项字段也必须有回读类证据，不能只看点击/上传动作被执行。
- 这一步解决的是“失败时无法清楚知道哪个字段缺哪类真实证据”的问题，为后续逐字段真实探测执行器提供统一输入输出；它还没有实现新的浏览器逐字段重试动作。
- 已验证：
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-prober.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir packages/shared-types build`

## 2026-05-19 真实业务提交失败根因
- 最新失败任务：`a0fabb06-1524-4414-9fbd-0d3acd858fd2`，状态 `VALIDATION_FAILED`。
- 这次不是系统没跑，也不是跳过校验；API 日志显示 3 次 `POST /api/v1/bootstrap/internal/runtime-validate -> 201`。
- 三条流程失败类型不同：
  - `flow_5773afc6 / 科员请假申请`：真实业务页面拦截，提示 `申请时间为日期时间类型，格式不正确`，并提示 `请假开始时间不能为空 / 请假结束时间不能为空`。字段表面标记 filled，但真实业务隐藏/复合日期字段没有被正确写入。
  - `flow_fe0e50d9 / 西安工程大学用印申请单`：字段都 runtime_verified，但 `submitEvidence=false`、`businessRecordEvidence=false`。实际发出的请求是 `POST /seeyon/rest/cap4/form/saveOrUpdate`，业务返回 `操作成功` 和 `content.id`，但该候选 `candidateTerminalLike=false`，没有证明业务系统中存在可见保存待发/草稿流程记录。
  - `flow_e7744a57 / 信访登记`：runtime 在 `index=20,type=evaluate` 超时，属于执行器 evaluate 阶段阻塞，需让长脚本/捕获阶段可被 deadline 中断并输出阶段性诊断。
- 为什么“之前能过，现在失败”：之前成功口径把页面/接口正向返回或内部 ID 当成成功；现在要求业务系统可验证记录后，暴露出 `saveOrUpdate` 这类非终态保存接口并不等于“保存待发业务记录已创建”。这是伪成功被新标准拦住，不是应该放宽。

## 2026-05-19 可执行修复方案
- 捕获器修复：`capture_form_submit` 默认应真实点击终态按钮并捕获点击后的实际网络请求；点击前的合成表单候选只能作为兜底，不能默认跳过点击。目的：避免把普通表单内容保存接口当成终态保存待发/提交。
- 候选选择修复：URL network submit 对多个候选请求排序时，应优先选择 `terminalLike=true` 且 completionKind 匹配的请求；非终态请求即使有业务字段 ID，也不能通过最终业务成功口径。
- 证据链修复：runtime probe 继续要求 `businessRecordEvidence`；如果没有 query/status 能力，必须由终态请求本身提供明确终态业务记录信号，否则保持 `truth_missing`。不能把内部 submissionId、stub、普通 content.id 当成最终成功。
- 字段格式修复：页面反馈中出现日期/日期时间格式错误时，不改样例、不写流程硬编码；由通用反馈修复逻辑根据业务页面反馈定位相关字段并重新填充真实格式，再重试终态按钮。
- 超时修复：evaluate 长脚本需要更细粒度阶段记录和中断路径；超时后保留已执行步骤、当前阶段、已捕获候选，便于下一轮自动修复，而不是只报 `index=20`。

## 2026-05-20 继续诊断 `c259874a` 的真实 runtime 失败
- 最新任务 `c259874a-5f97-4f1a-aa2f-51863cdf5dc8` 仍为 `VALIDATION_FAILED`，说明当前系统在新标准下没有伪成功。
- 用印流程的真实点击已经推动页面进入前置业务链路：`checkAffairAndLock4NewColJson`、`checkTemplate`、`rest/cap4/form/saveOrUpdate`、`WFAjax.transBeforeInvokeWorkFlow`、`WFAjax.executeBeforeEvent`、`validataDeeFormDev`、`achieveTaskType`、第二次 `saveOrUpdate`。这证明前置请求放行修复有效，但最终业务可见草稿/提交请求仍未被捕获。
- 当前终态判断存在两个通用 bug：
  - `createSyntheticSubmitCandidates` 把 trigger attribute 候选写成 `terminalLike: terminalLike || true`，会把完成意图不兼容的候选强制视为终态。
  - `isLikelyTerminalSubmitRecord` 先检查 rawBody 的 `send/submit`，后检查 URL 中的 `saveOrUpdate`，导致普通保存接口只要请求体包含提交意图字段就可能被误判终态。
- 当前程序化表单 hook 存在链路截断风险：`HTMLFormElement.prototype.submit` 被覆盖后只记录不放行。即使 click-first 模式已经允许非终态网络请求真实通过，非终态或插件中间表单提交仍会被阻断，可能导致真正终态请求永远发不出来。
- 这几个问题都是 runtime 捕获器/候选判断的通用能力问题，不是某个流程字段或学校系统适配代码。
- 复测 `fbe8b592-b6bf-4e51-ac50-0b60e0a682d0` 后确认：终态误判已被收紧，`saveOrUpdate` 不再作为候选；但捕获脚本在无终态候选时直接抛错，导致现场网络事件没有进入 artifacts，无法继续判断真实原因。
- 新增诊断原则：runtime 捕获失败不能丢证据。捕获脚本应返回 `submitCaptureFailure` 和现场事件，URL 网络提交层再根据该失败强制失败退出，避免 fallback 或伪成功。

## 2026-05-20 `12a39143` 真实 runtime 失败复盘
- 真实 runtime 任务 `12a39143-01cd-4bc6-b6da-0e9ff4889e04` 最终 `VALIDATION_FAILED`，3 个流程都没有通过发布门禁。
- `flow_5773afc6 / 科员请假申请` 的失败不是没有填字段，而是字段绑定错误：页面快照显示真实字段有 `#field0005` `请假开始时间` 和 `#field0006` `请假结束时间`，但运行时把“开始日期/结束日期”都绑定到了 `#field0001` `申请时间`。核心缺陷是日期范围字段的通用 fallback 已存在，但放在普通标签匹配之后，先被“申请时间”这类泛化时间字段抢中。
- `flow_fe0e50d9 / 西安工程大学用印申请单` 捕获到了 9 个事件，其中第 9 个是 `form.submit` 到 `collaboration.do?method=send`，并携带 `_json_params`。当前候选为 0 的原因是 completionKind 为 draft 时，只看请求 URL/字段会把 `method=send` 判成提交意图，从而误杀“用户点击保存待发后由通用 send endpoint 承载”的真实终态请求。
- `flow_e7744a57 / 信访登记` 卡在 `index=20,type=evaluate`，原因是 capture 内部等待时间默认取外层 step timeout。没有新事件时内部循环等满 45000ms，外层浏览器任务同一时间超时，导致脚本无法返回 `submitCaptureFailure`、timings 和现场事件。
- 通用修复方向：
  - 日期范围字段优先按真实页面中同一行/同一组的开始/结束边界控件匹配，再退回普通标签匹配。
  - 真实点击触发后的捕获请求继承触发按钮的 label/intent/completionKind，避免通用后端 endpoint 名称掩盖用户点击的终态意图。
  - capture 内部等待保留外层 step timeout 的安全余量，失败时返回证据而不是被任务超时吞掉。

## 2026-05-20 `4c1cd396` 复测后新增根因
- 最新真实 runtime job `4c1cd396-f347-4bc8-8eb3-c127ad9072d1` 仍为 `VALIDATION_FAILED`，三条流程均没有业务系统成功证据。
- 请假和信访只捕获到 `checkTemplate` / `checkAffairAndLock4NewColJson` 这类前置校验 XHR，说明触发控件选择仍可能点到包含整页工具栏的非叶子容器，而不是保存待发按钮本体。
- 用印流程已捕获真实 `form.submit -> collaboration.do?method=send` 终态候选，但后端实际执行了 `WFAjax.executeBeforeEvent` 前置 AJAX。原因是后端重算候选意图时没有纳入捕获候选的 `triggerLabel/triggerIntentText/triggerCompletionKind`，同时把请求体字段名里的 `submitStyleAfterStepBack` 误当成提交意图。
- 该问题是通用 runtime 触发器/候选排序缺陷，不是某个流程字段或 XPU OA 的流程硬编码问题。修复方向应是：
  - 触发控件解析优先叶子级交互控件；带有后代按钮的容器即使文本包含目标词，也不应压过真实按钮。
  - URL 网络提交候选意图判断必须使用 captured trigger context。
  - 不把非动作字段名中的 `submit` 当作提交意图；`method=send` 这类通用 endpoint 在触发按钮是 draft 时可作为 draft 终态入口。

## 2026-05-18 Scope
- 用户问题：数据库中是否有多余的表，数据库表是否太乱。
- 审计方式：只读检查 Prisma schema、迁移文件、实际 PostgreSQL 表、表行数和代码引用。
- 风险原则：空表不直接判定为多余；删除/合并表需要先备份并确认业务生命周期。

## 2026-05-18 Database Table Audit
- 实际连接库：`uniflow_oa`，用户 `uniflow`，PostgreSQL `202.200.206.250:5432`。
- 实际用户表全部在 `public` schema；未发现其他 schema 下的用户业务表。
- `prisma/schema.prisma` 通过 `@@map` 定义 52 张表；数据库 `public` 下也正好 52 张表；`comm` 对比无差异。结论：没有明显“代码 schema 之外多出来”的业务表。
- 当前库没有 `_prisma_migrations` 表；说明这套库没有标准 Prisma 迁移状态记录，后续升级/回滚可追踪性较弱。这是结构治理风险，不是多余业务表。
- 迁移目录里同时存在 `0_init_postgresql` 和较早 MySQL 风格迁移目录，如 `20260305083853_init_mysql` 及若干使用反引号的迁移；实际库是 PostgreSQL，说明迁移历史经历过数据库方言切换。代码层面比较乱，但当前实际库表结构已对齐 PostgreSQL schema。
- 精确行数：24 张表为 0 行；最大数据表是 `audit_logs` 3011、`chat_messages` 1376、`chat_sessions` 218、`attachment_assets` 96、`attachment_bindings` 95、`bootstrap_artifacts` 48、`field_irs` 25。
- 当前核心业务数据很小：`connectors` 1、`process_templates` 3、`remote_processes` 3、`mcp_tools` 3、`tool_registries` 3、`tool_versions` 3、`submissions` 2。
- 已确认源码仍有明确读写的空表/近空表：`auth_bindings`、`auth_session_assets`、`connector_secret_refs`、`user_delegated_credentials`、`reference_datasets`、`reference_items`、`api_upload_jobs`、`api_upload_attempts`、`submission_statuses`、`sync_logs`、`webhook_inboxes`、`permission_policies` 等，不建议仅因当前为空删除。
- 最像历史遗留/废弃候选的表：`process_steps`、`ui_action_graphs`。两表 0 行，无外键，源码引用只出现在 `schema.prisma` 和初始迁移中，未看到业务服务读写。
- 需要保留观察的空表：`parse_tasks`、`drift_events`。它们也是 0 行，源码未看到业务服务主动读写，但它们挂在租户/初始化任务模型上，属于预留/旧设计表，删除前应先确认产品路线。
- 空的 IR/校验表不建议直接删：`rule_irs`、`permission_irs`、`replay_cases`、`replay_results` 当前 0 行，但 `ir-normalizer`、`bootstrap` 页面/服务、`replay-validator` 有读写路径，属于功能未产生数据或本轮任务未触发。
- 表数量“看起来多”的主要原因是模块被拆得细：初始化任务产物、流程 IR、连接器能力/认证、同步状态、MCP 工具注册、附件、聊天、审计各自独立建表。设计上不是明显失控，但命名和历史演进痕迹会让维护感受偏乱。

## 2026-05-19 Cleanup Applied
- 已按低风险候选实际删除 4 张表：`process_steps`、`ui_action_graphs`、`parse_tasks`、`drift_events`。
- 删除依据：
  - 表内 0 行
  - `apps/api/src`、`apps/worker/src`、`apps/web/src` 未发现实际读写路径
  - 仅残留 `schema.prisma`、历史迁移和共享类型定义中的静态声明
- 删除前备份目录：`.logs/db-drop-unused-tables-20260519-163319/`
- 删除后结果：
  - `public` 用户表数从 52 变为 48
  - 目标 4 表在 `pg_tables` 中已不存在
  - Prisma Client 重新生成且 `apps/api` / `apps/worker` 类型检查通过

---

# Prior Findings: 页面数据加载慢

## Observations
- 全局 `AuthBootstrap` 会在本地 profile 不存在时先请求 `/api/v1/auth/me`，页面导航前会多一跳鉴权确认。[apps/web/src/app/components/AuthBootstrap.tsx:36]
- 大部分页面是 client component，首屏先渲染空壳，再在 `useEffect` 里拉业务数据，典型页面包括首页、流程库、连接器、初始化中心、提交记录。[apps/web/src/app/components/HomeContent.tsx:140] [apps/web/src/app/processes/ProcessesContent.tsx:55] [apps/web/src/app/connectors/ConnectorsContent.tsx:70]
- 首页一次并发拉 `/dashboard/overview` 和 `/process-library`，但流程库接口本身会做较重的 bootstrap hydration；首页其实只需要前几个流程。[apps/web/src/app/components/HomeContent.tsx:143] [apps/api/src/modules/process-library/process-library.service.ts:111]
- `process-library.list` 会查 published templates 后再查 bootstrap jobs / artifacts 做 validation 合并，属于重列表接口。[apps/api/src/modules/process-library/process-library.service.ts:111] [apps/api/src/modules/process-library/process-library.service.ts:444]
- `connectors.list` 会带 `processTemplates.take: 3` 和嵌套 `resolveConnectorAccessMode` 需要的 uiHints；列表页和详情页都在客户端再拉一次，造成首屏和详情页双重等待。[apps/api/src/modules/connector/connector.service.ts:149] [apps/web/src/app/connectors/ConnectorsContent.tsx:70]
- `submissions` 页面有 `setInterval(60000)` 轮询 + focus/visibility 立即刷新 + SSE，同时首次加载也会请求一次；`chat` 页面对会话和当前 session 也有轮询。[apps/web/src/app/submissions/SubmissionsContent.tsx:154] [apps/web/src/app/chat/page.tsx:763]
- `bootstrap` 列表页每 5 秒刷新一次 jobs，且详情页一次加载 job + report + 大量嵌套数据，容易形成感知上的卡顿。[apps/web/src/app/bootstrap/BootstrapContent.tsx:607] [apps/web/src/app/bootstrap/[id]/page.tsx:28] [apps/api/src/modules/bootstrap/bootstrap.service.ts:275]
- `getJob` 会一次性 include sources/reports/flowIRs/fieldIRs/ruleIRs/permissionIRs/adapterBuilds/repairAttempts/replayCases/replayResults，详情 payload 偏大。[apps/api/src/modules/bootstrap/bootstrap.service.ts:275]
- `listWorkbenchItems` 会查 submissions、templates、drafts 三类数据，再排序截断，返回量和映射成本都不低。[apps/api/src/modules/submission/submission.service.ts:541]

## Conclusions
- 主要慢点不是单一接口，而是“客户端二次加载 + 重接口 + 高频轮询 + 详情页一次性大 payload”叠加。
- 现有代码里已经存在 `fetchApi/getServerAuth`，说明服务端预取是可落地的，不需要重造鉴权链。[apps/web/src/app/lib/auth.ts:147]

## 2026-05-18 Runtime Failure Root Cause
- 最新 bootstrap job `175c9478-2310-4a6f-a88d-37db28068994` 的 job 级状态是 `PARTIALLY_PUBLISHED`，不是整体启动失败；真正被阻断的是 `flow_e7744a57` `信访登记`。
- 失败点落在 `field_12 / 访件来源`：
  - `field_probe:flow_e7744a57:field_12` 显示该字段在运行时被建模为 `controlType: radio`，但 `contractStatus` 仍是 `semantic_only`。
  - `field_probe:flow_e7744a57:field_12:runtime_result` 显示 `filled: false`，`contract: null`，并返回 `Locator is not a native <select> element and no matching selectable option could be resolved`。
- 这说明失败不是“页面没打开”或“字段不存在”，而是通用运行器在这个字段上把可选项控件走成了 `select` 路径，但现场 DOM 不是原生 `<select>`，且没有解析出可点击/可选的有效选项。
- 由于 `field_12` 先卡住，后续 `field_13` 到 `field_17` 都没有继续完成，critic 报告因此把该流程判为 `publishable: false`。
- 结论：这是运行时控件类型/选项解析不一致导致的真实业务校验失败，不是 job 创建失败，也不是 502 或登录失败。

## 2026-05-18 Fix Direction
- 修复点应在 `PlaywrightBrowserEngineAdapter.selectOptionWithFallback`，不是流程解析器。
- 通用原则：选择类字段一旦存在目标选项，且 locator 明确不是原生 `select`，应优先尝试真实点击候选项；只有无法点击、无法通过隐藏 select 赋值、无法通过锚点/全局可见选项定位时，才返回不可解析错误。
- 选中成功会由 `recordFieldOutcome` 写入 `fieldOutcomes`，后续 `buildRuntimeFieldContractsFromPreflight` 会把 `choice_selected` 转成 `dom_binding + option_binding`，满足初始化发布前的运行时契约证据要求。
## 2026-05-19 `url_example.txt` 真实 Runtime 初始化验证

- 测试任务：`bootstrap_jobs.id = e93d8932-9ff3-45c7-a96c-c14fafe6d5ee`
- 测试方式：创建任务时显式传入 `authConfig.validationEnabled = true`，确保 worker 不走 `bootstrap_validation_reserved` 跳过分支。
- 任务最终状态：`AUTH_PENDING`
- 任务最终停留信息：
  - `stalledReason = 等待认证绑定或后端登录配置后继续实测`
  - `lastError = 当前没有流程通过发布门禁，但仍存在可重试的运行期失败。`

### 真实 Runtime 已执行的证据

- `bootstrap_task_runs` 中 `planning/modeling/runtime/critic/publish` 五个 task 全部完成。
- worker 日志出现：
  - `Processing job e93d8932-9ff3-45c7-a96c-c14fafe6d5ee`
  - `-> VALIDATING`
  - api 日志出现 3 次 `POST /api/v1/bootstrap/internal/runtime-validate`
- 说明这次不是伪成功，也不是保留校验位，而是确实进入了真实 runtime 校验流程。

### 失败结论

- `bootstrap_reports.evidence` 显示：
  - `runtime_gate: 0 passed, 3 partial, 0 failed`
  - `blockedFlowCodes = ["flow_5773afc6","flow_fe0e50d9","flow_e7744a57"]`
- 三个流程都没有通过真实 runtime 发布门禁，因此这次初始化在“必须真实 runtime 成功”的标准下判定失败。

### 核心根因

- runtime 校验阶段使用的是 `bootstrapJob.authConfig` 作为 `connectorSeed.authConfig`：
  - 代码位置：`apps/worker/src/processors/bootstrap.processor.ts:5745-5753` 和 `5837-5845`
- 该 job 当时保存的 `authConfig` 只有：
  - `{"accessMode":"direct_link","bootstrapMode":"page_flow_only","validationEnabled":true}`
- 这意味着 runtime 校验时还没有拿到 discovery 阶段后续补全出来的：
  - `platformConfig.authDiscovery`
  - `platformConfig.oaBackendLogin`
- 最终发布后生成的连接器 `e8473a8c-8044-47ae-b6ae-536684949dca` 已经具备这些配置，但为时已晚；真实 runtime 校验早于该连接器完整配置可用的时点。

### 直接后果

- `BootstrapRuntimeProbeValidationService` 在 `auth_readiness_evaluated` 阶段把 3 个流程全部判成：
  - `failureType = auth_failed`
  - `reason = 系统已完成流程解析，但当前连接器缺少可复用登录态或后端登录配置，无法自动实测。请先完成该业务系统的认证绑定或配置可复用登录能力后再试。`
- 因为 runtime 根本没有进入真实提交，字段契约也没有被进一步验证，因此报告里同时出现了大量 `field_contract:*:unverified`。

## 2026-05-19 真实 Runtime 初始化修复结论

- 根因修复点不是放宽门禁，而是统一 runtime probe 与最终 connector 的认证配置来源。
- [`apps/worker/src/processors/bootstrap.processor.ts`](/root/BPM_Agent/apps/worker/src/processors/bootstrap.processor.ts) 中：
  - `runInlineRuntimeProbeValidation(...)`
  - `runInlineApiRuntimeProbeValidation(...)`
  现在都先调用 `buildBootstrapRuntimeProbeAuthConfig(...)`，后者再统一走 `inferBootstrapExecutionAuthConfig(...)`。
- 这样 direct-link / page-flow bootstrap 在 runtime 校验阶段拿到的 `connectorSeed.authConfig`，会包含 discovery 阶段本来就能推导出的：
  - `platformConfig.authDiscovery`
  - `platformConfig.oaBackendLogin`
  - 以及对应的 `entryUrl/businessBaseUrl/targetBaseUrl`
- 修复后真实任务 `c4cd6f20-edfc-443d-8761-a2e57ccf8229` 的关键证据：
  - `bootstrap_jobs.status = PUBLISHED`
  - API 日志存在 3 次 `POST /api/v1/bootstrap/internal/runtime-validate -> 201`
  - `runtime_gate` 结果为 `3 passed, 0 partial, 0 failed`
  - `validation_decision:runtime_outcome.decision = pass`
  - `runtime_contract:pre_publish` 记录 3 个流程都已自动实测通过，并拿到真实业务侧保存待发/草稿态业务编号
- 这说明当前问题已经从“认证准备阶段假失败”转为“真实 runtime 成功发布”，并且不是通过 `validationSkipped=true` 或 `bootstrap_validation_reserved` 绕过去的。

## 2026-05-19 `url_example.txt` 重新实测结果

- 重新发起任务 `d832da6a-7516-4fa4-be03-e8ecb4678ee7` 后，worker 日志显示确实执行了 3 次真实 runtime validate。
- 最终任务状态是 `PARTIALLY_PUBLISHED`，不是全量成功，也不是跳过成功。
- 业务层真实证据：
  - `flow_fe0e50d9 / 西安工程大学用印申请单` 成功到达保存待发/草稿态，`runtime_contract` 写入业务编号 `-5518063864064490790`
  - `flow_5773afc6 / 科员请假申请` 在真实业务终态被阻断，报错为日期时间格式不正确和请假开始/结束时间不能为空
  - `flow_e7744a57 / 信访登记` 在 runtime probe 阶段超时，`index=20, type=evaluate`
- `bootstrap_reports` 显示：
  - `runtime_gate: 1 passed, 2 blocked`
  - `runtime_evidence` 只认 1 个流程具备真实提交成功证据
- 结论：初始化链路已经能真实打到业务系统，但 `url_example.txt` 所覆盖的 3 个流程里只有 1 个当前可真实发布，另外 2 个仍需修复字段格式/探测超时问题。
## 2026-05-21 对话意图未理解根因
- 现象对应会话：`042a38cc-904e-4821-914f-8c18d2f2f3fe`。
- 数据库事实：14:14 `我要登记` 和 14:17 `我要登记信访` 返回“抱歉，我没有理解您的意图”；14:42 同一句 `我要登记信访` 返回“正在为您填写‘信访登记’，还差 12 项信息”。
- 旧进程日志：`.logs/runs/2026-05-20-134731_start_api-web-worker/diagnostics/runtime-diagnostics.jsonl` 中 `assistant.intent.detect` 两次失败，分别为 LLM API `503` 和 `stream has been aborted`。
- 当前进程日志：`.logs/runs/2026-05-21-063939_start_api-web-worker/diagnostics/runtime-diagnostics.jsonl` 中 `assistant.intent.detect` 成功返回 `create_submission`，`assistant.flow.match` 成功返回 `flow_e7744a57 / 信访登记`。
- 代码路径：`apps/api/src/modules/assistant/agents/intent.agent.ts` 捕获 LLM 异常后调用 `detectIntentConservatively()`，该 fallback 当前固定返回 `ChatIntent.UNKNOWN`；`apps/api/src/modules/assistant/assistant.service.ts` 对 unknown 返回“没有理解您的意图”。
- 结论：问题根因是 LLM 意图识别调用失败后的降级策略过保守，而不是业务流程解析失败。当前服务重启后已能识别同一句话。
- 进一步确认：`.env` 配置为 `OPENAI_BASE_URL=https://api.deepseek.com`、`LLM_MODEL=deepseek-chat`、未配置自定义 `LLM_TIMEOUT`，因此使用默认 60000ms。14:17 的 `stream has been aborted` 持续 60224ms，和默认 60s 超时/上游断流一致。
- 当前用相同 `.env` 直接调用 `deepseek-chat` 已返回 HTTP 200，耗时约 1.3s；响应体实际模型名为 `deepseek-v4-flash`，说明服务商侧当前可用，并会把该模型别名路由到实际模型。
- 现有 LLM 客户端错误日志只记录 `error.message` 和 stack，没有记录 `error.response.status/data`，所以无法从历史日志恢复 503 的上游响应体。可确认的直接原因是上游返回 503 和后续连接断流，不能证明是本地流程库或流程匹配错误。

## 2026-05-21 信访登记处理失败根因
- 最新失败提交：`submissions.id = a19e5d5e-87a1-47aa-b12e-230ea8f2d5f7`，会话 `042a38cc-904e-4821-914f-8c18d2f2f3fe`，流程 `flow_e7744a57 / 信访登记`。
- 对话阶段正常：15:02:59 匹配到 `信访登记`，15:03:06 LLM 提取 13 个字段，15:03:28 用户补充“是”后确认表单，15:03:41 用户触发 `__ACTION_CONFIRM__`。
- 数据库状态：`submissions.status = failed`，`errorMsg = Browser step timed out after 45000ms: index=20, type=evaluate`，`oaSubmissionId` 为空。
- 事件表：先 `created/pending`，随后 `submit_failed/failed`。失败 payload 显示使用 `url-network` 提交通道，`jumpUrl` 是 OA 信访登记新建页。
- 运行证据：preflight 已执行 20 个步骤，最后成功执行到 `index=19`，即字段 `field_17 / 问题发生地` 输入完成。失败发生在下一步 `index=20`。
- 模板定义：第 20 步是 `evaluate` builtin `capture_form_submit`，目标是点击/捕获 `保存待发`，`completionKind=draft`，内部 capture timeout 配置为 12000ms。
- 实际结果：`submitCapture`、`submitCaptureEvents`、`submitCaptureCandidates`、`submitFields`、`submitRawBody` 均为空，说明没有拿到终态网络提交证据。
- 页面快照异常：OA 页面按钮候选中 `#sendId_a` 显示 `label=保存待发,text=发送`，`#saveDraft_a` 显示 `label=发送,text=保存待发`，存在按钮 label/text 交叉错位。当前触发器按 `保存待发` 精确匹配时可能选错目标或卡在捕获脚本。
- 字段填充异常：执行步骤显示 `field_16 / 上访内容` 和 `field_17 / 问题发生地` 记录到同一个 textarea selector。页面快照进一步证实：snapshot 16 中“上访内容”出现了用户诉求；snapshot 17 填写“问题发生地”后，表格摘要变成“上访内容 网信处 网信处 问题发生地...”，说明 `field_17` 很可能写到了“上访内容”控件里，而真实“问题发生地”没有填入。
- 代码机制原因：`capture_form_submit` 在进入内部 `timeoutMs=12000` 捕获等待前直接执行 `trigger.click()`。如果业务页面点击处理函数同步卡住或阻塞，脚本不会进入内部等待/返回分支，最终只能被外层 `Browser step timed out after 45000ms` 强杀。这解释了为什么没有 `submitCaptureEvents`、`submitCaptureCandidates` 和 timings。
- 结论：这次处理失败不是流程没识别、不是没有进入业务系统；它至少有两类 runtime 问题：字段真实绑定不可靠，终态按钮捕获/点击阶段卡死。最终没有形成真实保存待发/提交请求证据，因此业务系统没有记录，系统也正确标记为 failed。

## 2026-05-21 信访登记深层原因继续下钻
- 用户表单数据已经正确进入 `submissions.formData`，包括 `field_16=回母校谈合作...` 和 `field_17=网信处`；因此本次不是前端没有收集信息，也不是 LLM 字段抽取完全失败。
- 当前发布模板 `bcbcf6cd-1abb-4ca9-91f3-08aad78bda7a` 的运行步骤仍是语义目标：`field_16 -> target text 上访内容`、`field_17 -> target text 问题发生地`，没有持久化唯一 selector。
- 但初始化 artifact `runtime_patch:flow_e7744a57` 中，`field_7/field_9/field_10/field_11` 多个普通 input、以及 `field_16/field_17` 两个 textarea，都被标记为相同的泛化 CSS selector，例如 `div.cap-field > section.cap4-textarea... > textarea:nth-of-type(1)`。
- 该 selector 不是字段唯一定位；它描述的是一类 CAP4 textarea 结构。运行时用 Playwright `locator(selector).first()` 时会命中第一个同类控件，导致后续字段写到前面的字段上。
- `runtime_agent` 把这些非唯一 selector 仍记录为 `dom_binding`，`critic_agent` 只看字段是否有 runtime evidence，没有检查“同一个 DOM binding 是否被多个不同字段复用/冲突”，所以发布门禁把不干净契约判成 `publishable=true`。
- `process_templates.uiHints.pageFlowDefinition.fields` 中没有保存 runtime contract/selector；当前运行时仍要重新按 label 推断控件，而不是直接复用初始化实测出的稳定链路。这和“初始化阶段生成可复用稳定链路”的目标不一致。
- 按钮侧也有同类污染：页面快照中 `#sendId_a` 是 `text=发送,label=保存待发`，`#saveDraft_a` 是 `text=保存待发,label=发送`。根因是 label 提取优先走 `extractElementLabel/findSemanticFieldRoot`，对工具栏按钮这类交互控件会从相邻/祖先区域拿到别的按钮文字，而不是优先使用按钮自身可见文本。
- `capture_form_submit` 的点击在页面 `evaluate` 内同步执行；如果点错按钮或 OA 的点击处理同步阻塞，内部 capture timeout 不会生效，最终只能被外层 `BrowserStepTimeoutError` 杀掉，导致没有返回 `submitCaptureEvents/candidates/timings`，证据链断裂。
- 继续确认发布链路：同一个 job 下存在两个 `flow_model_ir:flow_e7744a57` artifact，旧 artifact 在 08:20:22 创建且无 runtimeBinding，新 artifact 在 08:21:56 创建且含 runtimeBinding；模板在 08:21:57 创建，但仍没有这些 runtimeBinding。
- 代码链路显示 `runRuntimeValidationRound(...)` 后直接调用 `runCompiling(bootstrapJob, ...)`，传入的是处理开始时的旧 `bootstrapJob` 对象；如果不重新加载 job+artifacts，`getPageFlowDefinitions(bootstrapJob)` 合并时看不到 runtime 轮次新增 artifact。结果是“初始化实测学到的绑定”没有进入发布模板。
- 初始化时 `flow_e7744a57` 的 runtime 证据确实捕获过 `collaboration.do?method=saveDraft`，响应中有 `parent.endSaveDraft(...)` 以及多个业务侧 ID；所以“当时初始化通过”不是完全没有打到 OA。
- 但该通过标准仍低于当前要求：`businessRecordEvidence.queryConfirmed=false`，状态查询链路是 `skipped`。系统把保存待发响应里的 ID 和 `businessRecordSignals` 当成业务记录证据，没有再到 OA 列表/详情页查询确认记录可见。
- 初始化捕获里 `triggerLabel/triggerIntentText` 已经是整页大段文本，`resolve_trigger` 用时 9 秒以上，说明按钮定位当时也不干净，只是那次最终碰巧触发了 `saveDraft`。后续实际使用同一模板时，因为没有持久化稳定触发器和字段绑定，就会重新走不稳定定位。

## 2026-05-21 真实业务回读门禁复测
- 旧门禁复测任务 `19a68ea6-3b21-4531-978c-dd4ed9d962b4` 结果为 `PARTIALLY_PUBLISHED`，只发布 `flow_fe0e50d9 / 西安工程大学用印申请单`。
- 该发布不满足用户要求的真实业务成功标准：`businessRecordEvidence.queryConfirmed=false`，只是 `saveDraft` 响应里出现业务侧 ID 和 `submitConfirmed=true`。
- 已将通用门禁收紧为：`submit` 响应 ID 只能作为提交响应信号，不能作为业务记录存在证明；只有 `queryConfirmed=true` 才能让 `hasBusinessRecord=true`。
- 新门禁复测任务 `4aa821cc-4b79-4252-b756-025262777a31` 使用同一份 `url_example.txt`，真实执行 3 次 `/bootstrap/internal/runtime-validate` 后最终 `VALIDATION_FAILED`，没有发布任何流程。
- `flow_5773afc6 / 科员请假申请`：失败在终态提交候选，`Clicked submit trigger did not yield a real terminal submit candidate`，说明没有捕获到可用的真实终态请求。
- `flow_fe0e50d9 / 西安工程大学用印申请单`：`saveDraft` POST 返回 200 且有 `parent.endSaveDraft(...)` ID，但无状态查询链路，`queryConfirmed=false`，因此被 `truth_missing` 阻断。
- `flow_e7744a57 / 信访登记`：`saveDraft` POST 返回 200 且有 `parent.endSaveDraft(...)` ID，但无状态查询链路，`queryConfirmed=false`，因此被 `truth_missing` 阻断。
- 当前剩余核心缺口：初始化 runtime 能触发保存请求，但系统还不会自动学习/生成“业务系统列表或详情页回读这条记录”的 `queryStatus` 链路；没有这条链路时不能再发布，避免伪成功。

## 2026-05-22 提交状态真值模型落地
- 当前系统已不再把“无回查的提交结果”落回 `pending`，而是区分成三层状态：
  - `pending`：仅表示排队或尚未完成本次执行
  - `confirming`：提交动作已发出，系统正在做 `queryStatus` 业务回查
  - `draft_unconfirmed` / `submitted_unconfirmed`：提交动作已触发，但还没有业务系统可复核的成功证据
  - `draft_saved` / `submitted`：只有 `queryStatus` 成功返回非 error 后才允许进入
- 这轮改动解决的是“状态语义混乱”，不是字段填写或初始化探测能力本身，因此没有引入任何流程/系统定制逻辑。
- 已修复的核心误判点：
  - `executeSubmission()` 中 `submitResult.success=false` 之前不会强制进入失败分支，现在会直接 fail fast。
  - 提交成功但无业务回查时，之前状态会停在 `pending`；现在会落为 `draft_unconfirmed/submitted_unconfirmed`。
  - 对话和工作台之前会把部分中间状态展示成“审批中/已提交成功”；现在只对 `queryStatus` 已确认的记录展示这些文案。
- 已统一的状态查询入口：
  - `SubmissionService.refreshTrackedSubmissionStatuses()` 改为调用 `DeliveryOrchestratorService.queryStatus()`，不再绕回旧 adapter 查询路径。
  - `StatusSyncService` 也改为调用 `DeliveryOrchestratorService.queryStatus()`，确保手动查询、列表刷新、后台同步三条链路共享同一套 `queryStatus` 路由与真值标准。
- 已验证结果：
  - API 类型检查通过
  - Web 类型检查通过
  - 核心状态单测通过：
    - `submission.service.spec.ts`
    - `assistant.service.spec.ts`
    - `submission-status.util.spec.ts`
    - `chat-process-state.spec.ts`
- 额外说明：
  - `status.service.integration.ts` 与 `status-sync.service.integration.ts` 当前文件本身不在默认 Jest TypeScript 测试变换链路里；临时单跑会因为测试配置缺少 TS transform 而不是业务代码本身报错。两份文件的断言已同步到新状态语义，但这不属于本轮生产逻辑缺陷。

## 2026-05-22 日期区间字段误绑细化结论
- 对 `bc3c5c90-e8ae-4691-9278-0f18454ee89a / flow_5773afc6` 的最新 artifact 继续下钻后，已确认当前错误不是“说明文字不够”或“后续编译丢 binding”，而是 `resolveRangeFieldAlternativeTarget()` 的 fallback 过宽：
  - 当请求字段只是 `开始日期 / 结束日期` 这种弱标签时，旧逻辑会扫描到任意带“时间/日期”字样的行，只要该行有多个输入框，就直接回退到该行首末控件。
  - 在请假流程里，这让 `申请时间` 所在行先被命中，从而把 `field_2/field_3` 都错误落到了 `#field0001`。
- 已采取的通用修复方向：
  - 范围字段 fallback 只允许在两类情况下触发：
    - sibling 控件本身存在明确开始/结束边界标签；
    - 或者当前行/同组控件与字段说明形成一致的“时间家族上下文”。
  - 初始化里已有的字段说明不再只用于 LLM 解析，也通过 `semanticHints` 进入真实 DOM 目标解析，提升像 `开始日期` 这种弱标签的定位稳定性。
- 这次修复不依赖任何具体流程名、字段 id、学校系统结构，只是把“弱语义标签不能越级替代真实上下文”这个约束写进了通用 runtime 解析逻辑。

## 2026-05-22 初始化 queryStatus 学习与运行时真值统一
- 已补上 direct-link 初始化阶段缺失的 `queryStatus` 学习产物链路：
  - `packages/shared-types/src/index.ts` 新增 `inferLearnedQueryRuntimeFromStatusResult(...)`，从真实查询执行的 request/response 中提炼可复用的 URL `networkStatus` 定义，并把业务记录 ID 模板化为 `{{submissionId}}`。
  - `normalizeDirectLinkPageFlowDefinition()` 不再用启发式 `networkStatus` 覆盖已有真实 `networkStatus`；`withDirectLinkRuntimeCompletionKind()` 现在也会同步更新 `networkStatus.completionKind`。
- 已把学习产物接进两条链路：
  - worker 初始化链路：`RuntimeAgent -> runtime_patch/runtimeModelPatch -> flow_model_ir -> BootstrapProcessor 发布定义注入`
  - API 运行时学习链路：`BootstrapRuntimeLearningService` 会把 learned query runtime 持久化进 `runtime_patch` 和更新后的 `flow_model_ir`
- 已修复一个关键真值缺口：
  - bootstrap probe 之前只看 `exists/businessRecordId/rawResponse` 等显式字段，忽略 `statusDetail.businessRecordIds` 这类通用业务记录数组。现在 `businessRecordIds` 也能构成明确业务证据。
- 已统一运行时和初始化阶段的确认口径：
  - 新增 `hasExplicitBusinessRecordSignalInStatusResult(...)` 与 `hasConfirmedStatusQueryBusinessTruth(...)`
  - `SubmissionService` 不再把“queryStatus 非 error”直接当成真实业务确认
  - `DeliveryOrchestratorService.queryStatus()` 现在会在当前路径缺少明确业务记录证据时继续 fallback 到下一个可用查询路径
- 已补回归并通过：
  - API: `submission-status.util.spec.ts`、`submission.service.spec.ts`、`delivery-orchestrator.service.spec.ts`、`bootstrap-runtime-learning.service.spec.ts`、`bootstrap-runtime-probe-validation.service.spec.ts`、`url-network-submit.service.spec.ts`
  - Worker: `bootstrap-runtime-gate.spec.ts`、`bootstrap.processor.spec.ts`
  - 类型检查：`packages/shared-types build`、`apps/api tsc`、`apps/worker tsc`
- 当前剩余未验证项：
  - 还没有在这轮代码上重新做一次真实 `url_example.txt` / 业务系统初始化验证，所以“真实 OA 已可回查并发布”的最终闭环仍需实测确认。

## 2026-05-22 queryStatus 预执行链路再定位
- 已确认一个真实架构缺陷：`UrlNetworkSubmitService.runPreflight()` 无论 `submit` 还是 `queryStatus`，都直接使用 `input.context.runtime.preflight`。
- 这意味着 URL `queryStatus` 会错误重放 submit 前置浏览器动作，包括表单填写、`capture_form_submit` 等提交专用步骤，而不是执行查询动作自己的步骤，或直接发起状态查询请求。
- 该缺陷与真实失败现象一致：
  - 用印、信访流程已经拿到 `businessRecordId` 并进入 query 阶段；
  - 但 query 诊断停在 `page_flow_queryStatus_url_network_failed` / `url_network_queryStatus_preflight_failed`；
  - 失败内部是浏览器 `evaluate` 超时，而不是状态接口返回业务失败。
- 已按通用方式修复：
  - `submit` 仍使用 `runtime.preflight`；
  - `queryStatus` 优先使用 `pageFlow.definition.actions.queryStatus.steps` 作为查询专用 preflight；
  - 如果查询动作未定义任何步骤，则完全跳过 preflight，直接执行 `networkStatus` 请求。
- 这次修复不改变成功标准，也不写流程特判；只是把查询动作从提交动作里解耦。

## 2026-05-25 门禁复核结论
- 复核发现 `PARTIALLY_PUBLISHED` 仍被多个入口当作可复用成功状态，包括流程库验证记录查询、适配器认证回退、runtime learning 历史任务查询、worker 同步和前端“已发布”统计。
- 这会造成一个核心误导：同批次中只有部分流程通过时，通过的部分会被注册/展示为可用，但用户理解的是“本次初始化成功且可投入使用”。在用户要求“初始化必须生成确切、可达、稳定、真实流程”的标准下，部分发布不应成为可用终态。
- 复核还发现 `request_binding` 曾被当作字段强证据之一。它只能证明系统知道请求里可能写哪个字段，不能证明真实业务页面对应字段已被正确填写、回读、选择或上传成功。因此可编辑字段仅靠 `request_binding` 不应升级为 `runtime_verified`。
- 本轮修复后的新口径：
  - 批量初始化只有全量流程通过真实 runtime/completeness gate 才能发布。
  - `PARTIALLY_PUBLISHED` 保留为历史状态展示和重试处理，不再作为可用流程/可复用认证/可学习链路来源。
  - 字段契约升级必须有 `readback_verified`、`system_derived`、`readonly` 或同等强证据；单独 `request_binding` 只能作为辅助证据保留。
- 当前还没有重新执行真实业务系统初始化复测，因此本轮结论只证明门禁不会再伪放行，不证明 55 个流程或 `url_example.txt` 已真实通过。

## 2026-05-25 用户输入错误透出
- 根因：后端已有不少 `BadRequestException` 中文错误，但全局异常过滤器统一返回 `message: string[]`；前端在初始化和流程库页面直接 `JSON.stringify(message)`，用户会看到数组/JSON 而不是可读问题。
- 异步初始化失败另一个缺口：列表页只显示状态，详情页只显示 `stalledReason`，普通 `lastError` 不显眼；worker 对“未识别流程”仍写英文泛化原因。
- 修复标准：HTTP 400 明确标记为 `USER_INPUT_INVALID`，包含 `userMessage` 和 `issues`；前端统一提取为一句可读提示；后台初始化失败如果由模板/参数/提交接口等用户材料问题导致，`lastError/stalledReason` 写入用户可修改的具体原因。

## 2026-05-25 初始化字段网络契约增强
- 本轮没有写任何流程/字段/系统特判，改的是“初始化如何从真实 submit 请求和真实 queryStatus 回读里提炼字段级网络执行契约”的通用层。
- 新增能力分三层：
  - `RuntimeFieldContract` / worker contract 允许记录 `readbackPath`、`request_verified`、`business_verified`，避免“只有 requestFieldName”却被当成已验证。
  - `BootstrapRuntimeProbeValidationService.buildFieldProbeResults(...)` 现在会同时检查：
    - 该字段试跑值是否真的进入终态 submit 请求
    - 该字段试跑值是否真的出现在业务回查结果里
    - 浏览器字段 readback / system_derived / readonly 是否已有强证据
  - 当“请求写入已确认 + 业务回查字段值已确认”同时满足时，即使没有浏览器 DOM readback，也会生成可发布的 `requestPatches`，并把字段契约升级为 `business_verified`。
- `applyNetworkFieldContractsToPayload(...)` 已增强为支持修改嵌套 JSON 字符串里的字段路径，例如 `_json_params.masterData.field0008.value`。这不是 Seeyon 特判，而是适用于“请求体里包了一层 JSON 字符串”的通用业务系统。
- 动态 `queryStatus` 浏览器候选也增强了字段值回读：
  - `verify_business_record_readback` 现在可接收 `expectedFields`
  - 系统会把初始化试跑时的 `formData` 自动带入只读回查验证步骤
  - 浏览器回查结果会输出 `fieldReadbackEvidence` / `fieldReadbackPaths`
- 这一步解决的是“初始化知道请求字段名，但不知道是否真写入业务系统”的老问题；它还没有实现完整的独立 `field_probe_queue` 执行器，当前仍是利用真实 submit/query 的证据做字段升级。
- 本轮本地验证通过：
  - `corepack pnpm --dir packages/shared-types build`
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/worker exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/bootstrap/bootstrap-runtime-probe-validation.service.spec.ts src/modules/bootstrap/bootstrap-runtime-prober.service.spec.ts --runInBand`
  - `corepack pnpm --dir apps/worker exec jest src/bootstrap-runtime/bootstrap-runtime-gate.spec.ts src/processors/bootstrap.processor.spec.ts --runInBand`
- 当前剩余缺口：
  - 还没把 `field_probe_queue` 做成独立的“逐字段重试执行器”
  - 还没用这轮代码重新跑一次真实 `url_example.txt` 初始化验证

## 2026-05-25 独立字段探针执行器结论
- 现有浏览器执行层已经足够支撑独立字段探针，不需要再新写一套页面操作器：
  - `BrowserTaskRuntime` 已支持按 `fieldKey` 从 `payload.formData` 取值
  - `BrowserActionExecutor.buildAdHocElement(...)` 已支持通过字段标签/说明/selector 组装通用目标
  - step 执行后的 `fieldOutcomes` / `filledFields` 已具备字段级证据结构
- 因此新的 API 执行器只需要做三件事：
  - 从 `fieldProbeResults` 生成顺序字段队列
  - 将通用字段探针步骤注入现有 `runtime.preflight` / `actions.submit.steps`
  - 用已有 `BootstrapRuntimeProberService` 重跑真实 submit/query，再把结果回交给 validation 层重算
- 这样实现后，初始化不再停留在“知道哪些字段没打通”，而是具备了自动继续逐字段真实重探的能力。

## 2026-05-25 真实初始化测试记录
- `node .tmp/run-local-url-bootstrap.js` 成功创建 job `9b55d6c0-cef3-4ed1-8322-e2879c7f2fa6`。
- 该 job 两次轮询都停留在 `VALIDATING`，`stalledReason` 为 `正在校验流程 1/3: 科员请假申请，当前已产出 0/3 条校验结果`。
- `node scripts/dev.js --mode=start --apps=api,web,worker` 启动被拒绝，提示 `api: port 3001 is already in use` 和 `web: port 3000 is already in use`。

## 2026-05-25 初始化失败深层原因与架构缺陷复核
- 针对 job `9b55d6c0-cef3-4ed1-8322-e2879c7f2fa6` 的最终复核结论：
  - `flow_fe0e50d9 / 西安工程大学用印申请单` 已通过并发布。
  - `flow_5773afc6 / 科员请假申请` 与 `flow_e7744a57 / 信访登记` 均已拿到真实业务记录证据：`submitConfirmed=true`、`queryConfirmed=true`、`hasBusinessRecord=true`。
  - 这两条流程未发布的直接原因不是“没提交到业务系统”，而是“字段级 completeness gate 未通过”。
- `科员请假申请` 的直接失败原因：
  - 声明字段 `开始日期 / 结束日期` 在 declared coverage 中仍是 `filled=false`，证据只剩 `generated_form_value`。
  - 但 runtime contracts 已经命中真实控件 `#field0005 / #field0006`，状态为 `verificationStatus=located`、`readbackVerified=false`。
  - 也就是说系统已经定位并尝试填写了真实字段，但没有拿到“读回值与请求值一致”的强证据，所以门禁阻断。
- `信访登记` 的直接失败原因：
  - 声明字段 `登记人 / 登记部门 / 登记日期 / 登记耽误 / 信访日期 / 访件来源 / 信访人员类别 / 事件类别 / 重要程度` 仍是未覆盖状态。
  - 其中 `访件来源 / 信访人员类别 / 事件类别 / 重要程度` 已有 `dom_binding + option_binding`，但 `readbackValue` 仍然只是字段标签本身，不是用户值，因此没有升级为 `readback_verified`。
  - `登记人 / 登记部门` 的 `readbackValue` 也回成了标签文字，`登记日期 / 信访日期 / 登记耽误` 则没有稳定读回值。
- 当前架构的关键问题已确认如下：
  - 字段模型分裂：建模层使用语义字段键（如 `field_1`），运行层使用真实业务字段身份（如 `field0003`、`#field0003_format`、完整 selector），后续再做 identity 归并，天然容易错配、重影和漏配。
  - identity 匹配过于宽松：`runtimeFieldIdentitiesMatch()` 允许前缀稳定匹配，contract index 同时把 `fieldKey/label/id/name/selector/placeholder` 都作为 identity，容易出现一个 runtime binding 关联多个声明字段或多个字段共用一个泛化 selector。
  - 建模层与验证层标准不一致：`modeling-tools.service.ts` 在 source 为 `executable` 时，只要看见 `dom_binding/option_binding/upload_binding/format_verified` 就能把字段标成 `runtime_verified`；但 runtime gate 又要求更强的 `readback_verified/business_verified/system_derived/readonly`。这会制造“模型已验证、runtime 实际未验证”的状态差。
  - declared coverage 信息损失：`mergeDeclaredFieldCoverageWithRuntimeEvidence()` 只有在 strong evidence 成立时才把 declared 字段升级为 `filled=true`；像 `located 但未 readback` 的中间态不会保留在 declared coverage 中，导致结果表面上只剩 `generated_form_value`，不利于诊断。
  - 字段探针执行器过于通用：`BootstrapRuntimeFieldProbeExecutorService` 在没有精确 selector 时会退回到按标签文本构造步骤；探针步骤还会同时注入 `runtime.preflight.steps` 和 `actions.submit.steps`，存在同一探针重复执行、击中标签/容器而不是实际输入控件的风险。
  - 探针保留条件过弱：字段探针只要观察到 `filled/choice_selected/upload_attached/system_derived/readonly` 就会把该步骤累积进后续 definition，即使 `readbackVerified=false`。这会把“弱观察成功”的步骤固化进最终链路，继续污染后续探测。
  - 读回策略过于统一：浏览器执行层对 `input/select/upload` 都统一走 `engine.extract()` 读回。对日期控件、包装型 select、非原生组件，这个 readback 常常读到标签、容器文字或空值，而不是业务值本身。
  - `verification_report` 产物结构仍然混合累计结果：同一个 artifact 中保留多流程 `validationResults` 数组，诊断时必须再按 `processCode/ordinality` 二次过滤，增加了下游误读与误判风险。

## 2026-05-27 真实数据测试结论
- 真实 bootstrap 入口 `node .tmp/run-local-url-bootstrap.js /root/BPM_Agent/url_example.txt` 已成功创建并完成任务：`4fed1592-f930-46ca-b3cd-f62e90f989c6`。
- 最终 job 状态为 `PARTIALLY_PUBLISHED`，`completedAt = 2026-05-27T03:58:22.979Z`。
- 报告最终结论：`Runtime gate verified 1 flows and published them. 2 flows remain blocked and need further runtime learning or repair.`
- 真实结果摘要：
  - `西安工程大学用印申请单`：submit/status query 均 `passed`，`businessRecordEvidence.hasBusinessRecord = true`，属于本轮可发布流程。
  - `科员请假申请`：`开始日期`、`结束日期` 未真正达到 `readback_verified`，`failureType = param_error`，submit/status query 不可用。
  - `信访登记`：仍有多项字段只停留在 `generated_form_value`，未真正进入 runtime filled/readback verified，`failureType = param_error`，submit/status query 不可用。
- 这次测试还暴露出 job report 的 progress 条目存在重复/交叉摘要现象，但最终 recommendation 和 job 状态一致，仍可作为当前真实结论。
- 现有 `scripts/test-submission-flow.ts` 仍然依赖已过时的接口组合（例如 `/assistant/sessions`、`/status/my`），与当前 API 不一致，不适合作为当前真实测试入口。

## 2026-05-27 为什么改了架构还是反复遇到同类失败
- 最近几轮修改，真正解决的是“伪成功”和“真值可见性”问题，不是“复杂字段真实探测”问题：
  - 现在已经能确认业务系统真实落了草稿/待发记录，说明 submit/queryStatus 主链路并非完全失效。
  - 但初始化发布仍依赖字段级真实覆盖；只要有字段停留在 `generated_form_value`、`dom_binding`、`located`，流程仍会被挡住。
- 当前字段探针的本质仍是“整流程重跑 + 看 outcome 是否 readback_verified”，不是“字段级控件协议学习器”：
  - `BootstrapRuntimeFieldProbeExecutorService.detectFieldProbeEvidence(...)` 只把 `readbackVerified/system_derived/readonly` 当 confirmed。
  - `buildProbeCandidates(...)` 主要还是从页面快照 selector、label、hint 里挑候选，再映射成 `input/select/upload` 三类通用动作。
  - 这能做验证和重试，但学不到复杂控件真实的写入协议。
- 当前 readback 机制仍不足以覆盖复杂控件：
  - 科员请假的 `开始日期/结束日期` 已定位到 `#field0005/#field0006`，但证据只有 `dom_binding`，状态一直是 `located`。
  - 信访登记里 `登记人/登记部门/登记耽误` 反复落到 `#field0003/#field0003_format`，`访件来源/信访人员类别/事件类别/重要程度` 的 readback 读出来的是字段标签，而不是选中值。
  - 这说明系统能“碰到控件”，但没有稳定证明“值真的按业务系统的控件语义写进去并显示出来”。
- 当前初始化循环的核心闭环设计仍然偏验证器：
  - 解析模板 -> 生成测试值 -> 跑整条 submit -> 提取 `fieldOutcomes` -> 标记 `needs_probe/blocked` -> 注入 synthetic probe steps -> 再跑整条 submit。
  - 这套循环没有把“字段自身的真实输入方式、确认方式、必要前置动作、隐藏字段联动、弹窗/选人/下拉协议”持久化成独立稳定契约。
  - 所以每次增强后，报告会更准确，但失败类型还是集中在日期、选人、下拉、勾选这些复杂控件。
- 结论：近期多轮改架构并非完全无效，而是主要把系统从“假成功”改成了“真实暴露失败”；真正没被解决的根因始终是同一个：当前初始化架构把复杂字段问题当成“语义匹配 + 整流程回读判定”问题，而不是“字段级真实控件协议学习”问题。

## 2026-05-27 真实初始化复测结论
- 新一轮真实初始化任务 `e94c3cab-7f54-4acc-8ce5-1cd7b87110c8` 最终仍为 `PARTIALLY_PUBLISHED`。
- 结果与上一轮一致：`西安工程大学用印申请单` 可发布，`科员请假申请` 与 `信访登记` 仍被 `param_error` 阻断。
- 清理残留后，报告里的进度条和摘要不再明显串味，但阻断类型没有变化，说明剩余问题仍在复杂字段真实写入/回读层，不在摘要层。

## 2026-05-30 信访登记删除默认字段后失败原因
- job `d18a4db5-d2d6-41a5-a893-406e06ce8c47` 表明删除 `登记人 / 登记部门 / 登记单位` 后，旧阻断消失。
- 仍失败的 3 个字段是 `信访标题 / 信访人诉求 / 问题发生地`。
- 这 3 个字段在浏览器 DOM 层显示 `filled/readback matched`，但最终 `saveOrUpdate.rawBody` 不包含对应测试值：
  - `信访标题示例`: absent
  - `信访人诉求示例`: absent
  - `问题发生地示例`: absent
- 同一请求体中能看到成功字段值：
  - `张三`: present
  - `谈合作`: present
  - `材料附件.pdf`: present
- 失败字段的 selector 不具备稳定字段身份：
  - `信访标题 / 信访人诉求 / 信访人姓名 / 联系电话` 共享同一个泛化 `input:nth-of-type(1)` 路径。
  - `问题发生地 / 上访内容` 共享同一个泛化 `textarea:nth-of-type(1)` 路径。
- 因为缺少 `id/name/requestFieldName/requestPatch` 级稳定绑定，`sharedSelectorConflict` 会把这些 DOM readback 降级，最终 `readbackVerified=false`。
- 额外发现：请求值匹配逻辑存在过宽风险，短值可能通过 `includes` 命中不相关字段路径，例如日期/电话字段出现了可疑的 request path；这不是本次 3 个字段失败的直接原因，但后续需要收紧，否则会造成假强证据。

## 2026-05-30 字段探针修复后的设计结论
- 初始化字段探针的确认标准已从“DOM 读回成功”收紧为“若存在终态提交请求，则字段值必须进入终态请求”。
- 这会防止把“页面显示填了，但业务请求没带值”的字段累计进最终链路。
- `elementRef` 透传后，后续探针对同类 input/textarea 不再只能依赖泛化 selector，可优先尝试上一次真实页面识别到的具体元素引用。
- 请求值匹配改为非对称严格包含：只允许“较长实际业务响应/请求文本包含完整期望值”，不再允许“期望值包含很短实际值”。这能避免 `1`、`20` 这种短值误判。

## 2026-05-30 本轮新增根因：字段复探结果被最后一次失败覆盖
- 针对真实任务 `d0404746-57a6-46bd-871c-3647f6f4aeeb` 的深入排查，已确认当前又存在一条与字段定位无关的“结果收敛断链”：
  - `flow_e7744a57 / 信访登记` 首轮整单 `submit` 是成功的，且 probeAttempts 中保留了 `delivery_submit confirmed=true` 的记录。
  - 之后字段复探队列又触发了多次单字段 probe 和新的 submit。
  - 最后一轮 refined submit 失败于 `Browser step timed out after 2007ms: index=-1, type=submit:initialize`。
  - 旧逻辑直接用这次 refined execution 重建最终 `BootstrapRuntimeProbeResult`，导致首轮整单真实成功、query/readback 以及中间字段复探拿到的证据全部被冲掉。
- 这解释了为什么同一任务中会同时出现两种互相矛盾的真值：
  - `field_probe:*:runtime_result` artifact 之前出现过多轮字段 runtime result；
  - 但最终 `runtime_evidence:runtime_validation` 仍然显示 `flow_e7744a57` 为 `probe_timeout`，且 `fieldProbeSummary = 0 verified / 14 needs_probe`。
- 结论：
  - 这不是“探针完全没跑”。
  - 也不是“主任务没结束”。
  - 真正问题是“字段复探是单字段证据补充链，但结果汇总却把它当成了新的整单主真值来源”。
- 对应通用修复方向已经落地：
  - 当满足“初始整单 submit 成功 + 字段复探确有 confirmed 字段 + refined submit 最后失败”时，保留初始整单主真值。
  - 同时把字段复探阶段的 `fieldOutcomes / filledFields / fieldProbeAttempts / captureEvents / definition` 合并回初始 execution metadata，供后续 field contract / flow blueprint / runtime gate 统一消费。

## 2026-05-30 worker 透传断链补充
- API probe result 里虽然已经生成 `fieldContracts / flowBlueprint`，但 worker 的 `ProcessValidationResult` 原先没有这两个字段，导致：
  - `runtime_contract:pre_publish` 顶层 `fieldContracts` 聚合为空。
  - 字段级 `field_probe:*:runtime_result` artifact 里也拿不到整轮字段合同和 flow blueprint 上下文。
- 该断链已在 `bootstrap.processor.ts` 修复，并已由本地回归测试验证。

## 2026-05-31 初始化 runtime 架构重审与反证结论
- 本轮不再围绕单个流程修补，而是验证“当前初始化 runtime 结构是否会反复制造同类失败”。
- 已确认当前失败不是“流程整体不可达”，而是四条链混写：
  - 执行链：首轮整单真实提交成功后，字段复探仍重复触发完整 `capture_form_submit`，最终超时把首轮成功结果拖坏。
  - 字段真值链：`UI 读回`、`request_verified`、`readback_verified`、`business_verified`、`system_resolved`、`readonly_resolved` 没有统一到单一字段状态机。
  - 聚合链：`coverage / fieldProbe / fieldContracts / runtimeFieldContracts` 分头判断，局部强证据不能稳定收敛到 flow 级通过。
  - 批次决策链：`runtime_reachable` 与 `contract_complete` 没拆开，导致“整单真实可达但字段契约未完全收敛”的流程被整体看成失败。
- 已明确当前最该重构的不是页面动作工具，而是“字段复探默认再走一次完整终态提交”这条设计：
  - `信访登记` 首轮整单与状态查询均真实成功，说明主链路可达。
  - 后续失败集中发生在字段复探再次执行 `capture_form_submit` 时。
  - 这说明反复失败的核心不是“不会走流程”，而是“字段验证方式设计过重、职责错位”。
- 已验证可行的新边界：
  - 整单层只负责验证流程真实可达、终态请求成立、业务语义证据成立。
  - 字段层默认只做“局部交互 + 中间业务请求 + 结构化读回”验证，不再默认依赖完整终态提交。
  - 只有当某流程历史上完全没有可用的中间字段请求证据时，才允许最后执行一次整单补验，而不是每个字段都补验。
- 已确认该方向具备现有代码支点，不是空方案：
  - 已有 `submitCaptureEvents / submitCaptureCandidates / saveOrUpdate` 等中间请求观测能力。
  - 已有差分探针、结构化读回、OCR 兜底、控件族协议矩阵、字段探针尝试账本。
  - 因而当前缺的不是工具能力，而是初始化 runtime 的职责边界和真值收敛模型。
- 经反证后，仍必须写死的三条设计约束：
  - 首轮整单成功证据必须冻结，后续字段复探只能补充字段契约，不能反向覆盖整单成功真值。
  - 字段复探默认不能再执行完整 `capture_form_submit`，需要独立的“轻量字段交互请求捕获”机制。
  - 发布与批次门禁必须同时表达两种状态：`runtime_reachable` 与 `contract_complete`。
- 对反例的验证结论：
  - 若字段值只出现在最终提交、不出现在中间请求，则允许“所有未收敛字段准备完后执行一次整单补验”，但不能恢复成“每个字段一次终态提交”。
  - 若字段存在默认值且允许修改，则必须引入“基线值 -> 探针值”的差分验证，不能把默认值误当字段已验证。
  - 上传、日期、多选等复杂字段必须拆成“写入契约”和“读回契约”两个 target，不能再假设单一 selector 同时承担写和读。
  - 共享 selector 场景下，字段身份必须升级为组合身份：`fieldKey + label adjacency + elementRef + request token + baseline value + readback target + 控件族`，否则仍会反复命中标签节点或镜像节点。

## 2026-06-01 最新真实初始化失败原因复核
- 最新任务 `cd090fe3-792d-41d7-9f32-7255c02bafc3` 最终为 `VALIDATION_FAILED`，阶段流转为 `DISCOVERING -> PARSING -> VALIDATING -> NORMALIZING -> VALIDATION_FAILED`。
- 本次不是全量失败：`科员请假申请` 和 `信访登记` 通过；`西安工程大学用印申请单` 为 `partial`，失败类型是 `field_verification_incomplete`。
- 阻断字段是 `field_3 / 用印类型`：
  - `probeStatus=needs_probe`
  - `blockingReason=runtime_field_lacks_strong_verification`
  - `outcomeState=choice_selected`
  - `requestedValue=党委公章, 学校公章`
  - `readbackValue=党委公章`
  - `readbackVerified=false`
  - `requestVerified=false`
  - `businessVerified=false`
- 网络请求证据显示 `saveOrUpdate` 请求确实带了字段值：
  - `field0050=劳务合同 2份`
  - `field0052=附件 subReference`
  - `field0053=1`
  - `field0054=1`
  - `field0055..field0060=0`
  - 附件列表包含 `劳务合同.pdf`
- 当前强校验没有通过的直接原因是：系统还没有证明 `field0053=1` 与 `field0054=1` 分别对应用户请求的 `党委公章`、`学校公章`。也就是说，网络层看到了两个 checkbox 位被置 1，但缺少“选项标签 -> DOM 控件 -> 请求字段路径 -> 选中值”的稳定映射。
- 诊断日志显示本轮初始化的 LLM 主导环节失败：
  - `worker.bootstrap.plan` 返回 402
  - `worker.bootstrap.modeling` 返回 402
  - 多个 `worker.bootstrap.modeling.flow_batch` 返回 402
  - 结果是计划/建模智能体未能补充推理，只能走确定性 fallback。
- 运行环境还存在构建产物不一致：
  - `apps/api/src/modules/browser-runtime/browser-action-executor.ts` 修改时间晚于 `apps/api/dist/main.js`。
  - 正在运行的是 `node dist/main` 和 `node dist/main.js`。
  - 当前报告中仍出现 `readbackOcrText`、`OCR visual readback`、`field-readback-ocr`，这些来自旧 `dist` 运行结果，不能代表最新源码的 OCR 移除状态。
- 结论：本次失败有两个层面。业务层阻断是多选字段缺少强映射证明；环境层问题是实际运行服务没有加载最新源码，同时 LLM 402 导致智能体规划/建模退化。

## 2026-06-01 选项级绑定修复结论
- 核心缺口已从“能否点击/勾选”收敛为“能否证明每个选项对应哪个真实请求字段”。本轮补的是后者。
- 新通用真值链为：
  - 字段探针按选项拆分执行。
  - 捕获终态业务请求里的字段差异。
  - 记录 `label/value/requestScope/requestPath/selectedValue/unselectedValue`。
  - validation 层要求用户请求的每个选项都能命中一个已验证 request binding。
  - runtime contract 发布后，正式使用时按 optionBindings 直接写入网络 payload。
- 该设计不依赖具体流程名、字段名、学校系统、选项文本或固定请求编号；测试中的具体名称只用于回归样例。
- 仍需真实复测验证外部效果，因为上次真实任务同时存在旧 dist 和 LLM 402 两个环境因素；本轮只完成源码层修复和本地回归。

## 2026-06-03 提交执行慢/失败启动点复测
- 失败提交 `1dd9b5df-fcfc-43b5-8de5-049b51d77031` 只产生 `created -> submit_failed`，`oaSubmissionId` 为空，说明没有进入真实业务提交成功链路。
- 失败错误为 `browserType.launch: Timeout 180000ms exceeded`，Chrome 曾启动出 pid `240930`，但 Playwright 没完成 `remote-debugging-pipe` 握手。
- 已用临时脚本 `.tmp/trace-submit-launch-points.ts` 只复测启动和安全 `goto`，不执行上传、填写、保存待发。
- 复测结果：
  - `UrlPortalSsoBridgeService.resolveViaOaInfo` 的 `chromium.launch` 成功，耗时约 1.6 秒。
  - `PlaywrightBrowserEngineAdapter.ensureSession` 的 `chromium.launch` 成功，耗时约 0.2 秒。
  - 截断 preflight 的 3 个 `goto` 均成功，最终到达 OA 新建页，标题为“新建页面”。
- 当前未发现残留 Chrome/Chromium 进程；旧超时 pid `240930` 已不存在。
- 结论：本次慢和失败的直接原因是实际提交时浏览器启动握手 180 秒超时，不是业务系统返回失败，也不是字段填写阶段失败；该超时在隔离复测中不可复现，更像运行服务当时的浏览器进程/资源/会话状态瞬时异常。

## 2026-06-03 启动卡死修复落地
- 用户已明确目标不是“把 3 分钟改短”，而是“浏览器启动卡死时系统能自动脱困并继续”，因此本轮只改 Playwright 启动基础层，不改字段填写、业务提交、成功判定。
- 已新增通用 `PlaywrightLaunchManager`，能力为：
  - 每次 `chromium.launch` 注入唯一 launch marker。
  - watchdog 监控启动握手。
  - 启动超时/浏览器异常关闭时，扫描并清理本次 launch marker 对应的 Chromium 根进程及其子进程。
  - 清理后自动重试，避免一次卡死拖满整条提交链。
- 已把两个真实生产启动点统一接入该 manager：
  - `PlaywrightBrowserEngineAdapter.ensureSession`
  - `UrlPortalSsoBridgeService.resolveViaOaInfo`
- `UrlDeliveryBootstrapService` / `UrlDeliveryAgent` 已补传 `runtimeObserver` 到 portal bridge，因此后续日志可以精确区分：
  - `portal_sso_bridge` 启动卡死
  - `browser_runtime` 启动卡死
- 已确认生产代码里不再存在未接管的 `chromium.launch` 业务启动点；剩余 `require('playwright')` 仅用于：
  - launch manager 自身
  - provider 可用性检查
  - integration/unit test
- 已完成验证：
  - `corepack pnpm --dir apps/api exec tsc -p tsconfig.json --noEmit`
  - `corepack pnpm --dir apps/api exec jest src/modules/browser-runtime/playwright-launch-manager.spec.ts src/modules/browser-runtime/playwright-browser-engine.spec.ts src/modules/delivery-runtime/url-portal-sso-bridge.service.spec.ts --runInBand`
- 新增单测覆盖：
  - 第一次 Chromium 启动 promise 卡住不返回。
  - watchdog 触发后能清理带 marker 的进程树。
  - 第二次启动可继续成功。
- 结论：
  - 这次修复解决的是“启动层卡住无法自愈”的结构问题。
  - 它不会把真实业务失败伪装成成功，也不会替代后续对真实提交链的验证。

## 2026-06-03 最新提交 `97d3058b-1567-40a3-b2f6-217c63f23463` 慢和失败原因
- 用户反馈“提交执行慢，最后失败”后，查询最新提交记录：
  - submissionId: `97d3058b-1567-40a3-b2f6-217c63f23463`
  - process: `flow_e7744a57 / 信访登记`
  - createdAt: `2026-06-03 05:14:53.464 UTC`
  - updatedAt: `2026-06-03 05:16:06.576 UTC`
  - elapsed: 约 73 秒
  - status: `failed`
  - `oaSubmissionId` 为空
  - `submitResult` 为空
- submission_events 只有两条：
  - `created / pending`
  - `submit_failed / failed`
- submission_statuses 为空，说明没有进入业务系统状态查询或真实提交成功后的回查阶段。
- 失败错误：
  - `Playwright chromium launch failed after 2 attempt(s) for portal_sso_bridge: playwright_launch_watchdog_timeout:portal_sso_bridge:35000ms`
- 结论：
  - 这次慢不是字段填写慢，也不是业务系统保存待发慢。
  - 失败发生在 `portal_sso_bridge` 阶段，也就是提交前为了拿 OA SSO 会话而启动浏览器时。
  - 新的 launch watchdog 已生效：不再等旧的 180 秒，而是每次 35 秒，两次失败后终止，总耗时约 73 秒。
- 进一步核对模板 runtime：
  - `process_templates.uiHints.runtimeManifest.definition.runtime.headless = false`
  - API 进程环境存在 `DISPLAY=localhost:11.0`
  - `UrlPortalSsoBridgeService.resolveHeadlessMode(...)` 当前逻辑：当流程 runtime 明确 `headless:false` 且进程存在 DISPLAY 时，会启动有头 Chromium。
- 最小探测结果：
  - `headless:true` 启动成功，耗时约 1.986 秒。
  - `headless:false` 启动失败，Playwright 明确提示没有可用 XServer，应使用 `headless:true` 或 `xvfb-run`。
- 根因判断：
  - 本次正式提交走了有头浏览器启动路径。
  - 服务器环境没有稳定可用的 XServer。
  - 因此 portal SSO bridge 阶段浏览器启动卡住/失败，导致没有进入真实业务系统，自然也没有业务记录。
- 直接修复方向：
  - 服务端正式运行应强制 portal SSO bridge 使用 headless。
  - `UrlPortalSsoBridgeService.resolveHeadlessMode(...)` 应与 `BrowserSessionManager.resolveHeadlessMode(...)` 对齐，尊重 `BROWSER_RUNTIME_FORCE_HEADLESS=true` 或在无可靠图形环境时强制 headless。
  - 初始化产物中的 `runtime.headless:false` 不能直接污染服务端正式执行，除非明确配置了 `xvfb-run` 或稳定图形环境。

## 2026-06-03 最新提交 `9947cf7f-a59e-4cbe-a04d-25a2716a8b1e` 失败复验
- 最新失败 submission：
  - `9947cf7f-a59e-4cbe-a04d-25a2716a8b1e`
  - 流程：`flow_e7744a57 / 信访登记`
  - 状态：`failed`
  - `oaSubmissionId` 为空
  - 耗时：约 73 秒
  - 错误：`Playwright chromium launch failed after 2 attempt(s) for portal_sso_bridge: playwright_launch_watchdog_timeout:portal_sso_bridge:35000ms`
- 事件表只有：
  - `created / pending`
  - `submit_failed / failed`
- `submission_statuses` 为空，说明没有进入真实业务系统状态回查，也没有到达保存待发后的业务结果阶段。
- 同类失败已连续复现：
  - `97d3058b-1567-40a3-b2f6-217c63f23463` 同样为 `portal_sso_bridge` 两次 35 秒 watchdog 超时。
  - `1dd9b5df-fcfc-43b5-8de5-049b51d77031` 是旧启动路径的原始 `browserType.launch: Timeout 180000ms exceeded`。
- 当前运行的是新构建：
  - `node scripts/assert-dist-fresh.js apps/api` 通过。
  - 运行进程为 `node dist/main` 和 `node dist/main.js`。
- 发布 runtime：
  - `process_templates.id = 28e70ecf-8282-4050-a679-92c6caf8a813`
  - `runtime.headless = false`
  - `browserProvider = playwright`
- 运行环境：
  - API/worker 进程都有 `DISPLAY=localhost:11.0`
  - 未看到 `BROWSER_RUNTIME_FORCE_HEADLESS=true`
- 源码和 dist 均确认差异：
  - `BrowserSessionManager.resolveHeadlessMode(...)` 会尊重 `BROWSER_RUNTIME_FORCE_HEADLESS=true`，并在无显示服务时回退 headless。
  - `UrlPortalSsoBridgeService.resolveHeadlessMode(...)` 只要 runtime 为 `headless:false` 且检测到 `DISPLAY/WAYLAND_DISPLAY/MIR_SOCKET` 就返回 headed，没有尊重强制 headless。
- 最小 Playwright 启动复验：
  - `headless:true` 成功，耗时约 1.7 秒。
  - `headless:false` 失败，Playwright 明确提示缺少 XServer，应设置 `headless:true` 或使用 `xvfb-run`。
- 结论：
  - 当前失败不是字段填写失败、附件失败、网络提交失败或业务系统保存失败。
  - 失败发生在正式提交前的 `portal_sso_bridge` 获取 OA SSO 会话阶段。
  - 直接原因是初始化发布的 runtime 带出 `headless:false`，正式服务端又存在一个不可用的 `DISPLAY`，导致 portal bridge 选择 headed Chromium。
  - 深层设计问题是 portal bridge 与 browser runtime 的 headless 决策不一致，导致同一套服务端环境中一个路径能防御，另一个路径仍使用不可靠的 headed 模式。

## 2026-06-03 浏览器启动失败真实修复
- 修复目标不是缩短超时，而是让服务端在启动前避免选择不可用的 headed Chromium。
- 通用设计：
  - `runtime.headless:false` 只表示流程希望 headed，不再直接强制服务端 headed。
  - 正式服务端只有在 `BROWSER_RUNTIME_ALLOW_HEADED=true` 且存在显示环境提示时才允许 headed。
  - `BROWSER_RUNTIME_FORCE_HEADLESS=true` 仍最高优先生效。
  - 未显式允许 headed 或无显示环境时统一回退 headless，并产出结构化 warning。
- 已落地点：
  - 新增 `browser-headless-mode.ts` 统一 headless 决策。
  - `BrowserSessionManager` 改为使用统一 resolver。
  - `UrlPortalSsoBridgeService` 改为使用统一 resolver，并在自动切 headless 时记录 `portal_sso_bridge_headless_mode_resolved`。
  - Browser/vision 结果 metadata 中的 `headless` 改为实际 session 运行值，避免继续展示原始 runtime 配置造成误导。
- 验证结果：
  - 聚焦 Jest：`browser-session-manager.spec.ts`、`url-portal-sso-bridge.service.spec.ts`、`playwright-launch-manager.spec.ts` 全部通过，13 个测试通过。
  - API TypeScript：通过。
  - Worker TypeScript：通过。
  - API/Web/Worker 正式 build/start 成功，新日志目录 `.logs/runs/2026-06-03-064949_start_api-web-worker`。
  - 健康检查 `/api/v1/health/ready` 通过，database/redis/worker 均 ok。
  - 最小复验模拟旧问题环境 `DISPLAY=localhost:11.0 + requestedHeadless=false + 未配置 BROWSER_RUNTIME_ALLOW_HEADED`：新 resolver 返回 `headless=true`，Chromium 约 1.678 秒启动成功。
- 当前边界：
  - 本轮修复解决的是浏览器启动模式错误导致的 `portal_sso_bridge` 启动失败。
  - 没有降低真实业务提交标准，也没有改字段填写、附件上传或 URL/API/RPA 边界。
  - 后续如果真实提交仍失败，应继续按新的失败点排查，但不应再出现本轮这个 `portal_sso_bridge headed Chromium/XServer` 根因。

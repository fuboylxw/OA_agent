# Task Plan: 真实业务提交失败修复

## Goal
修复 `url_example.txt` 初始化和运行时真实业务提交失败问题。当前成功标准已调整为：不能只凭本系统 job 成功、内部 ID、页面提示或 HTTP 200 判成功；必须捕获到真实终态业务请求，并从该请求的业务响应中拿到正向业务语义证据和业务记录标识。业务系统查询/回读仍是强增强证据，但不再作为所有系统的硬门禁。

## Current Phase
Phase 5 in progress: 初始化阶段已能学习并发布真实 `queryStatus` 运行时链路；字段写入已收紧为必须具备真实回读/系统派生/只读等强证据，单独 `request_binding` 不再能升级可编辑字段。成功真值已从“必须业务查询回读”调整为“查询回读或网络层业务语义确认均可”，但 HTTP 200 和内部 ID 仍不能单独判成功。最近的检修已确认 `fieldContracts / flowBlueprint` 已生成但原先只停在 API probe result，现已补入 worker 的 `runtime_contract` 与 process-library 的 runtimeValidation 读取链。2026-06-03 另已补齐 Playwright 启动层 watchdog/cleanup/retry，避免浏览器启动握手卡死拖满整条提交链。下一步是重启最新构建后做真实运行复测，区分“启动层已恢复”与“真实业务提交链仍失败”的边界。
Phase 5.11 in progress: 正在把字段层从粗粒度 `controlFamily` 升级为显式 `interactionProtocol` / `readbackProtocol`，目标是让 date / picker / choice / table / file 这类复杂字段在初始化阶段能被稳定学习、在发布阶段能把协议写回运行时契约、在正式使用时直接复用已验证协议，而不是再次靠弱匹配猜测。当前协议已贯通到字段验证合同、字段探针 step 以及 browser field outcome，下一步是用真实初始化复测确认它确实改善了复杂字段写入和回读。
Phase 5.12 in progress: 字段探针尝试账本已从浏览器 runtime 贯通到页面执行结果与初始化字段诊断；初始化层现在能区分定位失败、协议失败、回读失败、超时，并把已耗尽协议/目标下沉给字段队列，避免同一字段同一协议同一控件反复打转。控件族协议矩阵和受限 ReAct 兜底入口已落地。2026-05-29 真实复测任务 `b4c4900a-bcac-4546-a546-180b17d7a3d8` 显示 `用印类型` 已不再阻断，剩余阻断收敛到 `信访登记` 的 3 个字段：`登记人`、`材料附件`、`信访日期`。下一步需要修正通用字段定位/读回协议，避免格式化标签节点被当成真实输入值节点，并补强附件上传后列表读回定位。
Phase 5.13 in progress: 最新真实任务 `cd090fe3-792d-41d7-9f32-7255c02bafc3` 暴露出多选字段的选项级网络绑定缺口：系统能看到多个 checkbox 位被置 1，但不能证明每个位对应哪个用户请求选项。本轮已实现通用 optionBindings 链路，并通过本地聚焦测试；下一步是重启最新构建并执行真实初始化复测，确认外部业务系统侧不再因多选字段强证据缺失而阻断。
Phase 5.14 in progress: 2026-06-03 正式使用失败已定位并修复为浏览器启动模式问题。`portal_sso_bridge` 现在不再仅凭 `DISPLAY` 和 runtime `headless:false` 选择 headed Chromium，而是与 browser runtime 共用通用 headless resolver；默认服务端未显式 `BROWSER_RUNTIME_ALLOW_HEADED=true` 时统一回退 headless。新构建已启动，健康检查通过，最小启动复验通过；下一步如继续，需要执行一次真实提交，确认运行链路是否已越过 SSO bridge 并进入业务提交阶段。
Phase 5.5 complete: 运行时提交状态已按“排队 / 回查中 / 未确认 / 已确认”重新对齐，对话、工作台、后台刷新和后台同步已统一到同一真值标准。
Phase 5.6 complete: 初始化 runtime 结果新增字段级 Prober 诊断层，并已透传到 worker 的 validation result 与 `field_probe` artifact。Runtime agent 已能把 `needs_probe/blocked` 字段转换成 `field_probe_queue` runtime patch，并阻止这些字段升级为 `runtime_verified`。这仍是任务编排层，下一步才是执行型逐字段浏览器探测。
Phase 5.7 complete: 初始化字段契约现在可从真实 submit 请求与真实 query/readback 中提炼字段级网络执行路径。`request_verified + business_verified` 可生成 publishable `requestPatches`，`verify_business_record_readback` 已支持字段值回读证据，JSON-string 请求体 patch 已打通。仍未完成的是独立 `field_probe_queue` 执行器与真实业务复测。
Phase 5.8 complete: API 侧独立 `field_probe_queue` 执行器已落地，现可按顺序注入通用字段探针步骤、逐字段重跑真实 submit/query、累积成功探针步骤，并在初始化校验中自动二次触发后回灌最终执行结果。
Phase 5.9 complete: 浏览器执行层已补上结构化字段回读观测；日期、选择、勾选类字段不再只依赖单个字符串 readback，后续真实初始化复测应优先观察这批字段的 `readbackVerified` 是否提升。
Phase 5.10 superseded: 截图/OCR 不再作为初始化字段成功依据。字段成功必须来自结构化 DOM 状态、表单序列化、网络请求差异或业务响应证据；截图/OCR 最多作为人工排查诊断，不参与 `readbackVerified` 或发布门禁。

## Current User-Facing Error Task
目标：初始化或单个添加流程失败时，如果失败来自用户传入的信息（例如模板格式、模式选择、必填材料、URL/API 文档不合法），接口和前端必须返回明确的问题说明，方便用户修改后重试。

### Error Task Phases
- [x] 定位初始化和单个添加流程入口。
- [x] 梳理现有错误传播，区分用户输入错误与系统/运行时错误。
- [x] 实现结构化用户输入错误透出，并让前端展示具体原因。
- [x] 补充/调整回归测试。
- [x] 运行相关测试或类型检查。

## Phases
### Phase 1: Root Cause Evidence
- [x] 查询最新失败 bootstrap job、runtime evidence、critic report、执行快照和日志。
- [x] 区分“业务提交动作未真正执行”、“业务提交执行但没有回查证明”、“字段/终态动作被页面校验拦截”、“执行器超时/卡死”。
- [x] 明确为什么之前版本看似通过而现在失败：是标准变严后暴露伪成功，还是代码回归导致真实执行失败。
- **Status:** complete

### Phase 2: Executable Fix Plan
- [x] 给出不硬编码、不针对示例流程的修复方案。
- [x] 明确每个改动点的目的、影响范围和风险。
- [x] 保证修复方向是通用 runtime/verification 能力，而不是为 3 个测试流程定制。
- **Status:** complete

### Phase 3: Implement
- [x] 修改 runtime 捕获/URL 网络提交中的真实缺陷：点击后不再回退合成候选，submit 不再接受明确非终态的捕获请求。
- [x] 删除或避免会导致伪成功的旧路径：`terminalLike:false` 的候选不能作为提交成功，submit 候选排序优先终态请求。
- [x] 补充能防止回退到伪成功的单元测试。
- **Status:** complete

### Phase 4: Verify
- [x] 运行相关单元测试和类型检查。
- [x] 使用 `url_example.txt` 发起真实 runtime 初始化，任务 `12a39143-01cd-4bc6-b6da-0e9ff4889e04` 已真实失败并产出证据。
- [x] 基于证据修复三处通用 runtime 缺陷：日期范围控件优先绑定、触发按钮意图进入捕获候选、capture 内部 timeout 保留外层余量。
- [x] 重建并重启 API/worker 后再次使用 `url_example.txt` 发起真实 runtime 初始化。
- [x] 将成功标准收紧为必须 `queryConfirmed=true`；`saveDraft` 响应 ID 不能再被当成业务记录存在证明。
- [x] 复测任务 `4aa821cc-4b79-4252-b756-025262777a31` 确认新门禁不会伪发布：当前为 `VALIDATION_FAILED`，0 个流程发布。
- **Status:** complete

### Phase 5: Query Status Learning
- [x] 梳理现有 `queryStatus` 生成、发布、执行链路，确认为什么 direct-link 初始化没有生成状态查询路径。
- [x] 设计并实现通用的业务记录回读学习机制：从真实 `queryStatus` 执行结果中提炼可复用的 URL 运行时定义，不写特定流程/系统适配。
- [x] 将学到的 `queryStatus` 链路注册进 `flow_model_ir`、runtime manifest 和发布后的流程模板。
- [x] 收紧字段 runtime contract 发布标准：普通可编辑字段必须有真实 readback/系统派生/只读等强证据，单独请求绑定不能升级为可发布字段契约。
- [x] 收紧批量发布门禁：同批次存在 blocked/failed 流程时不再部分发布为可用状态。
- [x] 增加字段级 Prober 诊断层：每个字段输出 `probeStatus`、强证据、阻断原因和下一步探测计划，后续逐字段真实探测执行器可直接消费。
- [x] 将字段级 Prober 结果透传到 worker validation result 和 `field_probe:*:runtime_result` artifact，artifact 状态优先使用 `fieldProbeResults`，不再用弱 contract 误判 verified。
- [x] Runtime agent 消费 `fieldProbeResults`：生成 `field_probe_queue` runtime patch，并让 `needs_probe/blocked` 字段不能被契约升级逻辑误升为 `runtime_verified`。
- [x] 实现 API 侧独立 `field_probe_queue` 执行器，并接入初始化校验链路，首轮 probe 后可自动执行顺序字段重探。
- [x] 将 `runtime_contract` 从摘要桥接升级为可执行运行时契约：包含字段契约、网络字段契约、learned query runtime 与证据账本。
- [x] 发布阶段开始优先消费本轮 `runtime_contract` override，而不是只依赖旧的 `flow_model_ir` / 旧 artifact 定义。
- [x] `bootstrap_artifacts` 同 `artifactKey` 写入改为旧 active 自动归档，避免同 key 多条 active 真值并存。
- [x] 浏览器执行层新增结构化字段回读观测，日期/选择/勾选字段现在可基于选中值、隐藏值、配对 `_format` 值而不是单一 `textContent` 验证。
- [x] 浏览器执行层新增元素级截图 OCR 读回兜底；仅在结构化读回不足时参与字段级 `readbackVerified` 判定。
- [x] 字段级探针尝试账本贯通到初始化诊断，并让字段队列跳过已耗尽的确定性协议。
- [x] 字段队列按控件族协议矩阵探测，并增加受限 ReAct 兜底候选入口；ReAct 只选择已有页面元素，不能直接判成功。
- [x] 字段探针队列保留最近一次真实探测执行结果，未发生 consolidation 时也能回流主验证层继续评估。
- [x] 复杂控件协议推断改为真实控件家族优先，避免被陈旧 `direct_input/structured_value` 显式协议锁死。
- [x] 默认 bootstrap runtime probe 超时提升到 240 秒，避免真实 SSO/跳转在字段探测开始前就触发统一超时。
- [x] 使用 `url_example.txt` 重新真实初始化，确认流程只有在查询回读或网络层业务语义证据成立后才发布：任务 `b4c4900a-bcac-4546-a546-180b17d7a3d8` 最终 `VALIDATION_FAILED`，0 个流程发布，未发生伪发布。
- [x] 修复多选/复选字段选项级网络绑定缺口：字段探针按选项生成 `optionBindings`，validation/publish/runtime 均可消费，正式使用时按选项写入真实 payload 字段。
- [ ] 执行真实初始化复测：重启最新构建后用 `url_example.txt` 验证本轮源码修复在真实业务系统中是否收敛。
- [ ] 修复 `信访登记` 剩余通用阻断：格式化标签节点误绑定、附件上传后列表读回定位、DOM 绑定不唯一。当前已新增“字段复探强证据回流主判定 + shared-selector 更强身份优先 + failedProcessCodes 仅取真实阻断流程 + 单字段差分探针 + 泛 selector UI-only 字段补入复探队列”五项通用修复，并已通过本地回归单测；下一步是重启服务并执行真实初始化复测，确认业务系统侧是否全量收敛。
- **Status:** in_progress

## Constraints
- 不写针对某个流程、字段、学校系统或测试样例的硬编码。
- 不把内部 `submissionId`、内部 `businessRecordIds`、页面瞬时提示、跳过校验当成功。
- 不降低校验标准；真实成功必须有终态业务请求、业务响应正向语义证据和业务记录标识，查询/回读作为强增强证据但不作为所有系统硬门禁。
- 修改代码前必须说明为什么改、怎么改、影响什么。

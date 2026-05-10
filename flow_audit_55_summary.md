# XPU 55 流程实测审计摘要（2026-04-25）

## 结果文件
- 全量 JSON：`.logs/flow-audit-55/flow-audit-55-1777110163423.json`
- 全量 Markdown：`.logs/flow-audit-55/flow-audit-55-1777110163423.md`
- 特殊流二次复测：`.logs/flow-audit-55/flow-audit-55-1777114129493.json`

## 全量结论
- 审计对象：系统内已发布的 55 个 URL/direct-link 流程
- 全量结果：
  - `pending_without_result`: 54
  - `collecting_failed`: 1
  - `success`: 0
- 代表性样本：
  - `网信处科员请假审批单 / flow_040ab819`
    - 现象：`submission.status = pending`，`submitResult = null`
    - 结论：确认后已创建 submission，但后端执行链没有拿到 OA 最终结果
  - `西安工程大学用印申请单 / flow_fe0e50d9`
    - 现象：补齐附件与字段后仍是 `submission.status = pending`，`submitResult = null`
    - 结论：不是“附件不会传”，而是 URL 提交执行链未收口
  - `任务催办-信息处 / flow_d6fb7fad`
    - 首轮现象：停在“请选择要催办的申请”
    - 二次复测：自动回复序号 `1` 后返回 `催办操作失败：Submission has not been delivered to OA yet`
    - 结论：它的真实阻塞不是“不会选”，而是候选申请本身没有真正送达 OA

## 核心判断
### 1. 问题不是“不会识别字段”
- API 日志显示 `FormAgent` 对初始“我要办理xxx”消息会正确判断为“未提供字段值”。
- 审计脚本对大部分流程都能推进到：
  - 创建会话
  - 进入确认态或回到修改态
  - 补文本字段
  - 上传附件
  - 发送确认提交
  - 创建 submission
- 因此主问题不在“字段识别失败”。

### 2. 问题集中在 URL 提交执行链
- 54 个流程都满足：
  - `submission` 已创建
  - `submission.status = pending`
  - `submitResult = null`
  - `requestUrl = null`
  - 无 OA `saveDraft` 返回证据
- 这说明：
  - 前端/assistant 已把流程推进到“执行中”
  - 但 worker / delivery-runtime / url-network-submit 没有把结果收口成真实 OA 响应

### 3. `任务催办-信息处` 证明了这是系统性问题
- 该流程依赖“已有申请”作为催办对象。
- 选择候选申请后，系统直接返回：`Submission has not been delivered to OA yet`。
- 这等于从侧面证明：前面那些流程的 submission 确实没有真正送达 OA，导致依赖它们的后续流程也无法继续。

## 原因归纳
### A. 主因（全局）
- URL/direct-link 流程的提交执行链没有收口到 OA 返回。
- 当前表现是：本系统内部显示进入执行，但提交结果缺失，无法证明真正访问并提交到 OA 业务接口。

### B. 次因（个别交互流）
- 少数流程不是静态表单，而是“先选对象再继续”。
- 这类流程即使处理了选择，也会因为上游 submission 没真正送达 OA 而失败。

## 建议处理顺序
1. 先不要继续扩字段识别/表单交互层。
2. 先查 URL 提交主链：
   - submit 队列是否真实执行
   - `preflight.capture_form_submit` 是否拿到提交请求
   - `networkSubmit` 是否真正发出请求
   - 为什么 `submitResult`、`requestUrl`、OA 返回都为空
3. 用 1 个无附件简单流 + 1 个附件/勾选流做链路级复盘：
   - `flow_040ab819`
   - `flow_fe0e50d9`
4. 待这两类流能稳定拿到 OA `saveDraft` 证据后，再回头处理像 `flow_d6fb7fad` 这类依赖前置申请对象的流程。

---

## 结论修正（2026-04-25 夜间继续排查）

继续排查 Redis/Bull 队列和数据库后，以上摘要需要修正：

- 不能把当时看到的 `54 pending` 直接等同于“54 条都没有真正提交到 OA”。
- 真实运行态显示：
  - `submit` 队列在 **API 进程内单并发串行消费**
  - Redis 实时观察到队列持续推进：`128 -> 129 -> 130 -> 131`
  - `130` 已在观察窗口内完成，且数据库中的 submission `994b0ea3-e377-4280-8ce7-7855c5e8da9a` 已更新为 `draft_saved`
- 对同一批连接器 submission 的数据库复核结果：
  - `draft_saved = 21`
  - `failed = 2`
  - `pending = 34`
- 按创建顺序看，前 23 条已成功，真正的 pending 分界点从第 24 条 `flow_8b438a21 / 工会活动申报` 才开始。
- 最近完成 job 的真实耗时约 `79s ~ 230s`，说明批量 55 条在当前单并发下需要很长串行处理时间；审计脚本之前的等待窗口不够，因此把很多“还在排队/处理中”的记录过早归类成了 `pending_without_result`。

### 修正后的判断
1. **URL 提交链不是统一失效。**
2. **本轮大部分 pending 的首要原因是 submit 队列串行慢处理，而不是统一没有送达 OA。**
3. 真正需要单独定位的是少量 failed 流程，例如：
   - `flow_fe0e50d9` 首次失败：`Unsupported upload payload for Playwright engine`
   - `flow_34610f19`：`page.evaluate: Execution context was destroyed, most likely because of a navigation.`

### 修正后的建议
1. 审计/前端展示要区分：
   - 已入队待执行
   - 正在执行
   - 真正执行失败
2. 若要支撑批量联调或高峰提交，需要提升 `submit` 队列并发或拆分执行通道。
3. 审计脚本和用户态轮询窗口需要按真实 job 耗时拉长，否则会系统性误判为 pending failure。

# T3 Code（rhvian 自用版）

这是 `pingdotgg/t3code` 的个人自用 fork（`rhvian/t3code`）。上游产品说明以英文 [README.md](./README.md) 为准；本文件记录自用版的分支、改动和验证口径，防止后续更新时遗漏。

自用版范围刻意收窄：防隐私与 API KEY 泄露、去遥测与不必要的外连上报，并在本地增加 commander 总调度层。权限模式与沙盒保持上游行为，本 fork 不改。

## 分支

| 分支                   | 用途                                            | 当前状态                                                                                                            |
| ---------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `selfuse/commander`    | **最新修改版**：去遥测 + commander 总调度层     | 功能提交 `765d59dd3835fc06718001406a241b8637f1a218`（v0.1.23）；文档提交 `119b1ee2b1be6422945d771a35a6f7385dc113fd` |
| `selfuse/no-telemetry` | 稳定去遥测线：只有隐私/去遥测补丁，无 commander | 基线为上游 `v0.1.13`（`bc0f04da94f64b5e487c598761a43b4cf06b2ac9`）                                                  |
| `main`                 | 上游跟踪线，不做自用改造                        | 不要在 `main` 上做自用修改                                                                                          |

要最新版就用 `selfuse/commander`。要干净的去遥测版就用 `selfuse/no-telemetry`。

## 去遥测与防泄露改动

- 遥测默认关闭：内置 PostHog/ingest key 与 host 默认值清空；key 或 host 为空时遥测也关闭。
- Relay tracing 默认关闭；生产接线使用禁用版 relay 发布层。
- 桌面自动更新默认关闭（除非显式设置 `T3CODE_DISABLE_AUTO_UPDATE`）。
- npm 官方版本查询被移除，不再外连查新版。
- OpenCode、Grok、Cursor、Claude、Codex 的用量/账号探针不再读取凭据文件、不再拿 token 外连查额度；正常 provider 运行所需的登录与驱动凭据处理保持不变。
- 用户自配 OTLP 到自己接收端的导出保持不变。

逐文件清单见英文 README 的 “Privacy and no-telemetry changes” 表。

## Commander 总调度层

`commander_plan` 把本地编码目标拆成带依赖、验收标准、验证步骤和报告格式的任务图，并给出 agent 分数、波次和知识图谱。`commander_dispatch` 只派发就绪波次（`maxParallel` 钳制 1–8，默认 3），把 run 与 assignment 状态持久化到本地 SQLite，并返回 `runId`；复用同一 `runId` 可恢复已完成、失败、停滞和已派发的工作，不重复开工。

核心行为：

- **证据验收**：自报完成不算数。反馈须带 changed files、tests、failures 和 `evidence`；证据不足记为 `needs_evidence`，并只为未覆盖范围生成补证据任务。
- **重试**：失败或阻塞反馈生成 `attempt: 2` 的重试任务并 `supersedes` 旧任务；依赖方等重试完成。
- **预算与停滞**：重复相同错误达到 `maxSameError` 阈值即停滞；预算耗尽停止派发；等人工输入不算停滞。
- **对外动作防重复**：外部动作带幂等键和回执；已有回执的 assignment 重启或重规划后不重跑。
- **密钥脱敏**：密钥形态的值在返回或落库前脱敏，覆盖目标、上下文、反馈、证据、回执、图谱、名册、提示词和 playbook 预览。
- **决策路由**：确定性规则优先；`decisionRouting` 记录所选 agent、分数、边距、来源和上下文哈希，不记录完整任务文本。
- **Context pack**：按 repo 路径、分支/worktree、项目说明、允许范围、验证命令、默认 reviewer 和 agent 名册隔离不同项目的提示词。
- **有界 MCP**：`dryRun: true` 只预览不启动 agent。Commander 工具不能批准动作、不能删数据、不能改凭据或安全设置。
- **审批封顶**：记录请求级别、父级、引擎上限、有效级别和来源；子任务不能超过父级或引擎上限。
- **Playbook 安全**：导入先预览校验；含密钥形态内容拒绝；例程默认暂停，脚本默认禁用。
- **Dispatch 运行时**：每个 assignment 有 dispatch id 和 worker contract；只接受当前 dispatch 的完成与心跳报告，旧 attempt 报告被拒绝，心跳过期则停滞；完成释放、失败/阻塞保留便于调试。
- **Effort 派活**：按任务类型与风险选 effort，校验 profile 或模型选项支持情况，不支持时记录降级；评分综合能力标签、范围匹配、负载、队列、额度、成本、延迟和历史表现。
- **决策门与收件箱**：阻塞变成 decision gate 与 inbox 项；`decisionResolutions` 可解门。带文件与行号的 diff 反馈生成范围明确的后续任务。收件箱区分 `needs_decision`、`needs_evidence`、`stalled`、`ready_for_review`、`permission_waiting`。
- **Profile 启动包**：agent profile 可带“何时使用”说明、system prompt、mode/thinking 设置、feature 值、usage report id、可见性和工具目录整形。说明参与评分；不支持的 mode/feature 记录降级或丢弃。
- **Discovery 回执**：每个 plan 返回 provider/model 发现回执（可用性、约束、runtime modes、模型选项、支持的 effort、usage report id）。`credentialProbe` 恒为 `false`，不读凭据文件。
- **Workspace 元数据**：run 可带 `issues`、`summary`、`notes` 和自定义键值；元数据脱敏后持久化并进入提示词。策略为 `archive_on_completion` 时完成即归档 workspace 状态；禁用归档、停滞或有未决决策门时保留。
- **Follow-up 语义**：`queue`/`steer` 保留当前 dispatch；`interrupt`/`restart` 用后续任务取代旧 dispatch；旧 dispatch 的 follow-up 被拒绝。Pending permission 进入收件箱、阻塞派发、不计停滞，超上限时标 `above_cap`；commander 仍不能批准。
- **Schedules 与 heartbeats 分离**：schedule 每次生成新 run id，默认完成归档；heartbeat 只唤醒同一 assignment 与 dispatch，带过期、最大唤醒次数和旧 dispatch 拒绝。
- **后台可见性与工具目录整形**：assignment 可设 `background`，后台工作仍通过收件箱浮现。工具目录整形记录隐藏工具且 `securityBoundary: false`；当 commander 创建的 worker 被隐藏 `commander_dispatch` 时，其递归调用会被拒绝，但目录整形不冒充沙盒。

## 版本迭代

- v0.1.14：Dispatch 运行时与 worker contract
- v0.1.15：Effort 感知派活
- v0.1.16：Decision gate 与 diff 反馈收件箱
- v0.1.17：Unused-export 清理
- v0.1.18：Agent profile notes 与启动设置包
- v0.1.19：Provider/model discovery 回执
- v0.1.20：Workspace/run metadata 与 archive/retain
- v0.1.21：Follow-up delivery 回执与 pending permission 聚合
- v0.1.22：Schedules/heartbeats 分离
- v0.1.23：Background visibility 与 tool catalog shaping

## 验证口径

- v0.1.13 隐私补丁：13 个测试文件、186 个测试通过；类型检查 43/43；grep 无 `ingest.t3.codes`、内置 PostHog key 等命中。
- Commander 各阶段使用定向测试（Commander planner/store 与 orchestrator tools）、contracts/server 类型检查和 touched-file lint/format 作为记录口径；最终 v0.1.23 定向测试 27 个通过。
- 全量 `vp run check:changed` 的 207 文件 test 阶段曾超时并被 OOM 杀掉，不记为全量通过。
- v0.1.23 免安装包：`T3-Code-0.1.23-commander-765d59d-x64.zip`，286,360,191 字节，sha256 `8ea3c477ea7d62ab68e6617dcdb9bda04fe960520cf0a4bcc2412893413927bc`；构建日志记录 version `0.1.23` 并验证 Windows payload。解压到新文件夹后运行 `T3 Code (Beta).exe`。

## 上游更新流程

只跟上游正式版，不跟 nightly。每次上游正式版更新都要：重新叠加去遥测补丁、复查新增代码的遥测/外连/凭据读取面、跑原测试集、grep 无 ingest 与内置 key、重新打包并把免安装 zip 留到本 fork 的 releases。

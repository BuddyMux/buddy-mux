# BuddyMux V3 — Architecture & Product Blueprint

本目录是一套**独立的全新目标设计基线**。当前版本：**Frozen Blueprint Baseline 1.2.2（2026-12-24 正式冻结）**。该基线以 Review Revision 1.2.1 的产品与架构决定为主体，并包含 PR #2 对路线图和资产审计入口的一致性修订。它描述 BuddyMux V3 要成为怎样的产品、系统和工程项目，不以任何现有代码、旧数据库、旧模块划分或旧文档作为设计依据。

## 设计原则

- 先定义目标系统，再评估旧代码资产。
- 技术栈作为实现载体，不代表继承旧业务架构。
- 采用本地优先的模块化单体，逻辑分离 Control Plane 与 Data Plane。
- 领域核心为 Source、Credential、Provider Model、Unified Model、Credential Access、Route Policy、Client Adapter、Config Target、Sync Receipt。
- 所有客户端配置写入都必须可预览、可备份、可恢复。
- 发现模型不等于验证模型可调用；写入配置不等于客户端运行验证。

## 文档目录

| 编号 | 文件 | 负责回答的问题 |
|---|---|---|
| 01 | `01-product-vision-prd.md` | 为什么做、给谁用、先做什么、成功标准是什么？ |
| 02 | `02-information-architecture-ux.md` | 用户如何理解系统、页面如何组织、如何交互？ |
| 03 | `03-system-architecture.md` | 系统由什么组成、模块职责是什么、依赖如何流动？ |
| 04 | `04-domain-data-model.md` | 核心实体是什么、如何关联、有哪些不变量？ |
| 05 | `05-api-ipc-contracts.md` | 前后端通过什么契约协作？ |
| 06 | `06-sequences-state-machines.md` | 关键操作按什么顺序执行、状态如何变化？ |
| 07 | `07-security-reliability.md` | Secret、Gateway、配置写入和故障如何保护？ |
| 08 | `08-implementation-roadmap.md` | 如何分阶段实现、测试和验收？ |


## 架构决策记录（ADR）

`ADR-INDEX.md` 是 V3 架构决策总表，`ADR-DECISION-LOG.md` 记录已确认产品决定、推荐取舍与非阻塞实现默认值。具体 ADR 位于 `adr/`：

- 001 模块化单体与运行边界
- 002 模型身份、显式归一化与访问证据
- 003 未验证模型首次调用与明确授权
- 004 Gateway 运行版本与凭证撤销闸门
- 005 本机 SQLite 凭据存储与备份保护
- 006 首发 Chat Completions 协议与流式语义
- 007 客户端分配与配置归属
- 008 配置文件事务与恢复
- 009 IPC、长任务与事件一致性
- 010 活动诊断、隐私与保留策略
- 011 技术预览范围与正式替代门槛

ADR 先定义目标系统的约束，不引用旧代码作为设计依据。旧代码资产审计仍然是后续独立工作。

## 建议阅读顺序

1. 01 产品定义
2. 02 信息架构与 UX
3. 03 系统架构
4. 04 领域模型与数据库
5. 05 API / IPC 契约
6. 06 时序图与状态机
7. 07 安全与可靠性
8. 08 实施路线图

## 评审修订说明

`REVIEW-RESOLUTION.md` 记录外部评审建议的采纳、调整与保留意见；`CHANGELOG-REVIEW-1.2.1.md` 记录本次一致性修订。修订版已把 P0-01 至 P0-08 写入 01–08 对应文档，并补充 P1 接口、能力证据、异步事件和活动归因规则。

## 如何使用

本蓝图已正式冻结。后续实施必须遵守 Accepted 决策和跨文档不变量；Deferred 项不得提前进入首发范围。现有仓库资产通过独立只读审计，按 Adopt / Wrap / Rewrite / Drop 分类。

**资产评估报告可以说明现有实现与目标架构的差距，但不能自动修改本蓝图的目标领域模型。** 若评估发现必须调整目标设计，应提交 ADR 或设计变更提案，由产品/架构评审后更新文档。

## 技术栈假设

蓝图按用户认可的技术方向设计：Vue + TypeScript 桌面 UI、Tauri 桌面宿主、Rust 应用核心与 Gateway、SQLite 本地持久化（含个人本机凭据表）。具体 crate、框架版本、ORM、HTTP 库和前端状态库不在此处锁定，需在实施前通过 ADR 确认。

## 术语速查

- Source：一条上游接入配置。
- Credential：一份独立访问身份 / API Key。
- Provider Model：某个 Source 暴露的原始上游模型实例。
- Unified Model：BuddyMux 的逻辑模型目录项。
- Credential Access：某 Credential 对某 Provider Model 的发现/验证关系。
- Route Policy：下游模型 ID 到上游模型与凭证候选的决策规则。
- Client Adapter：客户端配置格式及字段行为适配器。
- Config Target：某个具体配置文件或配置位置。
- Sync Receipt：一次配置写入/恢复操作的结果凭证。



## 当前冻结状态

<escape>**状态：正式冻结。** 产品负责人于 2026-12-24 确认以 Frozen Blueprint Baseline 1.2.2 作为 V3 开发目标基线。</escape>

冻结范围包括产品定位、首发范围、领域模型、模块边界、API/IPC 契约、关键状态机、安全与恢复规则、ADR 决策及实施路线图。冻结不代表代码已实现、客户端兼容已验证或技术 Spike 已通过。

WorkBuddy 与 CodeBuddy 的具体 Edition / Build / Config Target 仍在各自真实客户端测试当天记录；只有实际通过的组合才能声明支持。技术库/crate 选型、平台扩展与 ADR 明确列出的 Deferred 能力继续按路线图处理。

资产审计不得自行改变本蓝图。需要调整目标设计时，必须提交独立 Design Change Proposal / ADR 修订，并经产品/架构负责人批准。

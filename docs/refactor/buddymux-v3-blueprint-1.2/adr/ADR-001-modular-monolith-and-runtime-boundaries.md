# ADR-001 — 模块化单体与运行边界

- 状态：**Accepted（V3 技术预览基线）**
- 决策日期：2026-12-23
- 影响文档：03、05、06、08

## 背景

BuddyMux 同时承担桌面管理、上游连接、模型路由、Gateway 请求处理和客户端配置投影。若把这些职责放入同一组互相调用的服务函数，领域边界会失控；若首期拆为多个微服务，又会引入部署、进程通信、升级和故障恢复成本。

## 决策

采用**单机模块化单体**。首个技术预览使用一个桌面应用与一个 Rust Host 进程；Gateway 在 Rust Host 内作为独立受管运行任务，不单独部署为远程服务或微服务。

逻辑上严格分为：

1. Presentation：Vue + TypeScript UI，只处理展示、用户输入和操作状态。
2. Application：用例编排、授权、输入校验、事务边界、Operation 生命周期。
3. Domain：Source、Credential、Model、Route、Client Assignment 等业务规则；不得依赖 Vue、Tauri、SQLite 或具体 HTTP 库。
4. Ports：Provider Driver、Credential Repository、Repository、Gateway Runtime、Client Adapter、Clock、ID Generator 等接口。
5. Adapters / Infrastructure：Rust 实现、SQLite（含受控凭据表）、HTTP 客户端、文件系统和客户端配置适配器。
6. Gateway Data Plane：独立模块和任务，消费不可变运行快照；通过 Credential Revocation Gate 检查实时撤销状态。

依赖方向由 UI 到 Application、Application 到 Domain / Ports、Infrastructure 实现 Ports。Domain 不反向依赖 Infrastructure。Gateway 不直接读取 Vue 状态或让每次请求依赖 UI IPC。

## 明确不做

- 首期不拆微服务、不部署远程 Control Plane。
- 不引入消息队列作为本地模块通信的前置条件。
- 不让 Gateway 每次请求重新查询整套 SQLite 业务关系；路由来自不可变快照，撤销状态由独立 Gate 校验。
- 不把 Control Plane / Data Plane 的逻辑分离误解为必须拆成两个操作系统进程。

## 后果与权衡

- 部署、升级、备份和诊断简单；跨模块事务可以在本地应用边界编排。
- 模块必须通过明确 Port 和 DTO 交互，不能用“同进程”作为互相穿透内部状态的理由。
- Gateway 请求路径和管理路径需要不同的性能、日志和错误处理策略。
- 若未来确有隔离或多实例需求，可以把 Gateway 进程化，但不得改变领域契约。

## 验收

- Domain 单元测试可在不启动 Tauri、不连接 SQLite 的情况下运行。
- Provider Driver 与 Client Adapter 可分别用契约测试。
- Gateway 可独立启动、停止和测试，不依赖 UI 页面存活。
- UI 不能直连数据库、Credential Repository 或配置文件。

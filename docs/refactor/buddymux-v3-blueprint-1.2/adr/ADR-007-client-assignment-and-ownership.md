# ADR-007 — 客户端分配、Adapter 托管边界与配置归属

- 状态：**Accepted**
- 决策日期：2026-12-23
- 影响文档：02、03、04、05、06、07、08

## 背景

客户端安装、配置目标和用户选择的模型分配是不同实体。临时同步计划不能代替持久化用户意图；配置文件可能同时包含 BuddyMux 管理内容和用户手动配置内容。

## 决策

### 持久化分配

新增 `ClientRouteAssignment`，至少关联：

- `config_target_id`
- `route_policy_id`
- `enabled / excluded` 状态
- 投影顺序、客户端特定模型 ID / 参数覆盖（仅适配器支持时）
- assignment revision、创建/修改时间

客户端分配绑定稳定 `route_policy_id`，不复制 Credential 或上游 Secret。停用/排除保留分配历史；删除 Route 或 Target 前必须预览影响。

### 三种状态分开

- Desired Assignment：用户当前希望客户端使用什么。
- Last Applied Projection：BuddyMux 上次成功写入的投影。
- Observed File State：最近一次从磁盘重新读取到的真实文件状态。

三者不一致时显示差异，不假定用户文件未被外部修改。

### Adapter 托管契约

每个 Client Adapter 必须声明：

1. 可读写的精确字段路径与格式版本。
2. 能否无损解析/序列化（包括注释、未知字段和排序要求）。
3. BuddyMux 可证明拥有的条目识别规则。
4. 与非托管条目的合并规则。
5. edition / version / path preset 的支持验证等级。

如果格式无法安全保留未知字段，或无法证明某条目归 BuddyMux 所有，则 Adapter 必须拒绝写入或报告冲突；不能为“看起来像 BuddyMux 的模型名”直接认领条目。

拥有权记录存放在 BuddyMux 自己的持久化 Manifest 中；除非客户端格式正式支持扩展元数据，否则不得向客户端 JSON 任意插入私有字段。

### 用户操作语义

- “停止管理”只停止后续投影，不自动删除客户端文件里的条目。
- “清理托管条目”是独立危险操作，必须单独预览、确认、备份。
- 同一个 public model ID 在用户已有条目中出现但无法证明归属时，标记 ownership conflict 并阻止覆盖。

## 后果与权衡

- 用户分配可以跨应用重启保存。
- Adapter 开发必须提供格式保真与归属测试；部分格式可能首期仅支持检测/预览，不支持写入。

## 验收

- WorkBuddy 与 CodeBuddy 不同 Config Target 可以分配不同 Route Policy。
- 重启后分配不丢失。
- 同 ID 手工配置与托管条目冲突时不覆盖。
- 未知字段和非托管条目保持不变；无法保证时阻止写入。
- Stop Managing 不会隐式删除任何文件条目。

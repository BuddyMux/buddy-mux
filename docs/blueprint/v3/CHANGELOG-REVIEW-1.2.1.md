# Changelog — Review Revision 1.2.1

日期：2026-12-24
基线：`e0995581bc7d07294c57e4d93c5e1c561dce7e3b`

## 一致性修订

- 统一首次调用策略标识为 `allow_unverified_once`。
- 首次调用授权契约显式要求 `feeConsent.confirmed` 与费用提示版本。
- 统一访问证据新鲜度语义：时间阈值仅产生 `revalidation_suggested`；依赖修订变化才产生 `invalidated_by_revision`。
- 补充 `last_access_tested_at`，与目录发现时间和真实运行调用时间区分。
- Preview 为 WorkBuddy 与 CodeBuddy 分别设置独立 Config Target，分别执行配置同步和真实客户端验收。
- 将 ADR-005 文件重命名为 `ADR-005-local-sqlite-credential-storage.md`，避免文件名继续表达已废弃的 OS Secret Storage 方案。
- 补充 SQLite WAL 一致性备份、恢复完整性验证，以及历史备份可能残留旧 Secret 的明确说明。

## 范围声明

本次只修改 V3 目标设计文档，不修改应用源码，不声称已完成 macOS 实机、客户端兼容或数据库恢复测试。SQLite 明文凭据存储是已确认产品决定，本修订不重新讨论或替换该决定。

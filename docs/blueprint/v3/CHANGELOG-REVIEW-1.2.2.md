# Changelog — Review Revision 1.2.2

日期：2026-12-24
基线：合并后的 Review Revision 1.2.1

## 一致性修订

- 修正旧代码资产审计提示词中的蓝图路径，统一指向 `docs/refactor/buddymux-v3-blueprint-1.2/`。
- 将审计基线更新为 Review Revision 1.2.1，并明确 ADR-DECISION-LOG 中已确认决定不可重新视为待确认。
- 将 Capability Matrix 的领域数量从 10 修正为实际列出的 11 项。
- 明确审计报告的唯一允许输出位置；源码、配置、数据库、锁文件和客户端配置仍保持只读。
- 调整 Roadmap 阶段 0 与阶段 5 的客户端验收责任：阶段 0 确定候选 Edition / Build / Target 和测试方案；WorkBuddy 与 CodeBuddy 的真实客户端端到端验证在阶段 5 完成。
- 澄清 M4 是一个客户端的 Sync 垂直切片里程碑；M5 Preview 发布门槛必须覆盖 WorkBuddy 与 CodeBuddy 两个独立 Config Target。

本次只修改文档，不启动资产审计，不修改源码，也不标记蓝图已正式冻结。

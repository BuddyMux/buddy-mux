# IPC 契约生成器

在仓库根目录运行。唯一参数为输出目录，生成器创建目录并写入 `contracts.ts` 和 `contracts.rs`。输入固定为仓库的 `contracts/v1/*.schema.json`。校验失败以非零状态退出。

```sh
npm --prefix contracts/toolchain ci --ignore-scripts --no-audit --no-fund
node scripts/check-ipc-dto-coverage.mjs --check-generation operations.get operations.cancel
node contracts/toolchain/generate.mjs contracts/toolchain/generated
node --test contracts/toolchain/test-generator.mjs
npm --prefix contracts/toolchain test
npm --prefix contracts/toolchain run test:generated
```

| 入口 | 线格式 |
| --- | --- |
| OperationGetRequest、OperationCancelRequest | `{operationId: Id}`，ID 为非空字符串 |
| OperationGetResponse | `{ok:true,data:OperationView\|null}` 或 `{ok:false,error:AppError}` |
| OperationCancelResponse | `{ok:true,data:CancelOperationResult}` 或 `{ok:false,error:AppError}` |
| DiffChange、DiffPreview | 保留为生成回归测试入口，包括字段缺失、显式 null 和具体值的往返 |

运行时边界先以对应文件和定义名验证原始 JSON，例如 `operations.schema.json#/definitions/OperationGetResponse`。验证成功后再转为 DTO。TypeScript 的 `number` 不表达整数下界，Rust 的 `u64` 有表示范围，Serde 的 untagged 枚举按顺序尝试分支。所有 Schema integer 必须同时声明 `maximum: 9007199254740991`；工具链拒绝无界或超出 JavaScript 安全整数范围的 integer。递归动态 JSON 的整数值在 Ajv 前也会执行安全整数检查，Rust 对应验证器执行相同检查。JSON Schema 验证器负责 oneOf 的唯一匹配、长度、范围和格式。

## 支持范围

- Schema 策略扫描目录内每个文档与定义。根元数据支持 Draft-07 的 `$schema`、与本地文件名对应的规范 `$id`、`title`、`description`、`definitions`。节点允许 `description`，引用节点只允许单独的 `$ref`。
- 引用限同文件 `#/definitions/Name` 或同目录 `name.schema.json#/definitions/Name`。引用目标必须存在。未知关键字、`default`、远程引用、路径跳转及未声明的 format 均拒绝。
- 运行时白名单支持空 schema、字符串、布尔、整数、数字、null、可空字符串、字符串 enum、布尔或字符串 const、oneOf；支持 minLength、整数 minimum（-9007199254740991、0 或 1）与 maximum（必须为 `9007199254740991`）、date-time 与 uri 格式、固定模式 `^https://`，以及数组 items/uniqueItems、对象 properties/required/additionalProperties。对象可以只声明类型，或以 schema 表示字典值；声明 properties 时必须关闭额外字段。
- 六个入口的生成支持本地引用、闭合结构、数组、字符串枚举、布尔和字符串常量、范围限制为 JavaScript 安全整数的整数、布尔、字符串、null、可空字符串、oneOf 以及形状固定的递归 SafeJsonValue。生成路径上的 format 只接受 date-time，pattern 与 uniqueItems 只供运行时。Rust 使用单值枚举表示字符串常量，用 ConstBool 表示布尔常量。两者序列化时固定输出对应字面量。

## 更新和审查

CI 固定 Node 22.19.0，Rust 版本由仓库根目录的 `rust-toolchain.toml` 指定。npm 使用本目录的 package-lock，独立 Rust crate 使用自己的 Cargo.lock。生成器使用固定入口顺序和源文件中的属性顺序，写入 UTF-8/LF；只在契约或生成器变更时更新快照。PR 应同时提交源定义、对应测试和重新生成的文件。增加关键字时先补充拒绝用例，再审查两端能否保持同一线格式。

覆盖检查逐项输出 Request、Response、Error、字段状态、原始 ledger 行号和阻断原因。部分完成的三个入口为首次使用授权、同步应用和恢复应用；其余 71 项的逐项阻断原因见 [DTO ledger](../../docs/engineering/IPC-DTO-CONTRACT-COMPLETENESS.md)。检入的两组预览类型仅作为缺省、显式 null 与具体值的回归样本。独立 Patch fixture 使用相同的输入、原值和期望值验证两端更新语义。

两端验证原始输入后再解码。结构验证之外，错误码与安全文案的对应关系继续由仓库的 Operation 错误映射检查负责。JSON Schema integer 在本工具链中被明确限制为 JavaScript 安全整数范围，计数与修订号保留各自的非负或正整数下界，确保整数值在 JavaScript number 与 Rust u64 间可精确往返。递归动态 JSON 中超过该范围的整数会在两端验证器中拒绝。非整数 number 按 IEEE-754 binary64 语义处理，不承诺任意精度十进制往返；需要精确十进制金额或大整数的业务字段必须使用字符串契约。该上限是工具链线格式决策，不替代产品 IPC 接入时的端到端序列化测试。

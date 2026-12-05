//! SQLite 仓储（单写者：内核持有 Connection，命令串行执行）。
//! 配置与明文凭据共库存储；恢复点只存引用，不存密钥。
use super::errors::{AppError, AppResult};
use super::models::{Definitions, Provider, Versions};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'chat',
  enabled INTEGER NOT NULL,
  credential_ref TEXT,
  header_names TEXT NOT NULL DEFAULT '[]',
  ua_allowlist TEXT,
  has_credentials INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id),
  alias TEXT NOT NULL UNIQUE,
  model_code TEXT NOT NULL,
  upstream_model_id TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  capabilities TEXT NOT NULL DEFAULT '{}',
  capability_sources TEXT,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  installation_id TEXT NOT NULL,
  saved INTEGER NOT NULL DEFAULT 0,
  applied INTEGER,
  synced INTEGER,
  gateway_desired TEXT
);
CREATE TABLE IF NOT EXISTS restore_point (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  definitions TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS client_targets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tool TEXT NOT NULL,
  path TEXT NOT NULL,
  owner TEXT NOT NULL,
  revision INTEGER NOT NULL,
  selection TEXT NOT NULL,
  receipt TEXT,
  legacy_synced_version INTEGER
);
CREATE TABLE IF NOT EXISTS client_target_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credentials (reference TEXT PRIMARY KEY NOT NULL, bundle TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS credential_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
";

/// 业务仓储（数据库仓库）
pub struct Repository {
    conn: Connection,
    pub installation_id: String,
    /// 新安装标志：仅全新空库允许初始化网关令牌。
    pub is_new: bool,
}

impl Repository {
    /// 打开或初始化数据库
    pub fn open(path: &Path) -> AppResult<Self> {
        let existed = path != Path::new(":memory:") && path.exists()
            && std::fs::metadata(path).map_err(|_| AppError::OperationFailed)?.len() > 0;
        if !existed && path != Path::new(":memory:")
            && ["state.db", "credentials.db"].iter().any(|name| path.with_file_name(name).exists())
        {
            return Err(AppError::UnsupportedDatabaseFormat);
        }
        let conn = Connection::open(path).map_err(|_| AppError::OperationFailed)?;
        if existed {
            for (table, required) in [
                ("state", &["id", "installation_id", "saved", "applied", "synced", "gateway_desired"][..]),
                ("providers", &["id", "code", "name", "endpoint", "protocol", "enabled", "credential_ref", "header_names", "ua_allowlist", "has_credentials", "position"][..]),
                ("routes", &["id", "provider_id", "alias", "model_code", "upstream_model_id", "name", "enabled", "capabilities", "capability_sources", "position"][..]),
                ("client_targets", &["id", "name", "tool", "path", "owner", "revision", "selection", "receipt", "legacy_synced_version"][..]),
                ("restore_point", &["id", "version", "definitions"][..]),
                ("credentials", &["reference", "bundle"][..]),
                ("credential_meta", &["key", "value"][..]),
                ("client_target_meta", &["key", "value"][..]),
            ] {
                let columns = Self::columns(&conn, table)?;
                if required.iter().any(|name| !columns.iter().any(|column| column == name))
                    || (table == "client_targets" && columns.iter().any(|name| name == "payload"))
                    || (table == "state" && columns.iter().any(|name| name == "definitions"))
                    || (table == "routes" && columns.iter().any(|name| name == "published"))
                { return Err(AppError::UnsupportedDatabaseFormat); }
            }
            let has_state: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM state WHERE id=1)", [], |row| row.get(0))
                .map_err(|_| AppError::OperationFailed)?;
            if !has_state { return Err(AppError::UnsupportedDatabaseFormat); }
        }
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA busy_timeout=5000;")
            .map_err(|_| AppError::OperationFailed)?;
        if !existed { conn.execute_batch(SCHEMA).map_err(|_| AppError::OperationFailed)?; }

        let installation_id: String = conn
            .query_row(
                "INSERT INTO state (id, installation_id, saved) VALUES (1, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET id=excluded.id
                 RETURNING installation_id",
                [uuid::Uuid::new_v4().to_string()],
                |row| row.get(0),
            )
            .map_err(|_| AppError::OperationFailed)?;
        Ok(Self { conn, installation_id, is_new: !existed })
    }

    fn columns(conn: &Connection, table: &str) -> AppResult<Vec<String>> {
        let sql = format!("PRAGMA table_info({table})");
        conn.prepare(&sql).map_err(|_| AppError::OperationFailed)?
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|_| AppError::OperationFailed)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| AppError::OperationFailed)
    }

    /// 读取定义全量（业务定义集合）
    pub fn definitions(&self) -> AppResult<Definitions> {
        let providers = self
            .conn
            .prepare("SELECT id, code, name, endpoint, protocol, enabled, credential_ref, header_names, ua_allowlist FROM providers ORDER BY code")
            .map_err(|_| AppError::DatabaseReadFailed)?
            .query_map([], |row| {
                let header_names: String = row.get(7)?;
                Ok(Provider {
                    id: row.get(0)?,
                    code: row.get(1)?,
                    name: row.get(2)?,
                    endpoint: row.get(3)?,
                    protocol: parse_protocol(&row.get::<_, String>(4)?)?,
                    enabled: row.get::<_, i64>(5)? != 0,
                    credential_ref: row.get(6)?,
                    header_names: decode_json(&header_names, 7)?,
                    has_credentials: row.get::<_, Option<String>>(6)?.is_some(),
                    ua_allowlist: row.get::<_, Option<String>>(8)?.map(|value| decode_json(&value, 8)).transpose()?,
                })
            })
            .map_err(|_| AppError::DatabaseReadFailed)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| AppError::DatabaseReadFailed)?;

        let routes = self
            .conn
            .prepare("SELECT id, provider_id, alias, model_code, upstream_model_id, name, enabled, capabilities, capability_sources FROM routes ORDER BY alias")
            .map_err(|_| AppError::DatabaseReadFailed)?
            .query_map([], |row| super::routing::route_from_row(row))
            .map_err(|_| AppError::DatabaseReadFailed)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| AppError::DatabaseReadFailed)?;
        Ok(Definitions { providers, routes })
    }

    /// 读取版本三态
    pub fn versions(&self) -> AppResult<Versions> {
        self.conn
            .query_row("SELECT saved, applied, synced FROM state WHERE id = 1", [], |row| {
                Ok(Versions { saved: row.get(0)?, applied: row.get(1)?, synced: row.get(2)? })
            })
            .map_err(|_| AppError::OperationFailed)
    }

    /// 原子替换定义集合并递增 saved（定义保存事务）
    pub fn replace_definitions(&mut self, definitions: &Definitions) -> AppResult<u64> {
        self.replace_definitions_with_credentials(definitions, None, None)
    }

    /// 将定义、凭据变更及不再引用的旧凭据作为一个事务保存。
    pub fn replace_definitions_with_credentials(&mut self, definitions: &Definitions, new_credential: Option<(&str, &super::models::CredentialBundle)>, old_reference: Option<&str>) -> AppResult<u64> {
        self.definitions()?;
        self.targets()?;
        let restore = self.restore_point()?;
        let tx = self.conn.transaction().map_err(|_| AppError::OperationFailed)?;
        if let Some((reference, bundle)) = new_credential {
            let json = serde_json::to_string(bundle).map_err(|_| AppError::CredentialStoreUnavailable)?;
            tx.execute("INSERT INTO credentials (reference, bundle) VALUES (?, ?)", params![reference, json]).map_err(|_| AppError::CredentialStoreUnavailable)?;
        }
        let previous_route_ids = tx.prepare("SELECT id FROM routes").map_err(|_| AppError::OperationFailed)?
            .query_map([], |row| row.get::<_, String>(0)).map_err(|_| AppError::OperationFailed)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(|_| AppError::OperationFailed)?;
        tx.execute("DELETE FROM routes", []).map_err(|_| AppError::OperationFailed)?;
        tx.execute("DELETE FROM providers", []).map_err(|_| AppError::DefinitionConflict)?;
        // 旧库迁移后的表沿用旧结构，has_credentials/position 无默认值；INSERT 必须显式补齐，不能依赖列默认值。
        for (index, provider) in definitions.providers.iter().enumerate() {
            tx.execute(
                "INSERT INTO providers (id, code, name, endpoint, protocol, enabled, credential_ref, header_names, ua_allowlist, has_credentials, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    provider.id, provider.code, provider.name, provider.endpoint,
                    match provider.protocol { super::models::ProviderProtocol::Chat => "chat", super::models::ProviderProtocol::Responses => "responses" },
                    i64::from(provider.enabled), provider.credential_ref,
                    serde_json::to_string(&provider.header_names).map_err(|_| AppError::OperationFailed)?,
                    provider.ua_allowlist.as_ref().map(serde_json::to_string).transpose().map_err(|_| AppError::OperationFailed)?,
                    i64::from(provider.has_credentials), index as i64
                ],
            ).map_err(|_| AppError::DefinitionConflict)?;
        }
        for (index, route) in definitions.routes.iter().enumerate() {
            tx.execute(
                "INSERT INTO routes (id, provider_id, alias, model_code, upstream_model_id, name, enabled, capabilities, capability_sources, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![route.id, route.provider_id, route.alias, route.model_code, route.upstream_model_id, route.name,
                    i64::from(route.enabled), serde_json::to_string(&route.capabilities).map_err(|_| AppError::OperationFailed)?,
                    route.capability_sources.as_ref().map(serde_json::to_string).transpose().map_err(|_| AppError::OperationFailed)?,
                    index as i64],
            ).map_err(|_| AppError::DefinitionConflict)?;
        }
        let surviving: std::collections::HashSet<&str> = definitions.routes.iter().map(|route| route.id.as_str()).collect();
        let deleted: std::collections::HashSet<&str> = previous_route_ids.iter().map(String::as_str).filter(|id| !surviving.contains(id)).collect();
        let selections = tx.prepare("SELECT id, selection FROM client_targets").map_err(|_| AppError::OperationFailed)?
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|_| AppError::OperationFailed)?.collect::<rusqlite::Result<Vec<_>>>().map_err(|_| AppError::OperationFailed)?;
        for (id, selection) in selections {
            let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&selection) else { continue; };
            let Some(ids) = value.get_mut("routeIds").and_then(serde_json::Value::as_array_mut) else { continue; };
            let before = ids.len();
            ids.retain(|entry| !entry.as_str().is_some_and(|route_id| deleted.contains(route_id)));
            if ids.len() != before {
                tx.execute("UPDATE client_targets SET selection = ?, revision = revision + 1 WHERE id = ?", params![serde_json::to_string(&value).map_err(|_| AppError::OperationFailed)?, id]).map_err(|_| AppError::OperationFailed)?;
            }
        }
        if let Some(reference) = old_reference {
            let current_uses = definitions.providers.iter().any(|p| p.credential_ref.as_deref() == Some(reference));
            let restore_uses = restore.as_ref().is_some_and(|(_, d)| d.providers.iter().any(|p| p.credential_ref.as_deref() == Some(reference)));
            if !current_uses && !restore_uses {
                tx.execute("DELETE FROM credentials WHERE reference = ?", [reference]).map_err(|_| AppError::CredentialStoreUnavailable)?;
            }
        }
        tx.execute("UPDATE state SET saved = saved + 1 WHERE id = 1", []).map_err(|_| AppError::OperationFailed)?;
        let version = tx.query_row("SELECT saved FROM state WHERE id = 1", [], |row| row.get::<_, u64>(0)).map_err(|_| AppError::OperationFailed)?;
        tx.commit().map_err(|_| AppError::OperationFailed)?;
        Ok(version)
    }

    /// 原子保存应用水位与同一版本的恢复点。
    pub fn commit_applied(&self, version: u64, definitions: &Definitions) -> AppResult<()> {
        let json = serde_json::to_string(definitions).map_err(|_| AppError::OperationFailed)?;
        let tx = self.conn.unchecked_transaction().map_err(|_| AppError::OperationFailed)?;
        let updated = tx.execute("UPDATE state SET applied = ?1 WHERE id = 1 AND saved = ?1", [version]).map_err(|_| AppError::OperationFailed)?;
        if updated != 1 { return Err(AppError::OperationFailed); }
        tx
            .execute(
                "INSERT INTO restore_point (id, version, definitions) VALUES (1, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET version=excluded.version, definitions=excluded.definitions",
                params![version, json],
            )
            .map_err(|_| AppError::OperationFailed)?;
        tx.commit().map_err(|_| AppError::OperationFailed)
    }

    /// 标记从恢复点启动成功；恢复点版本可低于当前保存版本。
    pub fn mark_restored(&self, version: u64, definitions: &Definitions) -> AppResult<()> {
        let json = serde_json::to_string(definitions).map_err(|_| AppError::OperationFailed)?;
        let tx = self.conn.unchecked_transaction().map_err(|_| AppError::OperationFailed)?;
        tx.execute("UPDATE state SET applied = ? WHERE id = 1", [version]).map_err(|_| AppError::OperationFailed)?;
        tx.execute(
            "INSERT INTO restore_point (id, version, definitions) VALUES (1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET version=excluded.version, definitions=excluded.definitions",
            params![version, json],
        ).map_err(|_| AppError::OperationFailed)?;
        tx.commit().map_err(|_| AppError::OperationFailed)
    }

    /// 读取恢复点；损坏时报告错误，避免清理仍被引用的凭据。
    pub fn restore_point(&self) -> AppResult<Option<(u64, Definitions)>> {
        let row: Option<(u64, String)> = self
            .conn
            .query_row("SELECT version, definitions FROM restore_point WHERE id = 1", [], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()
            .map_err(|_| AppError::OperationFailed)?;
        row.map(|(version, json)| serde_json::from_str::<Definitions>(&json).map(|d| (version, d)).map_err(|_| AppError::OperationFailed)).transpose()
    }

    /// 读取期望状态（网关是否期望运行）
    pub fn gateway_desired(&self) -> AppResult<Option<String>> {
        let row: Option<Option<String>> = self.conn
            .query_row("SELECT gateway_desired FROM state WHERE id = 1", [], |row| row.get::<_, Option<String>>(0))
            .optional()
            .map_err(|_| AppError::OperationFailed)?;
        Ok(row.flatten())
    }

    /// 写入期望状态
    pub fn set_gateway_desired(&self, desired: Option<&str>) -> AppResult<()> {
        self.conn
            .execute("UPDATE state SET gateway_desired = ? WHERE id = 1", params![desired])
            .map_err(|_| AppError::OperationFailed)?;
        Ok(())
    }

    /// 读取全部工具目标（目标集合）。
    pub fn targets(&self) -> AppResult<Vec<super::models::ClientTarget>> {
        self.conn
            .prepare("SELECT id, name, tool, path, owner, revision, selection, receipt, legacy_synced_version FROM client_targets ORDER BY rowid")
            .map_err(|_| AppError::DatabaseReadFailed)?
            .query_map([], |row| {
                Ok(super::models::ClientTarget {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    tool: row.get(2)?,
                    path: row.get(3)?,
                    owner: row.get(4)?,
                    revision: row.get::<_, i64>(5)? as u64,
                    selection: decode_json(&row.get::<_, String>(6)?, 6)?,
                    receipt: row.get::<_, Option<String>>(7)?.map(|value| decode_json(&value, 7)).transpose()?,
                    legacy_synced_version: row.get::<_, Option<i64>>(8)?.map(|value| value as u64),
                })
            })
            .map_err(|_| AppError::DatabaseReadFailed)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| AppError::DatabaseReadFailed)
    }

    /// 保存工具目标（目标写入）。
    pub fn save_target(&self, target: &super::models::ClientTarget) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO client_targets (id, name, tool, path, owner, revision, selection, receipt, legacy_synced_version)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, tool=excluded.tool, path=excluded.path,
             owner=excluded.owner, revision=excluded.revision, selection=excluded.selection,
             receipt=excluded.receipt, legacy_synced_version=excluded.legacy_synced_version",
            params![
                target.id, target.name, target.tool, target.path, target.owner, target.revision as i64,
                serde_json::to_string(&target.selection).map_err(|_| AppError::OperationFailed)?,
                target.receipt.as_ref().map(serde_json::to_string).transpose().map_err(|_| AppError::OperationFailed)?,
                target.legacy_synced_version.map(|version| version as i64),
            ],
        ).map_err(|_| AppError::OperationFailed)?;
        Ok(())
    }

    /// 删除工具目标（目标删除）。
    pub fn delete_target(&self, id: &str) -> AppResult<()> {
        self.conn.execute("DELETE FROM client_targets WHERE id = ?", [id]).map_err(|_| AppError::OperationFailed)?;
        Ok(())
    }

    /// 读取元数据（元数据读取）。
    pub fn meta(&self, key: &str) -> AppResult<Option<String>> {
        self.conn.query_row("SELECT value FROM client_target_meta WHERE key = ?", [key], |row| row.get(0))
            .optional().map_err(|_| AppError::OperationFailed)
    }

    /// 写入元数据（元数据写入）。
    pub fn set_meta(&self, key: &str, value: &str) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO client_target_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        ).map_err(|_| AppError::OperationFailed)?;
        Ok(())
    }

    /// 原始连接（仅 core 内部使用）
    pub fn connection(&self) -> &Connection {
        &self.conn
    }

    pub fn connection_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }
}

/// 严格解码数据库结构化字段，不输出原始数据。
pub(super) fn decode_json<T: serde::de::DeserializeOwned>(value: &str, column: usize) -> rusqlite::Result<T> {
    serde_json::from_str(value).map_err(|_| rusqlite::Error::FromSqlConversionFailure(
        column, rusqlite::types::Type::Text,
        Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid stored JSON")),
    ))
}

/// 解析持久化上游协议，未知协议拒绝读取。
fn parse_protocol(value: &str) -> rusqlite::Result<super::models::ProviderProtocol> {
    match value {
        "chat" => Ok(super::models::ProviderProtocol::Chat),
        "responses" => Ok(super::models::ProviderProtocol::Responses),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 旧库只检测拒绝，不复制、不修改、不创建替代空库。
    #[test]
    fn legacy_database_is_rejected_without_mutation() {
        let dir = std::env::temp_dir().join(format!("buddymux-legacy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let legacy = dir.join("state.db");
        let path = dir.join("buddymux.db");
        let conn = Connection::open(&legacy).unwrap();
        conn.execute_batch("CREATE TABLE client_targets(id TEXT PRIMARY KEY,payload TEXT NOT NULL);").unwrap();
        drop(conn);
        let original = std::fs::read(&legacy).unwrap();
        assert!(matches!(Repository::open(&path), Err(AppError::UnsupportedDatabaseFormat)));
        assert!(!path.exists());
        assert_eq!(std::fs::read(&legacy).unwrap(), original);
        std::fs::copy(&legacy, &path).unwrap();
        assert!(matches!(Repository::open(&path), Err(AppError::UnsupportedDatabaseFormat)));
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 任意一行或结构化字段损坏都拒绝读取及覆盖，错误不包含原始内容。
    #[test]
    fn corrupt_rows_fail_closed_without_deleting_records() {
        let definitions = Definitions { // 原始模型定义
            providers: vec![Provider {
                id:"p".into(), code:"mock".into(), name:"Fixture".into(), endpoint:"http://127.0.0.1:1/v1".into(),
                protocol:super::super::models::ProviderProtocol::Chat, enabled:true, credential_ref:None,
                header_names:vec![], has_credentials:false, ua_allowlist:None,
            }],
            routes:vec![super::super::models::ModelRoute {
                id:"r".into(), provider_id:"p".into(), alias:"mock/chat".into(), model_code:"chat".into(),
                upstream_model_id:"fixture".into(), name:"Fixture".into(), enabled:true,
                capabilities:Default::default(), capability_sources:None,
            }],
        };
        for sql in [
            "UPDATE providers SET name=x'80'",
            "UPDATE providers SET header_names='sensitive-fixture-invalid-json'",
            "UPDATE providers SET ua_allowlist='{}'",
            "UPDATE providers SET protocol='unknown'",
            "UPDATE routes SET name=x'80'",
            "UPDATE routes SET capabilities='sensitive-fixture-invalid-json'",
            "UPDATE routes SET capability_sources='[]'",
        ] {
            let mut repo = Repository::open(Path::new(":memory:")).unwrap(); // 独立内存数据库
            repo.replace_definitions(&definitions).unwrap();
            repo.conn.execute_batch(sql).unwrap();
            let before = repo.versions().unwrap().saved; // 异常前保存水位
            let error = repo.definitions().unwrap_err().public(); // 安全失败提示
            assert_eq!(error.code, "DATABASE_READ_FAILED");
            assert!(error.message.contains("未跳过异常记录"));
            assert!(!error.message.contains("sensitive-fixture"));
            assert!(matches!(repo.replace_definitions(&Definitions { providers:vec![], routes:vec![] }), Err(AppError::DatabaseReadFailed)));
            assert_eq!(repo.versions().unwrap().saved, before);
            assert_eq!(repo.conn.query_row("SELECT COUNT(*) FROM providers", [], |row| row.get::<_, i64>(0)).unwrap(), 1);
            assert_eq!(repo.conn.query_row("SELECT COUNT(*) FROM routes", [], |row| row.get::<_, i64>(0)).unwrap(), 1);
        }
    }

    /// 损坏目标选择和历史回执不能回退为全选或无历史。
    #[test]
    fn corrupt_targets_are_not_defaulted_or_discarded() {
        for (selection, receipt) in [("{", None), (r#"{"mode":"selected","routeIds":[]}"#, Some("{"))] {
            let mut repo = Repository::open(Path::new(":memory:")).unwrap(); // 隔离内存仓储
            repo.conn.execute("INSERT INTO client_targets(id,name,tool,path,owner,revision,selection,receipt) VALUES ('t','Fixture','workbuddy','/fixture/models.json','owner',1,?,?)", params![selection,receipt]).unwrap();
            assert!(matches!(repo.targets(), Err(AppError::DatabaseReadFailed)));
            assert!(matches!(repo.replace_definitions(&Definitions { providers:vec![], routes:vec![] }), Err(AppError::DatabaseReadFailed)));
            assert_eq!(repo.versions().unwrap().saved, 0);
            let stored: String = repo.conn.query_row("SELECT selection FROM client_targets", [], |row| row.get(0)).unwrap(); // 原始分配数据
            assert_eq!(stored, selection);
        }
    }

    /// 新库可重开，版本和恢复点保留，数据库完整性保护不变。
    #[test]
    fn current_database_reopens_with_restore_point_and_guards() {
        let dir = std::env::temp_dir().join(format!("buddymux-current-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("buddymux.db");
        let mut repo = Repository::open(&path).unwrap();
        assert!(repo.is_new);
        let installation = repo.installation_id.clone();
        let definitions = Definitions { providers: vec![], routes: vec![] };
        repo.replace_definitions(&definitions).unwrap();
        repo.commit_applied(1, &definitions).unwrap();
        let target = super::super::models::ClientTarget {
            id: "workbuddy-default".into(), name: "Existing".into(), tool: "workbuddy".into(),
            path: dir.join("models.json").to_string_lossy().into_owned(), owner: installation.clone(), revision: 2,
            selection: super::super::models::TargetSelection { mode: "selected".into(), route_ids: vec![] },
            receipt: None, legacy_synced_version: Some(1),
        };
        repo.save_target(&target).unwrap();
        drop(repo);
        let repo = Repository::open(&path).unwrap();
        assert!(!repo.is_new);
        assert_eq!(repo.installation_id, installation);
        assert_eq!(repo.versions().unwrap().saved, 1);
        assert_eq!(repo.restore_point().unwrap().unwrap().0, 1);
        let targets = repo.targets().unwrap();
        assert_eq!(targets.len(), 1);
        assert_eq!(serde_json::to_value(&targets[0]).unwrap(), serde_json::to_value(&target).unwrap());
        for (pragma, expected) in [("foreign_keys",1), ("synchronous",2), ("secure_delete",1)] {
            assert_eq!(repo.conn.query_row(&format!("PRAGMA {pragma}"), [], |row| row.get::<_, i64>(0)).unwrap(), expected);
        }
        drop(repo);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

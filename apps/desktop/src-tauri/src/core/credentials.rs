//! 配置数据库内的本地明文凭据；不访问旧库或系统钥匙串。
use super::errors::{AppError, AppResult};
use super::models::CredentialBundle;
use super::repository::Repository;
use parking_lot::Mutex;
use rusqlite::{params, OptionalExtension};
use std::collections::BTreeSet;
use std::fs;
use crate::platform_fs;
#[cfg(all(test, unix))]
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::Arc;

/// 配置数据库中的凭据表（不进入配置导出或恢复点）。
pub struct CredentialStore {
    repo: Arc<Mutex<Repository>>,
}

impl CredentialStore {
    pub fn new(repo: Arc<Mutex<Repository>>) -> Self { Self { repo } }

    /// 在打开配置库之前保护目录和数据库及 SQLite 伴生文件。
    pub fn prepare(data_dir: &Path) -> AppResult<()> {
        Self::protect_directory(data_dir)?;
        for name in ["buddymux.db", "credentials.db"] {
            for suffix in ["", "-journal", "-wal", "-shm"] {
                Self::protect_file(&data_dir.join(format!("{name}{suffix}")), false)?;
            }
        }
        let database = data_dir.join("buddymux.db");
        let empty = !database.exists() || fs::metadata(&database).map_err(|_| AppError::CredentialStoreUnavailable)?.len() == 0;
        if empty && ["state.db", "credentials.db"].iter().any(|name| data_dir.join(name).exists()) {
            return Err(AppError::UnsupportedDatabaseFormat);
        }
        Self::protect_file(&database, true)?;
        Ok(())
    }

    /// 保护数据目录（仅当前用户可访问）。
    fn protect_directory(path: &Path) -> AppResult<()> {
        platform_fs::private_directory(path).map_err(|_| AppError::CredentialStoreUnavailable)
    }

    /// 保护凭据文件（创建时即为私有权限，已有链接或非普通文件拒绝打开）。
    fn protect_file(path: &Path, create: bool) -> AppResult<()> {
        match fs::symlink_metadata(path) {
            Ok(_) => platform_fs::private_file(path).map_err(|_| AppError::CredentialStoreUnavailable),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if create {
                    platform_fs::create_private_file(path).map_err(|_| AppError::CredentialStoreUnavailable)?;
                }
                Ok(())
            }
            Err(_) => Err(AppError::CredentialStoreUnavailable),
        }
    }

    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self::new(Arc::new(Mutex::new(Repository::open(Path::new(":memory:")).unwrap())))
    }

    /// 读取凭据包（不回退到系统钥匙串）。
    pub fn get(&self, reference: &str) -> AppResult<Option<CredentialBundle>> {
        let value: Option<String> = self.repo.lock().connection()
            .query_row("SELECT bundle FROM credentials WHERE reference = ?", [reference], |row| row.get(0))
            .optional().map_err(|_| AppError::CredentialStoreUnavailable)?;
        value.map(|value| serde_json::from_str(&value).map_err(|_| AppError::CredentialStoreUnavailable)).transpose()
    }

    /// 写入凭据包（原子替换同一引用）。
    pub fn set(&self, reference: &str, bundle: &CredentialBundle) -> AppResult<()> {
        let value = serde_json::to_string(bundle).map_err(|_| AppError::CredentialStoreUnavailable)?;
        self.repo.lock().connection().execute(
            "INSERT INTO credentials (reference, bundle) VALUES (?, ?)
             ON CONFLICT(reference) DO UPDATE SET bundle = excluded.bundle",
            params![reference, value],
        ).map_err(|_| AppError::CredentialStoreUnavailable)?;
        Ok(())
    }

    /// 删除本地凭据包（不删除旧钥匙串条目，缺失时幂等）。
    pub fn delete(&self, reference: &str) -> AppResult<()> {
        self.repo.lock().connection().execute("DELETE FROM credentials WHERE reference = ?", [reference])
            .map_err(|_| AppError::CredentialStoreUnavailable)?;
        Ok(())
    }

    /// 收集迁移引用（含禁用 Provider、恢复点专用凭据与网关令牌，按引用去重）。
    fn required_references(repo: &Repository, token_ref: &str) -> AppResult<BTreeSet<String>> {
        let mut references = BTreeSet::from([token_ref.to_owned()]);
        let mut definitions = repo.definitions()?;
        if let Some((_, point)) = repo.restore_point()? {
            definitions.providers.extend(point.providers);
        }
        references.extend(definitions.providers.into_iter().filter_map(|provider| provider.credential_ref));
        Ok(references)
    }

    /// 初始化凭据（只读取主库；仅全新实例可创建网关令牌）。
    pub fn initialize(&self, token_ref: &str) -> AppResult<()> {
        let repo = self.repo.lock();
        let references = Self::required_references(&repo, token_ref)?;
        let is_new = repo.is_new;
        drop(repo);
        let initialized: bool = self.repo.lock().connection().query_row(
            "SELECT EXISTS(SELECT 1 FROM credential_meta WHERE key='initialized_v1' AND value='1')", [], |row| row.get(0),
        ).map_err(|_| AppError::CredentialStoreUnavailable)?;
        if self.get(token_ref)?.is_none() && is_new && !initialized {
            use base64::Engine;
            let bytes: [u8; 32] = rand::random();
            let bundle = CredentialBundle {
                api_key: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes),
                headers: Default::default(),
            };
            let raw = serde_json::to_string(&bundle).map_err(|_| AppError::CredentialStoreUnavailable)?;
            let mut repo = self.repo.lock();
            let tx = repo.connection_mut().transaction().map_err(|_| AppError::CredentialStoreUnavailable)?;
            tx.execute("INSERT INTO credentials(reference,bundle) VALUES (?,?)", params![token_ref, raw])
                .map_err(|_| AppError::CredentialStoreUnavailable)?;
            tx.execute("INSERT INTO credential_meta(key,value) VALUES ('initialized_v1','1')", [])
                .map_err(|_| AppError::CredentialStoreUnavailable)?;
            tx.commit().map_err(|_| AppError::CredentialStoreUnavailable)?;
        }
        for reference in references {
            let bundle = self.get(&reference)?.ok_or(AppError::CredentialsMissing)?;
            if reference == token_ref && bundle.api_key.is_empty() { return Err(AppError::CredentialsMissing); }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 隔离凭据夹具（不含真实密钥）。
    fn bundle(value: &str) -> CredentialBundle {
        CredentialBundle { api_key: value.into(), headers: [("X-Fixture".into(), "fixture-header".into())].into() }
    }

    /// 系统临时测试目录（仅当前用例使用）。
    fn fixture_dir() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("buddymux-credentials-{}", uuid::Uuid::new_v4()))
    }

    fn open_fixture(dir: &Path) -> CredentialStore {
        CredentialStore::prepare(dir).unwrap();
        CredentialStore::new(Arc::new(Mutex::new(Repository::open(&dir.join("buddymux.db")).unwrap())))
    }

    #[test]
    fn local_store_persists_updates_and_deletes_with_private_permissions() {
        let dir = fixture_dir();
        let store = open_fixture(&dir);
        #[cfg(unix)]
        {
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(dir.join("buddymux.db")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(store.get("missing").unwrap().is_none());
        store.set("provider:fixture", &bundle("fixture-old")).unwrap();
        store.set("provider:fixture", &bundle("fixture-new")).unwrap();
        drop(store);
        let store = open_fixture(&dir);
        assert_eq!(store.get("provider:fixture").unwrap(), Some(bundle("fixture-new")));
        assert_eq!(store.repo.lock().connection().query_row("PRAGMA journal_mode", [], |row| row.get::<_, String>(0)).unwrap(), "delete");
        store.delete("provider:fixture").unwrap();
        store.delete("provider:fixture").unwrap();
        drop(store);
        let store = open_fixture(&dir);
        assert!(store.get("provider:fixture").unwrap().is_none());
        drop(store);
        assert!(!dir.join("buddymux.db-wal").exists());
        assert!(!dir.join("buddymux.db-journal").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn existing_install_never_regenerates_missing_or_invalid_token() {
        let dir = fixture_dir();
        let store = open_fixture(&dir);
        store.initialize("token").unwrap();
        let token = store.get("token").unwrap();
        drop(store);
        let store = open_fixture(&dir);
        store.initialize("token").unwrap();
        assert_eq!(store.get("token").unwrap(), token);
        store.delete("token").unwrap();
        assert!(matches!(store.initialize("token"), Err(AppError::CredentialsMissing)));
        assert!(store.get("token").unwrap().is_none());
        store.set("token", &bundle("")).unwrap();
        assert!(matches!(store.initialize("token"), Err(AppError::CredentialsMissing)));
        assert_eq!(store.get("token").unwrap(), Some(bundle("")));
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn initialize_checks_disabled_and_restore_credentials() {
        let store = CredentialStore::in_memory();
        store.repo.lock().connection().execute(
            "INSERT INTO providers (id,code,name,endpoint,enabled,credential_ref) VALUES ('fixture','fixture','Fixture','http://127.0.0.1',0,'current')", [],
        ).unwrap();
        let mut point = store.repo.lock().definitions().unwrap();
        point.providers[0].credential_ref = Some("restore-only".into());
        store.repo.lock().commit_applied(0, &point).unwrap();
        assert!(matches!(store.initialize("token"), Err(AppError::CredentialsMissing)));
        let token = store.get("token").unwrap();
        store.set("current", &bundle("fixture-current")).unwrap();
        assert!(matches!(store.initialize("token"), Err(AppError::CredentialsMissing)));
        store.set("restore-only", &bundle("fixture-restore")).unwrap();
        store.initialize("token").unwrap();
        assert_eq!(store.get("token").unwrap(), token);
    }

    #[test]
    fn fresh_install_generates_stable_token_without_provider_credentials() {
        let store = CredentialStore::in_memory();
        store.initialize("token").unwrap();
        let token = store.get("token").unwrap().unwrap();
        assert_eq!(token.api_key.len(), 43);
        store.initialize("token").unwrap();
        assert_eq!(store.get("token").unwrap(), Some(token));
        store.delete("token").unwrap();
        assert!(matches!(store.initialize("token"), Err(AppError::CredentialsMissing)));
    }

    #[test]
    fn collects_disabled_current_and_restore_only_references() {
        let repo = Repository::open(Path::new(":memory:")).unwrap();
        repo.connection().execute(
            "INSERT INTO providers (id, code, name, endpoint, enabled, credential_ref) VALUES ('fixture', 'fixture', 'fixture', 'http://127.0.0.1', 0, 'current')", [],
        ).unwrap();
        let mut point = repo.definitions().unwrap();
        point.providers[0].credential_ref = Some("restore-only".into());
        repo.commit_applied(0, &point).unwrap();
        let references = CredentialStore::required_references(&repo, "token").unwrap();
        assert_eq!(references, ["current", "restore-only", "token"].map(String::from).into());
    }

    #[test]
    fn legacy_files_block_empty_initialization_and_are_never_imported() {
        let dir = fixture_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("credentials.db"), "fixture-old-data").unwrap();
        assert!(matches!(CredentialStore::prepare(&dir), Err(AppError::UnsupportedDatabaseFormat)));
        assert!(!dir.join("buddymux.db").exists());
        fs::remove_file(dir.join("credentials.db")).unwrap();
        let store = open_fixture(&dir);
        store.initialize("token").unwrap();
        let token = store.get("token").unwrap();
        fs::write(dir.join("credentials.db"), "fixture-old-data").unwrap();
        CredentialStore::prepare(&dir).unwrap();
        store.initialize("token").unwrap();
        assert_eq!(store.get("token").unwrap(), token);
        assert_eq!(fs::read_to_string(dir.join("credentials.db")).unwrap(), "fixture-old-data");
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }

    /// 多硬链接凭据和 SQLite 伴生文件不能被重新授权或读取。
    #[test]
    fn rejects_hardlinked_database_and_companions() {
        for name in ["buddymux.db", "buddymux.db-journal", "credentials.db"] {
            let dir = fixture_dir(); // 隔离凭据目录
            fs::create_dir_all(&dir).unwrap();
            let original = dir.join("fixture-original"); // 不应被修改的原始文件
            fs::write(&original, "fixture").unwrap();
            fs::hard_link(&original, dir.join(name)).unwrap();
            assert!(CredentialStore::prepare(&dir).is_err());
            assert_eq!(fs::read_to_string(&original).unwrap(), "fixture");
            fs::remove_dir_all(dir).unwrap();
        }
    }

    /// 损坏凭据在所有平台明确失败，不回退或重新生成。
    #[test]
    fn rejects_corrupt_bundles_without_fallback() {
        let dir = fixture_dir(); // 隔离凭据目录
        let store = open_fixture(&dir);
        store.repo.lock().connection().execute("INSERT INTO credentials VALUES ('broken', 'not-json')", []).unwrap();
        assert!(matches!(store.get("broken"), Err(AppError::CredentialStoreUnavailable)));
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_and_corrupt_bundles_without_fallback() {
        let dir = fixture_dir();
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("fixture-target");
        fs::write(&target, "fixture").unwrap();
        std::os::unix::fs::symlink(&target, dir.join("credentials.db")).unwrap();
        assert!(CredentialStore::prepare(&dir).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "fixture");
        fs::remove_file(dir.join("credentials.db")).unwrap();
        std::os::unix::fs::symlink(&target, dir.join("credentials.db-journal")).unwrap();
        assert!(CredentialStore::prepare(&dir).is_err());
        fs::remove_file(dir.join("credentials.db-journal")).unwrap();
        let store = open_fixture(&dir);
        store.repo.lock().connection().execute("INSERT INTO credentials VALUES ('broken', 'not-json')", []).unwrap();
        assert!(matches!(store.get("broken"), Err(AppError::CredentialStoreUnavailable)));
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }
}

//! 路由构建与快照投影（完整 alias 精确匹配，不按 / 再拆）。
use super::errors::AppResult;
use super::models::{Capabilities, CredentialBundle, Definitions, ModelRoute, RuntimeSnapshot, SnapshotProvider};
use super::errors::AppError;
use rusqlite::Row;

/// 从数据库行还原模型路由
pub fn route_from_row(row: &Row<'_>) -> rusqlite::Result<ModelRoute> {
    let capabilities: String = row.get(7)?;
    let sources: Option<String> = row.get(8)?;
    Ok(ModelRoute {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        alias: row.get(2)?,
        model_code: row.get(3)?,
        upstream_model_id: row.get(4)?,
        name: row.get(5)?,
        enabled: row.get::<_, i64>(6)? != 0,
        capabilities: super::repository::decode_json::<Capabilities>(&capabilities, 7)?,
        capability_sources: sources.map(|value| super::repository::decode_json(&value, 8)).transpose()?,
    })
}

/// 按完整 alias 查找快照路由与 Provider（路由解析器）。
pub fn resolve_route<'a>(snapshot: &'a RuntimeSnapshot, alias: &str) -> AppResult<(&'a SnapshotProvider, &'a ModelRoute)> {
    let route = snapshot.routes.iter().find(|item| item.alias == alias).ok_or(AppError::NotFound)?;
    if !route.enabled { return Err(AppError::NotFound); }
    let provider = snapshot.providers.iter().find(|item| item.provider.id == route.provider_id).ok_or(AppError::NotFound)?;
    if !provider.provider.enabled { return Err(AppError::NotFound); }
    Ok((provider, route))
}

/// 由定义与凭据解析器构建网关快照（只含启用路由，凭据按引用解析）
pub fn build_snapshot<F>(definitions: &Definitions, version: u64, token: &str, mut resolve: F) -> AppResult<RuntimeSnapshot>
where
    F: FnMut(&str) -> AppResult<CredentialBundle>,
{
    let provider_ids: Vec<&str> = definitions.providers.iter().map(|p| p.id.as_str()).collect();
    let routes = definitions
        .routes
        .iter()
        .filter(|r| r.enabled && provider_ids.contains(&r.provider_id.as_str()))
        .filter(|r| definitions.providers.iter().any(|p| p.id == r.provider_id && p.enabled))
        .cloned()
        .collect();

    let mut providers = Vec::new();
    for p in definitions.providers.iter().filter(|p| p.enabled) {
        let credentials = if p.credential_ref.is_some() {
            resolve(&p.id)?
        } else {
            CredentialBundle { api_key: String::new(), headers: Default::default() }
        };
        providers.push(SnapshotProvider { provider: p.clone(), credentials });
    }
    Ok(RuntimeSnapshot { version, token: token.into(), providers, routes })
}

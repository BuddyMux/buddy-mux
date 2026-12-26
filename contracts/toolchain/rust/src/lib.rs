use jsonschema::{Draft, Registry, Validator};
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, path::PathBuf};

/// JSON numbers crossing the JS IPC boundary must not exceed exact integer precision.
fn has_safe_json_integers(value: &Value) -> bool {
    match value {
        Value::Number(number) => {
            const MAX_SAFE: u64 = 9_007_199_254_740_991;
            if let Some(value) = number.as_u64() {
                value <= MAX_SAFE
            } else if let Some(value) = number.as_i64() {
                value.unsigned_abs() <= MAX_SAFE
            } else {
                // Decimal and exponent notation may also denote an integer.
                number.as_f64().is_some_and(|n| n.abs() <= MAX_SAFE as f64)
            }
        }
        Value::Array(values) => values.iter().all(has_safe_json_integers),
        Value::Object(values) => values.values().all(has_safe_json_integers),
        _ => true,
    }
}

/// Validate the original JSON value before decoding it into a generated DTO.
pub fn validate_contract(
    validators: &BTreeMap<String, Validator>,
    target: &str,
    value: &Value,
) -> bool {
    has_safe_json_integers(value)
        && validators
            .get(target)
            .is_some_and(|validator| validator.is_valid(value))
}

/// Compile all named roots and definitions in the local Draft-07 schema directories.
/// Malformed contract sources fail the toolchain check immediately.
pub fn compile_contracts(sources: &[PathBuf]) -> BTreeMap<String, Validator> {
    let mut documents = Vec::new();
    for dir in sources {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_str().unwrap();
            if name.ends_with(".schema.json") {
                documents.push((name.to_owned(), fs::read_to_string(path).unwrap()));
            }
        }
    }
    compile_documents(
        documents
            .iter()
            .map(|(name, source)| (name.as_str(), source.as_str())),
    )
    .expect("trusted schemas must compile")
}

pub type ContractValidators = BTreeMap<String, Validator>;

/// Compile trusted, local Draft-07 documents without fetching external references.
pub fn compile_documents<'a>(
    documents: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> Result<ContractValidators, &'static str> {
    let mut registry = Registry::new();
    let mut targets = BTreeMap::new();
    for (name, source) in documents {
        let schema: Value = serde_json::from_str(source).map_err(|_| "invalid schema JSON")?;
        if schema["$schema"] != "http://json-schema.org/draft-07/schema#" {
            return Err("unexpected schema draft");
        }
        let id = schema["$id"]
            .as_str()
            .ok_or("missing schema ID")?
            .to_owned();
        let mut suffixes = vec![String::new()];
        if let Some(defs) = schema["definitions"].as_object() {
            suffixes.extend(defs.keys().map(|key| format!("#/definitions/{key}")));
        }
        for suffix in suffixes {
            if targets
                .insert(format!("{name}{suffix}"), format!("{id}{suffix}"))
                .is_some()
            {
                return Err("duplicate schema target");
            }
        }
        registry = registry
            .add(id, schema)
            .map_err(|_| "invalid schema resource")?;
    }

    let registry = registry.prepare().map_err(|_| "invalid schema registry")?;
    targets
        .into_iter()
        .map(|(target, uri)| {
            let validator = jsonschema::options()
                .with_draft(Draft::Draft7)
                .with_registry(&registry)
                .should_validate_formats(true)
                .build(&json!({"$ref": uri}))
                .map_err(|_| "invalid schema target")?;
            Ok((target, validator))
        })
        .collect()
}

#[cfg(all(feature = "generated", test))]
#[allow(dead_code)]
mod generated {
    include!(env!("CONTRACTS_RS"));
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;
    use serde_json::Value;
    use std::path::Path;

    #[derive(Deserialize)]
    struct Vector {
        name: String,
        target: String,
        valid: bool,
        value: Value,
        #[serde(default, rename = "dtoRejects")]
        dto_rejects: bool,
        original: Option<serde_json::Map<String, Value>>,
        expected: Option<serde_json::Map<String, Value>>,
    }

    fn vectors() -> Vec<Vector> {
        serde_json::from_str(include_str!("../../vectors/runtime.json")).unwrap()
    }

    #[test]
    fn unsafe_integer_is_rejected_even_inside_dynamic_json() {
        let value: Value = serde_json::from_str(r#"{"n":9007199254740992}"#).unwrap();
        assert!(!super::has_safe_json_integers(&value));
        let fractional: Value = serde_json::from_str(r#"{"n":2.5}"#).unwrap();
        assert!(super::has_safe_json_integers(&fractional));
    }

    #[test]
    fn shared_contract_vectors() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let sources = [base.join("../v1"), base.join("fixtures")];
        let validators = super::compile_contracts(&sources);
        let cases = vectors();
        for case in &cases {
            assert_eq!(
                super::validate_contract(&validators, &case.target, &case.value),
                case.valid,
                "{}",
                case.name
            );
            if case.dto_rejects {
                assert!(!case.valid, "{}", case.name);
            }
            if case.valid && case.target == "patch.schema.json" {
                let mut applied = case.original.clone().expect("patch baseline");
                applied.extend(case.value.as_object().unwrap().clone());
                assert_eq!(Some(applied), case.expected, "{}", case.name);
            }
        }
        println!(
            "jsonschema: {} vectors, {} compiled schema targets",
            cases.len(),
            validators.len()
        );
    }

    #[cfg(feature = "generated")]
    #[test]
    fn generated_dtos_preserve_wire_shape() {
        fn check_dto<T: serde::de::DeserializeOwned + serde::Serialize>(case: &Vector) {
            let parsed = serde_json::from_value::<T>(case.value.clone());
            if case.dto_rejects {
                assert!(!case.valid && parsed.is_err(), "{}", case.name);
                return;
            }
            let parsed = parsed.unwrap();
            assert_eq!(
                serde_json::to_value(parsed).unwrap(),
                case.value,
                "{}",
                case.name
            );
        }
        use super::generated::*;
        let mut count = 0;
        let mut rejected = 0;
        for case in vectors().into_iter().filter(|v| v.valid || v.dto_rejects) {
            match case.target.as_str() {
                "operations.schema.json#/definitions/OperationGetRequest" => {
                    check_dto::<OperationGetRequest>(&case)
                }
                "operations.schema.json#/definitions/OperationGetResponse" => {
                    check_dto::<OperationGetResponse>(&case)
                }
                "operations.schema.json#/definitions/OperationCancelRequest" => {
                    check_dto::<OperationCancelRequest>(&case)
                }
                "operations.schema.json#/definitions/OperationCancelResponse" => {
                    check_dto::<OperationCancelResponse>(&case)
                }
                "queries.schema.json#/definitions/DiffChange" => check_dto::<DiffChange>(&case),
                "queries.schema.json#/definitions/DiffPreview" => check_dto::<DiffPreview>(&case),
                _ => continue,
            }
            if case.valid {
                count += 1;
            } else {
                rejected += 1;
            }
        }
        println!("Rust: {count} generated DTO round trips, {rejected} structural rejections");
    }
}

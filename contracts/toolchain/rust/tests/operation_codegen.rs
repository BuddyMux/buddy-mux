#![cfg(feature = "generated")]

#[allow(dead_code)]
mod dto {
    include!(env!("CONTRACTS_RS"));
}

use buddymux_contract_check::compile_contracts;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use std::path::Path;

#[test]
fn validate_operation_contract_before_decoding() {
    let schemas = compile_contracts(&[Path::new(env!("CARGO_MANIFEST_DIR")).join("../../v1")]);
    let check = |name: &str, value: &Value| {
        schemas[&format!("operations.schema.json#/definitions/{name}")].is_valid(value)
    };
    fn round_trip<T: DeserializeOwned + Serialize>(wire: &Value) {
        let dto: T = serde_json::from_value(wire.clone()).unwrap();
        assert_eq!(serde_json::to_value(dto).unwrap(), *wire);
    }
    let request = json!({"operationId":"op"});
    let error = json!({"ok":false,"error":{"code":"REVISION_CONFLICT","message":"Operation 已发生变化，请重新读取后再试。","retryable":true,
        "details":{"kind":"revision_conflict","currentRevision":1}}});
    let cancelled = json!({"ok":true,"data":{"operationId":"op","disposition":"already_terminal"}});
    let view = json!({"ok":true,"data":{"id":"op","status":"running","sequence":1,"revision":1}});
    for (name, value) in [
        ("OperationGetRequest", request.clone()),
        ("OperationCancelRequest", request),
        ("OperationGetResponse", json!({"ok":true,"data":null})),
        ("OperationGetResponse", view.clone()),
        ("OperationGetResponse", error.clone()),
        ("OperationCancelResponse", cancelled.clone()),
        ("OperationCancelResponse", error.clone()),
    ] {
        assert!(check(name, &value));
        match name {
            "OperationGetRequest" => round_trip::<dto::OperationGetRequest>(&value),
            "OperationCancelRequest" => round_trip::<dto::OperationCancelRequest>(&value),
            "OperationGetResponse" => round_trip::<dto::OperationGetResponse>(&value),
            "OperationCancelResponse" => round_trip::<dto::OperationCancelResponse>(&value),
            _ => unreachable!(),
        }
    }
    assert!(!check("OperationGetRequest", &json!({"operationId":""})));
    let mut invalid_view = view;
    invalid_view["data"]["revision"] = json!(0);
    assert!(!check("OperationGetResponse", &invalid_view));
    for invalid in [
        json!({"ok":false,"data":null}),
        json!({"ok":true}),
        json!({"ok":true,"error":error["error"]}),
    ] {
        assert!(!check("OperationGetResponse", &invalid));
        assert!(serde_json::from_value::<dto::OperationGetResponse>(invalid).is_err());
    }
    let mut invalid_error = error;
    invalid_error["error"]["details"]["kind"] = json!("validation");
    assert!(!check("OperationCancelResponse", &invalid_error));
    assert!(serde_json::from_value::<dto::OperationCancelResponse>(invalid_error).is_err());
    let mut invalid_cancel = cancelled;
    invalid_cancel["data"]["disposition"] = json!("unknown");
    assert!(!check("OperationCancelResponse", &invalid_cancel));
    assert!(serde_json::from_value::<dto::OperationCancelResponse>(invalid_cancel).is_err());
}

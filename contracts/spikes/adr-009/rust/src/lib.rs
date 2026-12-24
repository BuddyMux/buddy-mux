// The schema is the only handwritten contract source in this spike.
typify::import_types!(schema = "../contract.schema.json");

#[cfg(test)]
mod tests {
    use super::ContractEnvelope;
    use serde_json::{json, Value};

    fn valid_operation_event() -> Value {
        json!({
            "eventId": "evt-001",
            "occurredAt": "2026-12-24T00:00:00.000Z",
            "subject": null,
            "payload": {
                "kind": "operation.updated",
                "operationId": "op-001",
                "status": "running",
                "message": null,
                "details": {
                    "attempt": 2,
                    "phase": "discovery",
                    "nested": { "safe": true }
                }
            },
            "metadata": {
                "origin": "desktop",
                "correlation": "corr-001"
            }
        })
    }

    fn contract_validator() -> jsonschema::Validator {
        let schema: Value = serde_json::from_str(include_str!("../../contract.schema.json"))
            .expect("contract schema JSON should parse");
        jsonschema::validator_for(&schema).expect("contract schema should compile")
    }

    #[test]
    fn generated_rust_type_deserializes_event_union_and_maps() {
        let input = valid_operation_event();
        let parsed: ContractEnvelope =
            serde_json::from_value(input.clone()).expect("generated DTO should deserialize");
        let serialized = serde_json::to_value(parsed).expect("generated DTO should serialize");

        assert_eq!(serialized["eventId"], input["eventId"]);
        assert_eq!(serialized["payload"]["kind"], "operation.updated");
        assert_eq!(serialized["payload"]["details"]["attempt"], 2);
        assert_eq!(serialized["metadata"]["origin"], "desktop");
    }

    #[test]
    fn generated_rust_type_deserializes_second_union_variant() {
        let input = json!({
            "eventId": "evt-002",
            "occurredAt": "2026-12-24T00:00:01.000Z",
            "payload": {
                "kind": "gateway.request_completed",
                "traceId": "trace-001",
                "durationMs": 125,
                "usage": {
                    "inputTokens": 100,
                    "outputTokens": 25,
                    "totalTokens": 125
                }
            }
        });

        let parsed: ContractEnvelope =
            serde_json::from_value(input).expect("second generated enum variant should deserialize");
        let serialized = serde_json::to_value(parsed).expect("generated DTO should serialize");

        assert_eq!(serialized["payload"]["kind"], "gateway.request_completed");
        assert_eq!(serialized["payload"]["usage"]["totalTokens"], 125);
    }

    #[test]
    fn optional_nullable_field_preserves_absent_vs_explicit_null() {
        let mut absent_input = valid_operation_event();
        absent_input.as_object_mut().unwrap().remove("subject");

        let absent: ContractEnvelope =
            serde_json::from_value(absent_input).expect("omitted subject is valid");
        let absent_round_trip = serde_json::to_value(absent).expect("serialize omitted subject");

        let explicit_null: ContractEnvelope =
            serde_json::from_value(valid_operation_event()).expect("null subject is valid");
        let null_round_trip =
            serde_json::to_value(explicit_null).expect("serialize null subject");

        assert!(
            absent_round_trip.get("subject").is_none(),
            "an omitted field must remain omitted"
        );
        assert_eq!(
            null_round_trip.get("subject"),
            Some(&Value::Null),
            "an explicit null must remain explicit null"
        );
    }

    #[test]
    fn generated_nullable_union_preserves_non_null_object_variant() {
        let mut input = valid_operation_event();
        input["subject"] = json!({ "type": "route", "id": "route-001" });

        let parsed: ContractEnvelope =
            serde_json::from_value(input.clone()).expect("object variant should deserialize");
        let serialized = serde_json::to_value(parsed).expect("object variant should serialize");

        assert_eq!(serialized["subject"]["type"], "route");
        assert_eq!(serialized["subject"]["id"], "route-001");
    }

    #[test]
    fn generated_types_do_not_replace_schema_validation() {
        let mut input = valid_operation_event();
        input["payload"]["percentage"] = json!(7);

        // The schema allows only 1..=6. Typify's Rust representation does not
        // enforce the schema's exact numeric maximum.
        let parsed: ContractEnvelope =
            serde_json::from_value(input).expect("generated DTO may accept a value above maximum");
        let serialized = serde_json::to_value(parsed).expect("generated DTO should serialize");

        assert_eq!(serialized["payload"]["percentage"], 7);
    }

    #[test]
    fn rust_schema_validator_enforces_constraints_not_encoded_by_generated_types() {
        let validator = contract_validator();

        let mut valid = valid_operation_event();
        valid["payload"]["percentage"] = json!(6);
        assert!(validator.is_valid(&valid), "maximum allowed value should pass");

        let mut above_maximum = valid_operation_event();
        above_maximum["payload"]["percentage"] = json!(7);
        assert!(
            !validator.is_valid(&above_maximum),
            "the canonical schema validator must reject values above maximum"
        );

        let mut invalid_date = valid_operation_event();
        invalid_date["occurredAt"] = json!("not-a-date");
        assert!(
            !validator.is_valid(&invalid_date),
            "the canonical schema validator must enforce date-time format"
        );
    }

    #[test]
    fn optional_non_nullable_map_rejects_explicit_null() {
        let mut input = valid_operation_event();
        input["metadata"] = Value::Null;

        assert!(
            serde_json::from_value::<ContractEnvelope>(input).is_err(),
            "a non-nullable optional map must reject explicit null"
        );
    }
}

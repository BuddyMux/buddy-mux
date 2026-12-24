use std::fmt::{Display, Formatter};

use crate::DomainError;

/// Opaque, stable identifier shared by domain entities.
///
/// The domain does not prescribe UUIDs or another storage-specific format.
/// Identifiers are validated for non-emptiness and otherwise preserved
/// exactly; callers must not use display names as entity identifiers.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct EntityId(String);

impl EntityId {
    pub fn new(value: impl Into<String>) -> Result<Self, DomainError> {
        let value = value.into();

        if value.trim().is_empty() {
            return Err(DomainError::EmptyIdentifier);
        }

        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_string(self) -> String {
        self.0
    }
}

impl AsRef<str> for EntityId {
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}

impl Display for EntityId {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::EntityId;
    use crate::DomainError;

    #[test]
    fn rejects_empty_and_whitespace_only_identifiers() {
        assert_eq!(EntityId::new(""), Err(DomainError::EmptyIdentifier));
        assert_eq!(EntityId::new("   "), Err(DomainError::EmptyIdentifier));
        assert_eq!(EntityId::new("\n\t"), Err(DomainError::EmptyIdentifier));
    }

    #[test]
    fn preserves_opaque_identifier_without_normalizing_it() {
        let id = EntityId::new(" source:01 ").expect("non-empty opaque ID should be accepted");

        assert_eq!(id.as_str(), " source:01 ");
        assert_eq!(id.to_string(), " source:01 ");
        assert_eq!(id.into_string(), " source:01 ");
    }

    #[test]
    fn identifiers_support_value_semantics() {
        let first = EntityId::new("entity-1").expect("valid ID");
        let second = EntityId::new("entity-1").expect("valid ID");

        assert_eq!(first, second);
    }
}

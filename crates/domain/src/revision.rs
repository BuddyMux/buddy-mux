use std::num::NonZeroU64;

use crate::DomainError;

/// A one-based, monotonically increasing revision.
///
/// Revision values are domain concurrency tokens. They are deliberately
/// separate from timestamps and from event-sequence semantics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Revision(NonZeroU64);

impl Revision {
    pub const fn initial() -> Self {
        Self(NonZeroU64::MIN)
    }

    pub fn new(value: u64) -> Result<Self, DomainError> {
        NonZeroU64::new(value)
            .map(Self)
            .ok_or(DomainError::ZeroRevision)
    }

    pub const fn get(self) -> u64 {
        self.0.get()
    }

    pub fn next(self) -> Result<Self, DomainError> {
        let next = self
            .get()
            .checked_add(1)
            .ok_or(DomainError::RevisionOverflow)?;

        Self::new(next)
    }
}

impl Default for Revision {
    fn default() -> Self {
        Self::initial()
    }
}

#[cfg(test)]
mod tests {
    use super::Revision;
    use crate::DomainError;

    #[test]
    fn revisions_are_one_based() {
        assert_eq!(Revision::initial().get(), 1);
        assert_eq!(Revision::default().get(), 1);
        assert_eq!(Revision::new(0), Err(DomainError::ZeroRevision));
    }

    #[test]
    fn next_revision_is_monotonic() {
        let first = Revision::initial();
        let second = first.next().expect("revision should advance");
        let third = second.next().expect("revision should advance");

        assert_eq!((first.get(), second.get(), third.get()), (1, 2, 3));
        assert!(third > second);
    }

    #[test]
    fn revision_overflow_is_reported() {
        let maximum = Revision::new(u64::MAX).expect("u64::MAX is a valid revision");

        assert_eq!(maximum.next(), Err(DomainError::RevisionOverflow));
    }
}

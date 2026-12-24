# Migration

Migration work is separate from normal startup and normal application writes. Start with the [read-only legacy asset audit](CURRENT-STATE-ASSET-AUDIT.md). Any future old-database import must be an explicit, previewable and reversible Import Job; it must not modify the source database or client configuration during inspection.

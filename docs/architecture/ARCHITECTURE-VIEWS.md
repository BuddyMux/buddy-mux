# BuddyMux V3 — Architecture Views

> Status: **Engineering architecture view baseline — descriptive, non-normative.**
>
> Authority: Frozen Blueprint Baseline 1.2.2, Accepted ADRs, `AGENTS.md`.
> This document visualizes the approved target and the repository's verified implementation state. It records owner-confirmed IPC subject and aggregate-boundary decisions at a descriptive level only; it does not create wire contracts or supersede Blueprint / ADR text.
>
> **Reading rule:** diagrams marked *target* describe the approved architecture direction; they are not evidence that the corresponding feature or adapter is implemented. The implementation snapshot is recorded separately in §8.

## 1. Purpose and view model

This document uses a pragmatic 4+1 organization for stakeholder concerns, while choosing diagram types by the question being answered:

| View | Question | Diagram form |
|---|---|---|
| Logical | What are the major responsibilities and domain concepts? | C4 Container / component, domain relationship view |
| Development | How is the code divided and which way may dependencies point? | Workspace/module dependency |
| Process | How do commands, background work and Gateway requests collaborate? | Sequence and state diagrams |
| Physical | Which processes, stores and trust boundaries exist on a user's machine? | Deployment and data-flow views |
| Scenarios (+1) | How do important user goals cross the architecture? | Activity / sequence diagrams |

A diagram is a navigation aid, not an independent source of truth. If a diagram and a normative Blueprint / Accepted ADR disagree, the normative source wins and the discrepancy must be recorded.

## 2. System context — target

BuddyMux V3 is a local-first desktop control plane. It manages Sources, Credentials, model identity/access, routing policy and client integrations. AI client applications send inference requests to the local Gateway; the Gateway routes to upstream AI services.

```mermaid
flowchart LR
  USER[User] --> DESKTOP[BuddyMux Desktop]
  subgraph LOCAL["User's machine"]
    DESKTOP --> CONTROL[Control Plane]
    CONTROL --> DB[(Local SQLite)]
    CONTROL --> CLIENTCFG[Client configuration files]
    CLIENTAPP[AI client applications] -->|HTTP + local Gateway Key| GATEWAY[Local Gateway]
    GATEWAY --> RUNTIME[Runtime routing core]
    RUNTIME --> DB
    CONTROL --> ACTIVITY[Activity and diagnostics]
    GATEWAY --> ACTIVITY
  end
  RUNTIME -->|Provider protocol| UPSTREAM[Upstream AI services]
```

**Boundary notes**
- The desktop UI is not the Gateway request path.
- Gateway request handling must not depend on a Vue page being open.
- Client configuration files are accessed through Client Adapter / Sync use cases, not directly by the UI.
- SQLite contains sensitive local data, including credentials under the accepted personal-desktop decision. File permissions are not encryption.
- This context view does not imply remote Gateway, cloud sync, dynamic third-party plugins or a multi-process deployment.

## 3. C4 Container view — target

The following containers are logical runtime responsibilities. In the initial Preview, the desktop host, Control Plane and Gateway may share one application/process boundary; the separation is architectural, not a mandate for microservices or multiple processes.

```mermaid
flowchart TB
  subgraph APP["BuddyMux Desktop application (local modular monolith)"]
    UI["Vue + TypeScript UI"]
    HOST["Tauri Host / IPC facade"]
    APPCORE["Rust Application services"]
    DOMAIN["Rust Domain"]
    PORTS["Ports"]
    INFRA["Infrastructure adapters"]
    RUNTIME["Gateway Runtime / Data Plane"]
    OP["Operation Manager"]
    UI <--> HOST
    HOST <--> APPCORE
    APPCORE --> DOMAIN
    APPCORE --> PORTS
    APPCORE --> OP
    INFRA -.implements.-> PORTS
    APPCORE --> INFRA
    RUNTIME --> DOMAIN
    RUNTIME --> PORTS
  end
  SQLITE[(SQLite)]
  FILES[(Client config files)]
  PROVIDERS[Provider APIs]
  CLIENTS[AI client applications]
  CLIENTS -->|Local HTTP| RUNTIME
  INFRA --> SQLITE
  INFRA --> FILES
  RUNTIME -->|Provider HTTP / streaming| PROVIDERS
```

**Important distinctions**
- Tauri is the desktop host and IPC boundary, not the business layer.
- Application coordinates use cases and long-running work.
- Domain owns business invariants and must not depend on Tauri, SQLite, Vue, filesystem APIs or concrete HTTP libraries.
- Ports define inward-facing capabilities; Infrastructure implements them.
- Gateway Runtime is the Data Plane. It consumes validated runtime state and performs inference requests; it is not a second TypeScript business server.
- The exact crate-to-responsibility mapping is subject to the workspace dependency rules and implementation evidence; this diagram does not authorize new dependencies.

## 4. Development view — Rust workspace and dependency direction

Current workspace members (from root `Cargo.toml`):

- `apps/desktop/src-tauri`
- `crates/application`
- `crates/domain`
- `crates/infrastructure`
- `crates/ports`
- `crates/runtime`

Intended dependency direction:

```mermaid
flowchart TB
  TAURI["apps/desktop/src-tauri"]
  APP["crates/application"]
  DOMAIN["crates/domain"]
  PORTS["crates/ports"]
  INFRA["crates/infrastructure"]
  RUNTIME["crates/runtime"]
  TAURI --> APP
  APP --> DOMAIN
  APP --> PORTS
  INFRA --> PORTS
  INFRA --> DOMAIN
  RUNTIME --> DOMAIN
  RUNTIME --> PORTS
```

This is a **directional architecture rule**, not a claim that every edge is already present or that every crate currently contains production behavior. In particular:
- Domain remains inward and framework-independent.
- Infrastructure may depend inward on Domain / Ports to implement persistence, provider and client adapters.
- Application orchestrates use cases using Domain and Ports.
- Runtime owns Gateway Data Plane behavior and must not reach into Vue or Tauri UI state.
- The desktop host translates IPC into Application calls and maps results to wire DTOs; wire DTOs remain independent of internal Domain enums.

When code is added, dependency edges should be verified from Cargo manifests and enforced where practical by compile-time boundaries/tests.

## 5. Logical domain relationship view — target

This view is intentionally a relationship map, not a database ERD. It preserves distinctions that are important to the product model.

```mermaid
flowchart LR
  SOURCE[Source] --> CRED[Credential]
  SOURCE --> PM[Provider Model]
  CRED --> ACCESS[Credential Access]
  PM --> ACCESS
  PM --> BIND[Model Binding]
  BIND --> UM[Unified Model]
  UM --> POLICY[Route Policy]
  POLICY --> CAND[Route Candidate]
  CAND --> PM
  CAND --> CRED
  TARGET[Client Config Target] --> ASSIGN[Client Route Assignment]
  ASSIGN --> POLICY
  OP[Operation] -.tracks asynchronous work.-> SOURCE
  OP -.tracks asynchronous work.-> CRED
  OP -.tracks asynchronous work.-> TARGET
  TRACE[Gateway Request Trace] -.observes.-> POLICY
```

**Modeling constraints**
- Source, Credential, Provider Model, Unified Model, Model Binding and Credential Access are distinct concepts.
- Identical model IDs from different Sources are not automatically the same model.
- Discovery is not invocation verification. Access evidence is scoped to its Source / Credential dependencies and revisions.
- A Route Candidate binds the selected Provider Model and Credential to a Route Policy's Unified Model through the explicit binding/access rules.
- Client Route Assignment is persisted user intent; it is not the same thing as observed client configuration or last-applied state.
- Operation is the identity/lifecycle of asynchronous work. Gateway Request Trace is a record of a request, not an Operation by default.

The owner-confirmed event-subject decisions are recorded in `docs/engineering/IPC-CONTRACT-PREFLIGHT-MATRIX.md`: Catalog changes are split into ProviderModel, UnifiedModel and ModelBinding event subjects; Gateway request completion is GatewayRequest-scoped; Client sync completion is Operation-scoped. The accepted aggregate-boundary model keeps ProviderModel, UnifiedModel and ModelBinding distinct, while detailed aggregate-root, revision and transaction mechanics remain provisional. This relationship view remains non-normative.

## 6. Runtime interaction views

### 6.1 UI command to persisted state — target sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Vue UI
  participant IPC as Tauri IPC facade
  participant App as Application use case
  participant Domain as Domain
  participant Port as Repository Port
  participant Infra as Infrastructure adapter
  participant DB as SQLite

  User->>UI: Submit command
  UI->>IPC: Invoke command with wire DTO
  IPC->>App: Validate/translate request
  App->>Domain: Execute domain behavior
  Domain-->>App: Result / domain event
  App->>Port: Persist state
  Port->>Infra: Repository operation
  Infra->>DB: Transaction
  DB-->>Infra: Commit result
  Infra-->>App: Persisted result
  App-->>IPC: Application result
  IPC-->>UI: Wire response
  UI-->>User: Render authoritative result
```

This is a responsibility sequence, not a finalized IPC signature or transaction specification. Exact request DTOs, revision requirements, idempotency and event envelope details remain governed by Blueprint 05 / ADR-009 and their approved revisions. Do not infer that every command is synchronous or that every mutation emits the same event shape.

### 6.2 Control Plane to Gateway Runtime activation — target sequence

```mermaid
sequenceDiagram
  participant UI as Vue UI
  participant App as Application
  participant DB as SQLite
  participant Pub as Runtime publisher
  participant GW as Gateway Runtime

  UI->>App: Save desired configuration
  App->>DB: Validate and commit desired revision
  DB-->>App: Commit successful
  alt Gateway running and activation succeeds
    App->>Pub: Build candidate runtime snapshot
    Pub->>GW: Atomically activate snapshot
    GW-->>Pub: Activation successful with new revision
    Pub->>DB: Record new active and last-good revision
  else Gateway running and activation fails
    App->>Pub: Build candidate runtime snapshot
    Pub->>GW: Attempt atomic activation
    GW-->>Pub: Activation failed and old snapshot remains active
    Pub->>DB: Preserve previous active and last-good revisions
  else Gateway stopped
    App-->>UI: Saved and not active until explicit start
  end
  App-->>UI: Return desired, active and last-good state
```

Desired configuration, Active runtime revision, Last-good revision and Desired Gateway State are separate facts. “Saved” must not be presented as “active”. The Credential Revocation Gate takes precedence over an older runtime snapshot.


### 6.3 Operation lifecycle — domain state view

```mermaid
flowchart TD
  START([Operation created]) --> QUEUED[queued]
  QUEUED -->|worker starts| RUNNING[running]
  QUEUED -->|cancel before execution| CANCELLED[cancelled]
  RUNNING -->|cancellation requested| CANCELLING[cancelling]
  RUNNING -->|work completes| SUCCEEDED[succeeded]
  RUNNING -->|work fails| FAILED[failed]
  RUNNING -->|external side effect uncertain| RECONCILE[needs reconciliation]
  CANCELLING -->|work wins race| SUCCEEDED
  CANCELLING -->|failure wins race| FAILED
  CANCELLING -->|cancellation observed| CANCELLED
  CANCELLING -->|external side effect uncertain| RECONCILE
  SUCCEEDED --> FINISH([Terminal])
  FAILED --> FINISH
  CANCELLED --> FINISH
  RECONCILE --> FINISH
```

Cancellation is cooperative and is not a rollback guarantee. An uncertain external side effect requires reconciliation. The internal Domain state machine and public IPC OperationStatus are separate types; the public wire state must follow the approved contract decision, not a direct Rust enum export.


## 7. Physical / security view — local Preview target

```mermaid
flowchart TB
  subgraph MACHINE["User-controlled local machine"]
    subgraph TRUST["BuddyMux application trust boundary"]
      UI[Vue UI]
      TAURI[Tauri Host]
      RUST[Rust Application / Domain / Runtime]
      DB[(SQLite database)]
      BACKUP[(Database backups)]
    end
    subgraph CLIENTBOUNDARY["External local client applications"]
      CLIENT[WorkBuddy / CodeBuddy / other supported clients]
      CONFIG[Client configuration files]
    end
  end
  UI <-->|Tauri IPC| TAURI
  TAURI <--> RUST
  RUST <--> DB
  DB -.sensitive backup.-> BACKUP
  RUST <-->|Local Gateway HTTP + local key| CLIENT
  RUST <-->|Preview / backup / atomic write / verify| CONFIG
  RUST <-->|TLS provider protocol| CLOUD[Upstream AI provider]
```

Security and data-flow rules:
- Upstream Provider Secrets and the Local Gateway Key are different credentials with different purposes.
- Secrets must not appear in ordinary DTOs, serializable runtime snapshots, events, logs, diagnostics or exports.
- Local SQLite and backups are sensitive. The accepted personal-desktop decision is SQLite-backed credential storage; do not silently substitute Keychain / OS Secure Store.
- Client config writes must use Preview → Confirm → Backup → Atomic Write → Verify → Receipt / Journal, with fingerprint checks and protected Restore.
- The local Gateway is an HTTP trust boundary even when it binds only to loopback; authentication and request validation remain required.
- No claim of encryption-at-rest follows from file permissions alone.

## 8. Verified implementation snapshot

Based on the repository's current `main` files inspected for this document:

| Area | Verified state |
|---|---|
| Rust workspace | Root Cargo workspace exists with desktop host and five Rust crates listed above. |
| Desktop | Initial Tauri Host and Vue desktop shell are present per README / Engineering Guide. |
| Domain | Initial pure Domain Kernel includes EntityId, checked Revision and Operation lifecycle; see `docs/engineering/DOMAIN-KERNEL.md`. |
| Application / Ports / Infrastructure / Runtime | Workspace crates exist as foundation skeletons; do not infer production use cases, persistence adapters or Gateway behavior from crate existence. |
| Production IPC | No production IPC contract/handler implementation is claimed by this view. ADR-009 spike is representative only; production tool selection remains Deferred. |
| Provider / Client behavior | No implemented real Source, Credential, Routing, Gateway, SQLite or client-adapter behavior is claimed by the README's current implementation status. |
| CI / packaging | Foundation checks have passed as recorded by the Engineering Guide; package smoke / signing claims must be checked against their own current workflow evidence. |

This snapshot is a point-in-time engineering note. Update it only from repository evidence; do not convert planned components into “implemented” status.

## 9. Planned scenario diagrams

The following views are intentionally deferred until the corresponding contracts and implementation slices are ready:

1. First Source / Credential authorization and connection test.
2. Model discovery → access evidence → explicit normalization / binding.
3. Route Policy validation → first-use consent → publish / activation.
4. Gateway request: local authentication → model resolution → revocation gate → provider invocation → streaming / trace.
5. Client detection → Config Target confirmation → assignment → Preview → Confirm → Backup → Atomic Write → Verify → Receipt / Journal.
6. Interrupted client sync / restore and reconciliation.
7. Provider / client adapter capability and error mapping.

These should be added as scenario-specific sequence/activity diagrams, not compressed into one omnibus flowchart.

## 10. Change control

- This document is non-normative and may explain owner-confirmed decisions; it must not turn provisional aggregate mechanics, event payloads or delivery details into normative requirements.
- Do not use this document to revise Frozen Blueprint 1.2.2, ADR-009, ADR-010 or production contracts implicitly.
- If an implementation reveals a normative gap or conflict, stop at the boundary, record evidence and propose a scoped Design Change Proposal / ADR revision.
- Keep diagrams and prose traceable to the source sections they visualize.

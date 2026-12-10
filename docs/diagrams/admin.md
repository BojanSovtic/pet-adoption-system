# Administration

How the first admin is created and how every admin change, including a report decision, is checked and recorded in the audit log. The endpoint list, the rules and the audit chain's limits are in [architecture.md §5b](../architecture.md#5b-administration) and [requirements.md "Administration"](../requirements.md#administration).

Back to the [diagram index](README.md).

## An audited admin change

- **Kind:** Implementation
- **Question:** How does the first admin get the role, and what happens when an admin changes a role, suspends a user, hides a listing or decides a report?
- **Code:** [admin.routes.ts](../../apps/api/src/features/admin/admin.routes.ts), [user-role.service.ts](../../apps/api/src/features/admin/user-role.service.ts), [pet-moderation.service.ts](../../apps/api/src/features/admin/pet-moderation.service.ts), [report-review.service.ts](../../apps/api/src/features/admin/report-review.service.ts), [admin-audit.service.ts](../../apps/api/src/features/admin/admin-audit.service.ts) (`runAudited`), [admin-role.ts](../../apps/api/src/scripts/admin/admin-role.ts) (`admin:grant` / `admin:revoke`)
- **Rules:** [architecture.md §5b](../architecture.md#5b-administration), [requirements.md "Administration"](../requirements.md#administration)
- **Checked:** 2026-12-10, `bcdcc56`

```mermaid
sequenceDiagram
  accTitle: An audited admin change
  accDescr: The first admin is created by an operator with the admin grant command, which uses the same role service. Later, an admin's change passes requireAdmin, the rate limit and validation. One transaction locks (role and suspension changes, listings; report decisions take no lock), re-checks the admin, applies the rules, makes the change and appends the audit entry. A change the rules refuse is rolled back and then recorded as denied.

  autonumber
  actor Op as Operator
  actor A as Admin
  participant CLI as pnpm admin:grant
  participant API as /api/admin routes
  participant S as runAudited<br/>+ service
  participant DB as MongoDB

  Note over Op,CLI: First admin: the person registers,<br/>then the operator runs the command
  Op->>CLI: admin:grant <email>,<br/>then again with --yes
  CLI->>S: changeUserRole<br/>(source cli, no actor)

  Note over A,API: Later: Users, Pets and Reports pages,<br/>confirmation dialog, optional reason or note
  A->>API: role, suspend, reinstate, hide,<br/>restore, resolve or dismiss
  API->>API: requireAdmin,<br/>rate limit, validateBody
  API->>S: target from the URL,<br/>actor from the session
  rect rgba(128, 128, 128, 0.12)
    Note over S,DB: one transaction
    S->>DB: write the role-change guard<br/>(listings: lock the pet; reports: none)
    S->>DB: actor still an active admin?<br/>else 403 ADMIN_REQUIRED
    S->>DB: check the rules
    S->>DB: apply the change,<br/>append the audit entry
  end
  alt a rule refused it (AppError)
    DB-->>S: abort: nothing kept
    S->>DB: new transaction:<br/>audit entry, outcome denied
    S-->>API: 403, 404 or 409 { code }
  else committed
    S-->>API: 200 user, pet or report
  end
```

- **The command uses the same rules** as the admin area (`changeUserRole`; the last admin keeps the role). It connects to MongoDB directly; no HTTP route can create the first admin.
- **A change and its audit entry commit together,** so no change exists without its record. A refused change is rolled back, then recorded as `denied` in its own transaction; if that recording fails, it is logged and the client still gets the original error. A no-op (nothing to change) records nothing.
- **Why the guard document:** each transaction alone would still see another admin, so two admins demoting each other at the same moment could leave none. Writing the same document first makes such changes run one at a time.
- **Rate limits** are per admin account: 300 reads and 30 changes per 15 minutes (429 `RATE_LIMITED`), in process memory.
- **Report decisions** (`report.resolved`, `report.dismissed`) need no lock: the update matches only a report that is still open, so of two admins deciding at the same moment one gets 409 `REPORT_ALREADY_CLOSED`. The rules are an active admin and no report about themselves or their own listing (403 `CANNOT_REVIEW_OWN_REPORT`, recorded as denied). The entry names the reported member and listing and stores the report's id and type in `metadata`; the reporter's comment and the admin's note stay on the report only.
- **Admin list views** (`users.viewed`, `pets.viewed`, `applications.viewed`, `reports.viewed`) are also audited; applications stay read-only for admins.

# Data model

The MongoDB collections and how they reference each other, in four parts. These diagrams show identifiers, references, statuses and unique indexes only; the Mongoose schemas (`*.model.ts`) are the source of truth for every field, default and limit. The rules about the data are in [architecture.md §4](../architecture.md#4-data-model).

Back to the [diagram index](README.md).

Notation: `PK` is the document id, `FK` a reference to another collection's `_id`, `UK` a unique index on that one field. Indexes over several fields are listed under each diagram.

## Core adoption: users, pets, applications, ratings

- **Kind:** Implementation
- **Question:** How do users, pets, adoption applications and ratings refer to each other?
- **Code:** [user.model.ts](../../apps/api/src/features/users/user.model.ts), [pet.model.ts](../../apps/api/src/features/pets/pet.model.ts), [application.model.ts](../../apps/api/src/features/applications/application.model.ts), [rating.model.ts](../../apps/api/src/features/ratings/rating.model.ts)
- **Rules:** [requirements.md "Adoption applications"](../requirements.md#adoption-applications), [requirements.md "Ratings"](../requirements.md#ratings)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
erDiagram
  accTitle: Core adoption data
  accDescr: A user owns pets and submits applications. A pet receives applications. Each application records the pet's owner as petOwner. An accepted application can be rated once by each of its two parties. A rating references its application, the rater and the ratee.

  USER {
    ObjectId _id PK
    string email UK
    string role "user | admin"
    date suspendedAt "null = active"
    date emailVerifiedAt "null = unconfirmed"
  }
  PET {
    ObjectId _id PK
    ObjectId owner FK
    string status "available | pending | adopted"
    date hiddenAt "set by an admin"
    array images "0 to 5 storage keys"
  }
  ADOPTION_APPLICATION {
    ObjectId _id PK
    ObjectId pet FK
    ObjectId applicant FK
    ObjectId petOwner FK "copy of pet.owner"
    string status "pending | accepted | rejected | withdrawn"
  }
  RATING {
    ObjectId _id PK
    ObjectId application FK "accepted"
    ObjectId rater FK "from the session"
    ObjectId ratee FK "the other party"
    ObjectId pet FK "copy, never sent"
    string raterRole "owner | adopter"
    number score "1 to 5"
  }

  USER ||--o{ PET : "owns"
  USER ||--o{ ADOPTION_APPLICATION : "applies (applicant)"
  USER ||--o{ ADOPTION_APPLICATION : "receives (petOwner)"
  PET ||--o{ ADOPTION_APPLICATION : "receives"
  ADOPTION_APPLICATION ||--o{ RATING : "is rated in, at most 2"
  USER ||--o{ RATING : "gives (rater)"
  USER ||--o{ RATING : "receives (ratee)"
```

| Collection             | Unique index                                                       | What it guarantees                                                                         |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `adoptionapplications` | `{ pet, applicant }` where status is pending, accepted or rejected | One application per user and pet; a withdrawn one can be replaced                          |
| `adoptionapplications` | `{ pet }` where status is accepted                                 | At most one accepted application per pet                                                   |
| `ratings`              | `{ application, rater }`                                           | One rating per party and application, also under concurrent requests (409 `ALREADY_RATED`) |

- **`petOwner` is a copy** of the pet's owner, made when the application is submitted; pets never change owner, so it can't go stale. It lets the owner's application list use one collection.
- **A rating's ratee** is the application's other party: the adopter when the owner rates, the owner when the adopter rates. Profile averages are computed on every read; nothing is stored on the user.
- **The pet status follows from its applications;** see [adoption.md](adoption.md#pet-states). `hiddenAt` is separate from the status.

## Messaging and notifications

- **Kind:** Implementation
- **Question:** How are conversations, messages and notifications linked to users, pets and applications?
- **Code:** [conversation.model.ts](../../apps/api/src/features/conversations/conversation.model.ts) (conversations and messages), [notification.model.ts](../../apps/api/src/features/notifications/notification.model.ts)
- **Rules:** [requirements.md "Messaging"](../requirements.md#messaging), [requirements.md "Notifications"](../requirements.md#notifications)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
erDiagram
  accTitle: Messaging and notification data
  accDescr: A conversation is about one pet between its owner and one adopter, and contains messages. A notification goes to one recipient about one pet. A message notification references its conversation and an application notification references its application.

  USER {
    ObjectId _id PK
  }
  PET {
    ObjectId _id PK
  }
  ADOPTION_APPLICATION {
    ObjectId _id PK
  }
  CONVERSATION {
    ObjectId _id PK
    ObjectId pet FK
    ObjectId adopter FK "started it"
    ObjectId petOwner FK "copy of pet.owner"
    object lastMessage "preview"
  }
  MESSAGE {
    ObjectId _id PK "paging cursor"
    ObjectId conversation FK
    ObjectId sender FK
  }
  NOTIFICATION {
    ObjectId _id PK
    ObjectId recipient FK
    ObjectId actor FK "who caused it"
    ObjectId pet FK
    string type "one of 4, see below"
    ObjectId conversation FK "message only"
    ObjectId application FK "application types"
    boolean read
  }

  PET ||--o{ CONVERSATION : "is discussed in"
  USER ||--o{ CONVERSATION : "adopter or petOwner"
  CONVERSATION ||--o{ MESSAGE : "contains"
  USER ||--o{ MESSAGE : "sends"
  USER ||--o{ NOTIFICATION : "receives (recipient)"
  PET ||--o{ NOTIFICATION : "is about"
  ADOPTION_APPLICATION |o--o{ NOTIFICATION : "application types"
  CONVERSATION |o--o{ NOTIFICATION : "message type"
```

| Collection      | Unique index                                                   | What it guarantees                                                                    |
| --------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `conversations` | `{ pet, adopter }`                                             | One conversation per pet and interested user; contacting the owner again continues it |
| `notifications` | `{ conversation, recipient }` where type is message and unread | One unread message notification per conversation; further messages move it forward    |
| `notifications` | `{ application, type }` where `application` exists             | Each application event is notified once                                               |

- **Notification types:** `message`, `applicationReceived`, `applicationAccepted` and `applicationRejected` ([messaging.md](messaging.md#where-notifications-come-from)).
- **The `actor`** (who caused a notification) also references a user; its line is left out of the diagram to keep it readable.
- **No message ids in notifications:** a message notification points to the conversation, which the web app opens.

## Reports

- **Kind:** Implementation
- **Question:** What does a report point to, and what keeps members from filing the same report twice?
- **Code:** [report.model.ts](../../apps/api/src/features/reports/report.model.ts), [report.service.ts](../../apps/api/src/features/reports/report.service.ts), [report-review.service.ts](../../apps/api/src/features/admin/report-review.service.ts)
- **Rules:** [requirements.md "Reports"](../requirements.md#reports), [architecture.md §4](../architecture.md#4-data-model) ("Reports") and [§5b](../architecture.md#5b-administration)
- **Checked:** 2026-12-10, `bcdcc56`

```mermaid
erDiagram
  accTitle: Report data
  accDescr: A member files a report about another member or about a pet listing. A report always references the reported member as targetUser, which for a listing is the pet's owner, and references the pet for listing reports. An admin who resolves or dismisses it is recorded as closedBy.

  USER {
    ObjectId _id PK
  }
  PET {
    ObjectId _id PK
  }
  REPORT {
    ObjectId _id PK
    string targetType "user | pet"
    ObjectId reporter FK "from the session"
    ObjectId targetUser FK "member, or the pet's owner"
    ObjectId targetPet FK "pet reports only"
    string reason "fixed list"
    string status "open | resolved | dismissed"
    ObjectId closedBy FK "the deciding admin"
  }

  USER ||--o{ REPORT : "files (reporter)"
  USER ||--o{ REPORT : "is reported (targetUser)"
  PET |o--o{ REPORT : "is reported (targetPet)"
  USER |o--o{ REPORT : "decides (closedBy)"
```

| Collection | Unique index                                                  | What it guarantees                                                                                            |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `reports`  | `{ reporter, targetUser }` where type is user and status open | One open report per member and reported member, also under concurrent requests (409 `ALREADY_REPORTED`)       |
| `reports`  | `{ reporter, targetPet }` where type is pet and status open   | One open report per member and listing; once a report is decided, the same member can report the target again |

- **`targetUser` is set on both kinds:** for a listing it is the pet's owner when the report was filed (pets never change owner). It is what the self-report check, the conflict-of-interest check (an admin can't decide a report about themselves) and account deletion use.
- **Closed is final:** `resolved` and `dismissed` never change back, and the decision is written only while the report is still `open`.
- **Left out of the diagram:** the reporter's `comment`, the admin's `adminNote` and `closedAt`, and the non-unique indexes for the admin queue (`{ status, createdAt, _id }`) and for deleting by `reporter`, `targetUser` or `targetPet`.
- **Deleting:** a pet's reports are deleted with the pet; the audit entry of a decided report keeps its id in `metadata` (next section).

## Accounts, sessions and the audit log

- **Kind:** Implementation
- **Question:** Where are sessions, confirmation tokens and the admin audit log stored, and what do they point to?
- **Code:** [email-verification-token.model.ts](../../apps/api/src/features/auth/email-verification-token.model.ts), [session.ts](../../apps/api/src/features/auth/session.ts) (`connect-mongo`), [admin-audit.model.ts](../../apps/api/src/features/admin/admin-audit.model.ts) (audit entries, chain head, role-change guard)
- **Rules:** [architecture.md §3a](../architecture.md#3a-register--login), [§5b](../architecture.md#5b-administration)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
erDiagram
  accTitle: Accounts, sessions and audit data
  accDescr: A user has at most one email confirmation token and any number of sessions. Admin audit entries reference the acting admin and the affected user or pet.

  USER {
    ObjectId _id PK
  }
  PET {
    ObjectId _id PK
  }
  SESSION {
    string _id PK "in the sid cookie"
    string session "includes userId"
    date expires "TTL index"
  }
  EMAIL_VERIFICATION_TOKEN {
    ObjectId _id PK
    ObjectId user FK, UK
    string tokenHash UK "SHA-256"
    date expiresAt "24 hours"
  }
  ADMIN_AUDIT {
    ObjectId _id PK
    number seq UK "chain position"
    string action
    string outcome "succeeded | denied"
    ObjectId actor FK "none for the CLI"
    ObjectId targetUser FK
    ObjectId targetPet FK
    string hash "and prevHash"
  }

  USER ||--o| EMAIL_VERIFICATION_TOKEN : "confirms with"
  USER ||--o{ SESSION : "userId, a string"
  USER ||--o{ ADMIN_AUDIT : "actor, targetUser"
  PET ||--o{ ADMIN_AUDIT : "targetPet"
```

- **Sessions** are managed by `connect-mongo` (collection `sessions`, no Mongoose model). The session stores the user id as a string, not a reference.
- **The chain head** (`auditchainheads`, one document `admin-audit`) holds the last entry's `seq` and `hash`. It is not a reference: every append updates it in the same transaction, and `pnpm audit:verify` checks that it matches the last entry.
- **Left out of the diagram:** the audit entry's `source` (`admin-ui` or `cli`) and `metadata` (for a report decision: the report's id and type, never its comment or note), and the `rolechangeguards` collection: one document (`user-roles`) with no references, which every role or suspension change writes first, so such changes run one at a time ([admin.md](admin.md)).
- **One line for two references:** `actor` (the acting admin) and `targetUser` (the affected user) both point to users.

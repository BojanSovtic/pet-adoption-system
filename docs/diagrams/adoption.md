# Adoption workflow

The journey from finding a pet to rating each other, the two state machines behind it, and what an owner's decision changes. The business rules are in [requirements.md "Adoption applications"](../requirements.md#adoption-applications); the implementation notes in [architecture.md §5](../architecture.md#5-adoption-workflow).

Back to the [diagram index](README.md).

## Adoption overview

- **Kind:** Overview. It names the feature that owns each step and leaves out checks, errors and transactions, which the diagrams below and in [messaging.md](messaging.md) show.
- **Question:** What happens from finding a pet to rating each other, and which feature handles each step?
- **Code:** the API feature folders [pets](../../apps/api/src/features/pets), [applications](../../apps/api/src/features/applications), [conversations](../../apps/api/src/features/conversations), [notifications](../../apps/api/src/features/notifications), [ratings](../../apps/api/src/features/ratings)
- **Rules:** [requirements.md "Adoption applications"](../requirements.md#adoption-applications), ["Messaging"](../requirements.md#messaging), ["Notifications"](../requirements.md#notifications), ["Ratings"](../requirements.md#ratings)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Adoption overview
  accDescr: A user finds a pet and applies, which makes an available pet pending and notifies the owner. The two can message each other at any time. The owner accepts or rejects, or the applicant withdraws. Accepting adopts the pet, rejects the other pending applications and notifies the applicants. After an accepted application, each side may rate the other once.

  find["Find a pet<br/>pets: list, filters, compare"]
  apply["Apply with a message<br/>applications"]
  pending["Pet becomes pending,<br/>owner notified<br/>pets, notifications"]
  talk["Message each other, optional<br/>conversations, notifications"]
  decide{"Owner decides,<br/>or applicant withdraws<br/>applications"}
  accepted["Accepted: pet adopted,<br/>other pending ones rejected<br/>applications, pets"]
  rejected["Rejected with a reason,<br/>or withdrawn<br/>applications"]
  notified["Applicants notified<br/>notifications"]
  rate["Both sides may rate<br/>each other once, optional<br/>ratings"]

  find --> apply --> pending --> decide
  find -.-> talk
  pending -.-> talk
  decide -- "accept" --> accepted
  decide -- "reject or withdraw" --> rejected
  accepted --> rate
  accepted --> notified
  rejected -- "reject only" --> notified
```

- **Messaging is independent of applications:** a conversation can start before, during or after applying, and doesn't change any status. Dashed arrows mark it as optional.
- **Ratings don't complete anything:** the adoption is finished when the application is accepted. Rating is optional and only possible afterwards ([Ratings after an adoption](#ratings-after-an-adoption)).
- **When the last pending application is rejected or withdrawn,** the pet becomes available again.

## Application states

- **Kind:** Implementation
- **Question:** Which statuses can an application have, and who moves it between them?
- **Code:** [adoption-application.model.ts](../../packages/shared/models/src/lib/adoption-application.model.ts) (`APPLICATION_TRANSITIONS`, shared by the API and the web app)
- **Rules:** [requirements.md "Application statuses"](../requirements.md#application-statuses)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
stateDiagram-v2
  accTitle: Application states
  accDescr: An application starts pending. The pet owner accepts or rejects it, the system rejects it when another application for the same pet is accepted, and the applicant can withdraw it. Accepted, rejected and withdrawn are final.

  [*] --> pending : submit (signed-in user, not the owner)
  pending --> accepted : accept (pet owner)
  pending --> rejected : reject with a reason (pet owner)
  pending --> rejected : autoReject (system, another one accepted)
  pending --> withdrawn : withdraw (applicant)
  accepted --> [*]
  rejected --> [*]
  withdrawn --> [*]
```

## Pet states

- **Kind:** Implementation
- **Question:** How does a pet's adoption status follow from its applications?
- **Code:** [adoption-application.model.ts](../../packages/shared/models/src/lib/adoption-application.model.ts) (`PET_STATUS_TRANSITIONS`), [pet.service.ts](../../apps/api/src/features/pets/pet.service.ts) (`transitionPetStatus`)
- **Rules:** [requirements.md "Pet adoption status"](../requirements.md#pet-adoption-status)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
stateDiagram-v2
  accTitle: Pet states
  accDescr: A new pet is available. Its first pending application makes it pending. When the last pending application is rejected or withdrawn it becomes available again. When an application is accepted it becomes adopted, which is final.

  [*] --> available : pet created
  available --> pending : first pending application
  pending --> available : last pending application rejected or withdrawn
  pending --> adopted : an application is accepted
  adopted --> [*]
```

- **Hiding a listing is separate from this status.** An admin sets `hiddenAt` (moderation); the status doesn't change, existing applications continue, and only new applications are refused. See [admin.md](admin.md).
- **Adopted pets are read-only:** details and photos can't change, and the pet can't be deleted.
- The pet's status changes only inside the application transactions below, through `transitionPetStatus`, which refuses any change this machine doesn't allow.

## Accepting an application

- **Kind:** Implementation
- **Question:** What happens when an owner accepts, and what happens to the other applications for the same pet?
- **Code:** [application.service.ts](../../apps/api/src/features/applications/application.service.ts) (`transitionApplication`), [pet.service.ts](../../apps/api/src/features/pets/pet.service.ts) (`lockPet`, `transitionPetStatus`), [notification.service.ts](../../apps/api/src/features/notifications/notification.service.ts) (`notifyApplicationEvents`)
- **Rules:** [requirements.md "Reviewing and deciding"](../requirements.md#reviewing-and-deciding), [architecture.md §5](../architecture.md#5-adoption-workflow)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Accepting an application
  accDescr: The service first checks that the caller is the pet's owner. Then one transaction locks the pet, checks the pet and application statuses and the applicant's suspension, accepts the application, rejects the other pending ones, marks the pet adopted and writes the notifications. Any failure rolls everything back.

  autonumber
  actor O as Pet owner
  participant C as application.controller
  participant S as application.service
  participant N as notification.service
  participant DB as MongoDB

  O->>C: POST /api/applications<br/>/:id/accept
  C->>S: transitionApplication
  S->>DB: load the application<br/>(outside the transaction)
  alt caller is neither party
    S-->>O: 404 APPLICATION_NOT_FOUND
  else caller is the applicant
    S-->>O: 403 NOT_PET_OWNER
  else caller is the owner
    rect rgba(128, 128, 128, 0.12)
      Note over S,DB: one transaction
      S->>DB: lockPet: write the pet first
      S->>DB: check: pet pending,<br/>application still pending,<br/>applicant not suspended
      S->>DB: application to accepted<br/>(conditional update)
      S->>DB: other pending applications<br/>to rejected
      S->>DB: pet to adopted<br/>(transitionPetStatus)
      S->>N: notifyApplicationEvents
      N->>DB: accepted to the applicant,<br/>rejected to the others
    end
    alt a check failed or a write was refused
      DB-->>S: abort: nothing is kept
      S-->>O: 409 PET_NOT_AVAILABLE,<br/>INVALID_STATUS_TRANSITION<br/>or APPLICANT_SUSPENDED
    else commit
      C->>S: getApplicationView
      C-->>O: 200 application,<br/>including ratedByMe
    end
  end
```

- **Concurrency:** `lockPet` writes the pet before anything is read, so two simultaneous decisions on the same pet conflict; MongoDB retries the losing transaction, which then sees the committed result and fails its checks (409).
- **Last guarantee:** the unique index "one accepted application per pet" ([data-model.md](data-model.md#core-adoption-users-pets-applications-ratings)). If it ever fires, the duplicate key becomes 409 `PET_NOT_AVAILABLE`.
- **Notifications are part of the transaction,** so a rolled-back decision leaves none.

### Reject, withdraw and submit

These follow the same pattern (lock the pet, check, write, adjust the pet status, notify, all in one transaction), so they need no diagram of their own:

| Action                                                   | Who                                   | Changes                                                                                    | Notification                           | Refused with                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Submit: `POST /api/pets/:petId/applications { message }` | Signed-in user with a confirmed email | New pending application; an available pet becomes pending                                  | `applicationReceived` to the owner     | 404 `PET_NOT_FOUND` (missing or hidden), 403 `CANNOT_APPLY_TO_OWN_PET`, 409 `PET_NOT_AVAILABLE`, 409 `ALREADY_APPLIED` (unique index) |
| Reject: `POST /api/applications/:id/reject { reason }`   | Pet owner                             | Pending to rejected, with the reason; the pet becomes available if nothing else is pending | `applicationRejected` to the applicant | 403 `NOT_PET_OWNER`, 409 `INVALID_STATUS_TRANSITION`                                                                                  |
| Withdraw: `POST /api/applications/:id/withdraw`          | Applicant                             | Pending to withdrawn; the pet becomes available if nothing else is pending                 | none                                   | 403 `NOT_APPLICANT`, 409 `INVALID_STATUS_TRANSITION`                                                                                  |

## Ratings after an adoption

- **Kind:** Implementation (prose; the rating request is a single insert, so a diagram adds nothing)
- **Code:** [rating.service.ts](../../apps/api/src/features/ratings/rating.service.ts), [rating.routes.ts](../../apps/api/src/features/ratings/rating.routes.ts), [application-rating.tsx](../../apps/web/src/features/applications/components/application-rating.tsx), [profile-ratings.tsx](../../apps/web/src/features/users/components/profile-ratings.tsx)
- **Rules:** [requirements.md "Ratings"](../requirements.md#ratings)
- **Checked:** 2026-12-08, `9c72253`

- **When:** once an application is accepted, its owner and its adopter may each rate the other once for that application, from the Applications page. Nothing waits for a rating, and nothing happens if nobody rates.
- **The request:** `POST /api/applications/:id/rating { score, comment? }` (confirmed email required). `createRating` loads the application: a caller who isn't one of its two parties gets 404 `APPLICATION_NOT_FOUND`, an application that isn't accepted 409 `RATING_NOT_ALLOWED`. The rating is inserted without a transaction, because an accepted application never changes again; the unique index `{ application, rater }` turns a second rating into 409 `ALREADY_RATED`.
- **Where it shows:** on the rated member's profile (signed-in users only), as an average with a count and a paginated list. The pet is never shown. Ratings can't be edited or deleted in the app, and no notification is sent.
- **Data:** see [data-model.md "Core adoption"](data-model.md#core-adoption-users-pets-applications-ratings).

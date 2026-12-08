# Messaging and notifications

How a message is sent and how the recipient learns about it. The rules are in [requirements.md "Messaging"](../requirements.md#messaging) and ["Notifications"](../requirements.md#notifications); the implementation notes in [architecture.md §4](../architecture.md#4-data-model) ("Conversations", "Notifications").

Back to the [diagram index](README.md).

## Replying in a conversation

- **Kind:** Implementation
- **Question:** What happens when someone sends a message, and how is the recipient notified?
- **Code:** [conversation.routes.ts](../../apps/api/src/features/conversations/conversation.routes.ts), [conversation.service.ts](../../apps/api/src/features/conversations/conversation.service.ts) (`sendReply`), [notification.service.ts](../../apps/api/src/features/notifications/notification.service.ts), [features/notifications](../../apps/web/src/features/notifications) (web)
- **Rules:** [requirements.md "Messaging"](../requirements.md#messaging), ["Notifications"](../requirements.md#notifications)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Replying in a conversation
  accDescr: After the route guards, one transaction updates the conversation only if the sender is a participant, checks the unanswered-message limit when the sender also wrote the previous message, inserts the message, marks the sender's own notification read and upserts the recipient's notification. The recipient's notification bell fetches notifications. Nothing is pushed.

  autonumber
  actor S as Sender
  participant R as conversation.routes
  participant CS as conversation.service
  participant NS as notification.service
  participant DB as MongoDB
  actor P as Recipient

  S->>R: POST /api/conversations<br/>/:id/messages
  Note over R: requireAuth, rate limit,<br/>requireVerifiedEmail,<br/>validateBody
  R->>CS: sendReply(id, sender, body)
  rect rgba(128, 128, 128, 0.12)
    Note over CS,DB: one transaction
    CS->>DB: set lastMessage where the<br/>sender is a participant
    alt not a participant, or no such id
      CS-->>S: 404 CONVERSATION_NOT_FOUND
    else matched (locks the conversation)
      opt sender wrote the previous message
        CS->>DB: lockUser(sender),<br/>count unanswered messages
        CS-->>S: 409 UNANSWERED_MESSAGES_LIMIT<br/>if 5 already wait
      end
      CS->>DB: insert the message
      CS->>NS: markConversationRead<br/>for the sender
      CS->>NS: notifyMessage<br/>for the recipient
      NS->>DB: upsert one unread<br/>notification
    end
  end
  CS-->>S: 201 message,<br/>or nothing kept on failure
  P->>P: the bell fetches<br/>GET /api/notifications
```

- **No push:** the web app fetches `GET /api/notifications` (the newest 20 plus the unread count) with a 30-second stale time, on window focus, on navigation and when the panel opens.
- **One unread notification per conversation:** further messages update it and move it forward instead of adding more (a unique partial index, see [data-model.md](data-model.md#messaging-and-notifications)).
- **Starting a conversation** (`POST /api/pets/:petId/conversations`, `sendMessageAboutPet`) works the same way, except that it first locks the pet and applies the pet rules: missing or hidden pet 404, own pet 403 `CANNOT_MESSAGE_OWN_PET`, adopted pet 409 `PET_NOT_AVAILABLE` for a new conversation. An existing conversation for the same pet and user is continued.

## Where notifications come from

Notifications are always written by another feature's service, inside the transaction of the change they report, so a refused or rolled-back change leaves none.

| Type                  | Written when                                          | Recipient             | Written by                                                                       |
| --------------------- | ----------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------- |
| `message`             | A message is sent (start or reply)                    | The other participant | `conversation.service.ts` (above)                                                |
| `applicationReceived` | An application is submitted                           | The pet's owner       | `application.service.ts` ([adoption.md](adoption.md#reject-withdraw-and-submit)) |
| `applicationAccepted` | The owner accepts                                     | The applicant         | `application.service.ts` ([adoption.md](adoption.md#accepting-an-application))   |
| `applicationRejected` | The owner rejects, or another application is accepted | The applicant         | `application.service.ts`                                                         |

Withdrawing and rating send no notification, and nothing is sent by email.

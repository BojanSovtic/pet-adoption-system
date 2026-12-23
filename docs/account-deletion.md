# Handling an account deletion request (manual procedure)

The app has no account deletion ([requirements.md](requirements.md) "Known limitations"). The privacy notice (`/privacy`, texts in `apps/web/src/i18n/locales/*/privacy.json`) tells users to email the operator. This page is how the operator handles such a request by hand. It is a procedure, not a tool: nothing here runs automatically, and every step that writes is the operator's decision.

**No retention period is defined** for accounts, applications, messages, audit entries or backups. Where this page says "kept", it means "kept until someone decides otherwise", not a policy.

What the privacy notice promises (keep both in step): deleting an account removes the account, the user's pets with their photos, the user's applications, the conversations they took part in (including the other member's messages), their notifications, the ratings they gave and received, and the reports they filed, the reports about them and the reports about their pets; applications other members made for the user's pets go with the pets; audit entries stay but are no longer linked to the name or email (an admin's written reason may still describe the account), and the entry for a decided report keeps the report's id; for a former admin, the reports they decided and their notes stay, and the account record may be kept pseudonymised (option B); existing backups keep their copies.

## 1. Identify and verify the request

1. The request should come from the account's email address. If it doesn't, reply **to the account's address** (not the sender's) and ask the owner to confirm from there. Don't ask for ID documents or other extra personal data.
2. Find the account in the admin area (Users, search by email) and note its id, role and status.
3. Check it isn't one of the four demo accounts (`demo-data.ts`) or the smoke-test account; those are the operator's own.
4. **Admin accounts:** demote first in the admin area (audited). The last active admin can't be demoted (`user-role.service.ts`); then the request needs another admin first, or a decision to keep the account.
5. Record the request (date, account id, what was asked) somewhere private. This record is itself personal data; see §6.

## 2. Freeze the account (reversible, in the app)

So nothing changes between the dry run and the deletion:

1. **Suspend** the account in the admin area, with a reason that contains no personal data (e.g. "Deletion request"). This ends its sessions on the next request and blocks sign-in.
2. Optionally **hide** each of its pets (admin area, Pets, filtered by owner), so nobody starts a new application or conversation about them meanwhile.

Both are recorded in the audit log, like every admin change.

## 3. What the account's data is

| Data | Collection (database `pet-adoption`) | Linked by | What to do |
|---|---|---|---|
| The account | `users` | `_id` | Delete (option A) or pseudonymise (option B), §4 steps 3–4 |
| Its pets | `pets` | `owner` | Delete, **including adopted pets and pets with pending applications** (the app wouldn't allow the latter; here the operator decides) |
| Their photos | Cloudinary (`pets.images[].key`, e.g. `pets/<uuid>.jpg` = public id `pets/<uuid>`) | the pet | Delete in Cloudinary after the database step |
| Applications it made | `adoptionapplications` | `applicant` | Delete, whatever the status (pending, accepted, rejected, withdrawn) |
| Applications for its pets | `adoptionapplications` | `pet` (also `petOwner`) | Delete with the pets: these are **other members' applications** |
| Conversations it took part in | `conversations` | `adopter`, `petOwner`, `pet` | Delete with all their messages, **including the other member's** |
| Messages | `messages` | `conversation` | Delete with their conversations |
| Ratings | `ratings` | `rater`, `ratee`, `application` | Delete every rating the account gave or received, and any other rating of the deleted applications: they belong to those adoptions (rating views read the rater's name without a fallback) |
| Notifications | `notifications` | `recipient`, `actor`, `pet`, `conversation`, `application` | Delete every one that involves the account, its pets, or the deleted conversations or applications (this includes other members' notifications about them) |
| Reports | `reports` | `reporter`, `targetUser`, `targetPet` | Delete every report the account filed, every report about it and every report about its pets (`targetUser` is also the owner of a reported pet), open or closed, **including other members' reports**. `closedBy` on reports the account decided as an admin stays, like its audit entries (option B, below) |
| Sessions | `sessions` (`session` is a JSON string with `"userId":"<id>"`) | the string | Delete |
| Email confirmation token | `emailverificationtokens` | `user` | Delete |
| Admin audit entries | `adminaudits` | `actor`, `targetUser`, `targetPet` | **Keep**, see below |

Consequences for other members (for the operator to know; not part of the reply to the requester):

- An adopter of one of the user's pets loses that accepted application from their list.
- An owner who accepted the user's application keeps the pet as adopted, with no accepted application in their list.
- The other member of each conversation loses the whole conversation.
- The other party of each of the account's adoptions loses the rating it gave them (their profile average changes) and the rating they gave it.

**Why shared records are deleted, not kept (owner's decision, 2026-12-04).** The app assumes accounts are never deleted: conversation and application views read the other participant's user document without a fallback (`conversation.service.ts`, `application.service.ts`). A conversation or application that still points at a deleted user would make the other member's pages fail. So with option A, **nothing may still reference the account**; §5 checks this. Keeping other members' messages or applications would only be safe with the account pseudonymised (option B) and the requester's own text redacted. That was considered and not chosen, because it is more manual work for a demo with few real users. In short:

1. **Deleted:** the account (option A) and everything that is the requester's own: pets, photos, applications, messages, notifications, ratings given, reports filed, sessions, token.
2. **Shared records, deleted as well:** whole conversations (both sides), other members' applications for the requester's pets, the ratings other members gave the requester, and other members' reports about the requester or their pets (decided by the owner on 2026-12-09, with the reporting feature).
3. **Audit entries:** kept unchanged. References to the account become "deleted user", or point at a pseudonymised document (option B).
4. **Backups:** keep their copies. There is no backup retention process yet (§6), so they don't expire on their own.

**Audit log.** Entries are append-only and hash-chained (`admin-audit.service.ts`). The hash covers ids, metadata and dates, not names or emails, so deleting or renaming the user document doesn't break `pnpm audit:verify`, but **editing or deleting an entry does**. After deletion the admin audit page shows the account as "deleted user" where it is the target. Where the account was the **acting admin**, a missing user is shown as the command line (`audit-entry-item.tsx`), which misrepresents who acted: for accounts that appear as `actor`, use option B. Free-text `metadata.reason` values may describe the person; they can't be removed without breaking the chain. Entries for decided reports keep the report's id and type in `metadata` after the report is deleted; report comments and admin notes are never in the log. Whether keeping them is justified (accountability for moderation) is a legal question (§7).

## 4. The procedure

Connect with `mongosh` as a database user that can write to the app's database (the backup user is read-only). Never paste the connection string into a document or chat.

**Step 1: collect and review (writes nothing).** Run this and read the output before going on.

```js
db = db.getSiblingDB('pet-adoption');
const EMAIL = 'requester@example.com'; // the account's address, lowercase

const user = db.users.findOne({ email: EMAIL });
if (!user) throw new Error('No account with this address: stop here.');
const uid = user._id;
const pets = db.pets.find({ owner: uid }).toArray();
const petIds = pets.map((pet) => pet._id);
const photoKeys = pets.flatMap((pet) => (pet.images ?? []).map((image) => image.key));
const apps = db.adoptionapplications
  .find({ $or: [{ applicant: uid }, { pet: { $in: petIds } }] })
  .toArray();
const appIds = apps.map((app) => app._id);
const convs = db.conversations
  .find({ $or: [{ adopter: uid }, { petOwner: uid }, { pet: { $in: petIds } }] })
  .toArray();
const convIds = convs.map((conv) => conv._id);
const notificationFilter = {
  $or: [
    { recipient: uid },
    { actor: uid },
    { pet: { $in: petIds } },
    { conversation: { $in: convIds } },
    { application: { $in: appIds } },
  ],
};
const ratingFilter = {
  $or: [{ rater: uid }, { ratee: uid }, { application: { $in: appIds } }],
};
// A listing report names its owner as targetUser too.
const reportFilter = {
  $or: [{ reporter: uid }, { targetUser: uid }, { targetPet: { $in: petIds } }],
};
const sessionFilter = { session: { $regex: `"userId":"${uid.toHexString()}"` } };

printjson({
  user: { _id: uid, name: user.name, role: user.role, suspendedAt: user.suspendedAt },
  pets: pets.map((pet) => ({ _id: pet._id, name: pet.name, status: pet.status })),
  photoKeys,
  applications: apps.map((app) => ({
    _id: app._id,
    status: app.status,
    ownApplication: app.applicant.equals(uid),
  })),
  conversations: convIds.length,
  messages: db.messages.countDocuments({ conversation: { $in: convIds } }),
  notifications: db.notifications.countDocuments(notificationFilter),
  ratings: db.ratings.countDocuments(ratingFilter),
  reports: db.reports.countDocuments(reportFilter),
  reportsDecided: db.reports.countDocuments({ closedBy: uid }),
  sessions: db.sessions.countDocuments(sessionFilter),
  tokens: db.emailverificationtokens.countDocuments({ user: uid }),
  auditAsActor: db.adminaudits.countDocuments({ actor: uid }),
  auditAsTarget: db.adminaudits.countDocuments({ targetUser: uid }),
  auditReasons: db.adminaudits
    .find({ targetUser: uid, 'metadata.reason': { $exists: true } }, { seq: 1, 'metadata.reason': 1 })
    .toArray(),
});
```

Check: the right person; `role` is `user` and `suspendedAt` is set (§1, §2); which other members are affected (applications that aren't `ownApplication`, conversations, reports); `auditAsActor` (above 0 → option B). `reportsDecided` above 0 means the account decided reports as an admin, so `auditAsActor` is above 0 too.

**Step 2 (optional): a backup first.** A fresh dump protects against a mistake but is one more copy of the data being deleted. The operator's decision (§6).

**Step 3: choose how the account itself ends.**

- **Option A, deletion** (default, for accounts with `auditAsActor` 0).
- **Option B, pseudonymisation** (for accounts that appear as `actor` in the audit log, or if the operator prefers). The document stays, so audit entries keep pointing at an account, but its name and email are replaced and its password hash removed. The account stays suspended and can't sign in. Its role and suspension are left as the app set them in §1 and §2, because those changes belong to `user-role.service.ts` and the audit log. This is **pseudonymisation, not deletion**: the id and dates remain, and the audit log still records what happened to the account.

**Step 4: delete, in one transaction.** In the same `mongosh` session (it uses step 1's variables), right after step 1, so the ids are current. Set `OPTION` first. If anything fails, the transaction is aborted and nothing has changed.

```js
const OPTION = 'A'; // or 'B', see step 3

const session = db.getMongo().startSession();
const sdb = session.getDatabase(db.getName());
session.startTransaction();
try {
  const result = {
    messages: sdb.messages.deleteMany({ conversation: { $in: convIds } }).deletedCount,
    conversations: sdb.conversations.deleteMany({ _id: { $in: convIds } }).deletedCount,
    notifications: sdb.notifications.deleteMany(notificationFilter).deletedCount,
    ratings: sdb.ratings.deleteMany(ratingFilter).deletedCount,
    reports: sdb.reports.deleteMany(reportFilter).deletedCount,
    applications: sdb.adoptionapplications.deleteMany({ _id: { $in: appIds } }).deletedCount,
    pets: sdb.pets.deleteMany({ _id: { $in: petIds } }).deletedCount,
    tokens: sdb.emailverificationtokens.deleteMany({ user: uid }).deletedCount,
    account:
      OPTION === 'A'
        ? sdb.users.deleteOne({ _id: uid }).deletedCount
        : sdb.users.updateOne(
            { _id: uid },
            {
              $set: { name: 'Deleted user', email: `deleted-${uid.toHexString()}@deleted.invalid` },
              $unset: { passwordHash: '' },
            },
          ).modifiedCount,
  };
  session.commitTransaction();
  printjson(result);
} catch (error) {
  session.abortTransaction();
  throw error;
} finally {
  session.endSession();
}
```

Compare `result` with step 1's output. If a count is higher, something was added after step 1; §5 step 1 shows whether anything still references the account.

**The remaining steps can't be part of the transaction.** Do them only after the commit succeeded; if the transaction was aborted, stop and find out why.

**Step 5: sessions.** `db.sessions.deleteMany(sessionFilter)`. The suspension already makes them useless; this removes the records.

**Step 6: photos.** In the Cloudinary console (Media Library), delete each public id from `photoKeys` (the key without its extension).

- The app asks Cloudinary to drop cached copies when it deletes a photo. Whether a console deletion does the same isn't verified, so a photo URL may keep loading from the CDN cache for a while. Check again later.
- A photo the app failed to delete earlier (an orphan, progress.md "Open issues") is no longer listed on any pet, so `photoKeys` doesn't contain it, and nothing links it to the account. Such files can't be found per user.

**Step 7: outside the database.**

- **Brevo** received the address for confirmation emails. Check whether the dashboard lists it (contacts or transactional logs) and remove it if it offers that; otherwise mention it in the reply.
- **Render logs** contain the account id (not the name or email); their retention is Render's.
- **The owner's mailbox** holds the request itself.

## 5. Verify

1. In a **new** `mongosh` session (step 1's `const`s can't be declared twice, and after option A there is no user to look up by email), with the id printed in step 1:

   ```js
   db = db.getSiblingDB('pet-adoption');
   const uid = ObjectId('<account id from step 1>');
   printjson({
     account: db.users.findOne({ _id: uid }, { name: 1, email: 1, passwordHash: 1 }), // A: null; B: pseudonymised, no passwordHash
     pets: db.pets.countDocuments({ owner: uid }),
     applications: db.adoptionapplications.countDocuments({ $or: [{ applicant: uid }, { petOwner: uid }] }),
     conversations: db.conversations.countDocuments({ $or: [{ adopter: uid }, { petOwner: uid }] }),
     messages: db.messages.countDocuments({ sender: uid }),
     lastMessages: db.conversations.countDocuments({ 'lastMessage.sender': uid }),
     notifications: db.notifications.countDocuments({ $or: [{ recipient: uid }, { actor: uid }] }),
     ratings: db.ratings.countDocuments({ $or: [{ rater: uid }, { ratee: uid }] }),
     reports: db.reports.countDocuments({ $or: [{ reporter: uid }, { targetUser: uid }] }),
     sessions: db.sessions.countDocuments({ session: { $regex: `"userId":"${uid.toHexString()}"` } }),
     tokens: db.emailverificationtokens.countDocuments({ user: uid }),
     auditEntries: db.adminaudits.countDocuments({ $or: [{ actor: uid }, { targetUser: uid }] }), // unchanged, expected
   });
   ```

   Every count except `auditEntries` must be 0. With option A, a non-zero count means a record still points at a missing user and **will break another member's pages**: delete it (it belongs to the same request) before going on.
2. `pnpm audit:verify` against the production database (read-only; `MONGODB_URI` from the terminal only) reports no problems.
3. In the app, as an admin: the user list doesn't show the address; the audit page loads and shows "deleted user" (or "Deleted user") where the account appeared; Pets filtered by the old owner id shows nothing; the Applications page loads; the Reports page loads with every status filter.
4. The deleted pets' pages return "not found", and their photo URLs no longer load.
5. Reply to the requester: what was deleted, and what remains (audit entries without name or email, existing backups, provider logs such as Render's and possibly Brevo's). Don't include other members' data in the reply.

## 6. Backups

Existing dump files can't be edited, so deleted data stays in them until they are deleted. No retention period is set for backups, and there is no process that removes old ones: they expire only when the operator deletes them. If a backup taken before the deletion is ever restored, the deletion must be repeated, which needs the private record from §1 (the account id is enough). Keeping that record, and for how long, is the operator's decision.

## 7. Decisions for the operator or legal advice

- Shared records: **decided 2026-12-04** to delete them (§3). Revisit if the site gets real users: keeping other members' messages and applications would need option B for every deletion and redaction of the requester's own text.
- Whether pseudonymisation (option B) is acceptable instead of deletion when the account appears in the audit log, and whether free-text audit reasons about the person may be kept.
- How long to keep backups and the private record of deletion requests.
- Whether a copy of the data includes reports other members filed about the requester, which identify the reporter.
- Response deadlines: none is defined in the project; data protection law may set one.
- Whether to take a backup before deleting (§4 step 2).

## Related requests

- **A copy of the data:** step 1's queries find everything linked to the account. Send the account's own fields, pets, its applications, its messages, the ratings it gave and received (as the profile shows them: names, no emails) and the reports it filed (reason, comment, date). Reports about the requester name the member who filed them, so whether to disclose them is a §7 question. Leave out other members' email addresses and anything about other members beyond what the requester could already see in the app.
- **A correction:** names and emails can't be edited in the app. A name can be corrected with one `updateOne` on `users`; an email change also needs a fresh confirmation, which the app has no flow for: treat it case by case.

## Removing a single rating

Ratings can't be edited or deleted in the app, and there is no admin tool for them ([requirements.md](requirements.md) "Ratings"); members can report a member or a listing, but not a single rating. A member who finds a rating offensive, or one that contains personal information (a phone number, an address), asks by email. The operator decides by hand; nothing here is automatic.

1. **Find it (writes nothing).** The rated member's profile address `/users/<id>` gives the ratee id; the rater's name and the date shown identify the rating.

   ```js
   db = db.getSiblingDB('pet-adoption');
   const ratee = ObjectId('<id from the profile address>');
   db.ratings
     .find({ ratee }, { rater: 1, raterRole: 1, score: 1, comment: 1, createdAt: 1 })
     .sort({ createdAt: -1 })
     .toArray();
   ```

2. **Choose the smallest change:**
   - **Only the comment is the problem** (the usual case): remove the comment and keep the score, `db.ratings.updateOne({ _id: ObjectId('<rating id>') }, { $unset: { comment: '' } })`. The rating stays, so the rater can't rate that adoption again.
   - **The rating itself is fraudulent** (e.g. between accounts of one person): `db.ratings.deleteOne({ _id: ObjectId('<rating id>') })`. The application is still accepted, so **the rater can rate that adoption again**; if that would be abused, also consider suspending the account in the app (audited).
3. **Verify** on the profile: the comment or rating is gone and the average and count match.
4. **Record it** in the operator's private notes (date, rating id, what was changed and why). The admin audit log can't be used: it is written only by the app's admin actions, and a manual entry would break its hash chain (`pnpm audit:verify`).

import type {
  AppNotification,
  ApplicationStatus,
  Pet,
  ReceivedApplication,
} from '@pet-adoption/models';

import {
  demoNotificationsToMarkRead,
  findSeedPet,
  isAllowedSeedRequest,
  isRepeatSafeRequest,
  missingDemoMessages,
  pendingApplicationsOutsideSeed,
  reportSubmission,
} from './seed-guards';

const PET_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER_PET_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const APPLICATION_ID = 'cccccccccccccccccccccccc';
const ANA = '111111111111111111111111';
const JELENA = '222222222222222222222222';
const LUKA = '333333333333333333333333';
const VISITOR = '999999999999999999999999';

const pet = (name: string, owner: string, _id = PET_ID): Pet =>
  ({ _id, name, owner }) as Pet;

const received = (
  _id: string,
  applicant: string,
  status: ApplicationStatus,
  petId = PET_ID,
): ReceivedApplication =>
  ({
    _id,
    status,
    pet: { _id: petId },
    applicant: { _id: applicant },
  }) as ReceivedApplication;

describe('isAllowedSeedRequest', () => {
  it.each([
    ['GET', '/auth/me'],
    ['GET', '/pets/mine?page=2&pageSize=50'],
    ['GET', `/applications/mine?pet=${PET_ID}&pageSize=1`],
    ['GET', '/applications/received?page=1&pageSize=50'],
    ['POST', '/auth/login'],
    ['POST', '/auth/register'],
    ['POST', '/pets'],
    ['POST', `/pets/${PET_ID}/images`],
    ['POST', `/pets/${PET_ID}/applications`],
    ['POST', `/applications/${APPLICATION_ID}/accept`],
    ['POST', `/applications/${APPLICATION_ID}/reject`],
    ['POST', `/applications/${APPLICATION_ID}/withdraw`],
    ['POST', `/applications/${APPLICATION_ID}/rating`],
    ['GET', `/conversations?pet=${PET_ID}&pageSize=1`],
    ['GET', `/conversations/${APPLICATION_ID}/messages`],
    ['POST', `/pets/${PET_ID}/conversations`],
    ['POST', `/conversations/${APPLICATION_ID}/messages`],
    ['GET', '/notifications'],
    ['POST', `/notifications/${APPLICATION_ID}/read`],
    ['POST', `/pets/${PET_ID}/reports`],
    ['POST', `/users/${LUKA}/reports`],
  ])('allows %s %s', (method, apiPath) => {
    expect(isAllowedSeedRequest(method, apiPath)).toBe(true);
  });

  it.each([
    // Deleting or editing anything.
    ['DELETE', `/pets/${PET_ID}`],
    ['DELETE', `/pets/${PET_ID}/images/${APPLICATION_ID}`],
    ['PUT', `/pets/${PET_ID}`],
    ['PUT', `/pets/${PET_ID}/image`],
    ['POST', `/pets/${PET_ID}/images/${APPLICATION_ID}/main`],
    // Admin routes and other accounts' data.
    ['POST', `/admin/users/${ANA}/suspend`],
    ['GET', '/admin/users'],
    ['POST', '/auth/logout'],
    // Confirming an address is for the operator command only.
    ['POST', '/auth/email-verification/confirm'],
    ['POST', '/auth/email-verification/resend'],
    // Look-alike paths.
    ['POST', '/pets/mine/applications'],
    ['POST', `/applications/${APPLICATION_ID}/accept/extra`],
    ['GET', '/pets'],
    // Notifications: only one at a time, never all of them.
    ['POST', '/notifications/read-all'],
    ['GET', `/conversations/${APPLICATION_ID}`],
    // Reports: filing only, never reading or deciding them.
    ['GET', '/admin/reports'],
    ['POST', `/admin/reports/${APPLICATION_ID}/dismiss`],
    ['POST', `/users/${LUKA}/reports/extra`],
    ['POST', '/users/mine/reports'],
  ])('refuses %s %s', (method, apiPath) => {
    expect(isAllowedSeedRequest(method, apiPath)).toBe(false);
  });
});

describe('findSeedPet', () => {
  it('finds the pet by exact name and owner', () => {
    const max = pet('Max', ANA);

    expect(findSeedPet([pet('Maxi', ANA), max], 'Max', ANA)).toBe(max);
  });

  it("never takes another owner's pet with the same name", () => {
    expect(findSeedPet([pet('Max', VISITOR)], 'Max', ANA)).toBeUndefined();
  });

  it('returns nothing when the pet does not exist yet', () => {
    expect(findSeedPet([], 'Max', ANA)).toBeUndefined();
  });

  it('stops when the owner has two pets with that name', () => {
    expect(() =>
      findSeedPet([pet('Max', ANA), pet('Max', ANA, OTHER_PET_ID)], 'Max', ANA),
    ).toThrow("can't tell which one");
  });
});

// The only requests a dry run sends and the only ones retried after a lost
// response.
describe('isRepeatSafeRequest', () => {
  it.each([
    ['GET', '/pets/mine?page=1&pageSize=50'],
    ['GET', '/ready'],
    ['GET', '/applications/received'],
    ['POST', '/auth/login'],
  ])('treats %s %s as repeat-safe', (method, apiPath) => {
    expect(isRepeatSafeRequest(method, apiPath)).toBe(true);
  });

  it.each([
    ['POST', '/auth/register'],
    ['POST', '/pets'],
    ['POST', `/pets/${PET_ID}/images`],
    ['POST', `/pets/${PET_ID}/applications`],
    ['POST', `/applications/${APPLICATION_ID}/accept`],
    ['POST', `/applications/${APPLICATION_ID}/reject`],
    ['POST', `/applications/${APPLICATION_ID}/withdraw`],
    ['POST', '/auth/login/extra'],
    ['POST', `/pets/${PET_ID}/reports`],
    ['POST', `/users/${LUKA}/reports`],
    ['PUT', `/pets/${PET_ID}`],
    ['DELETE', `/pets/${PET_ID}`],
  ])('treats %s %s as a change', (method, apiPath) => {
    expect(isRepeatSafeRequest(method, apiPath)).toBe(false);
  });
});

describe('pendingApplicationsOutsideSeed', () => {
  const seedUserIds = new Set([ANA, JELENA, LUKA]);

  it('is empty when only demo accounts applied', () => {
    expect(
      pendingApplicationsOutsideSeed(
        [
          received(APPLICATION_ID, JELENA, 'pending'),
          received('dddddddddddddddddddddddd', LUKA, 'pending'),
        ],
        PET_ID,
        APPLICATION_ID,
        seedUserIds,
      ),
    ).toEqual([]);
  });

  it('finds a pending application from another account for the same pet', () => {
    const visitor = received('eeeeeeeeeeeeeeeeeeeeeeee', VISITOR, 'pending');

    expect(
      pendingApplicationsOutsideSeed(
        [received(APPLICATION_ID, JELENA, 'pending'), visitor],
        PET_ID,
        APPLICATION_ID,
        seedUserIds,
      ),
    ).toEqual([visitor]);
  });

  it('ignores applications the accept would not change', () => {
    expect(
      pendingApplicationsOutsideSeed(
        [
          // Another pet.
          received(
            'eeeeeeeeeeeeeeeeeeeeeeee',
            VISITOR,
            'pending',
            OTHER_PET_ID,
          ),
          // Already decided or withdrawn.
          received('ffffffffffffffffffffffff', VISITOR, 'rejected'),
          received('fffffffffffffffffffffff1', VISITOR, 'withdrawn'),
        ],
        PET_ID,
        APPLICATION_ID,
        seedUserIds,
      ),
    ).toEqual([]);
  });
});

describe('missingDemoMessages', () => {
  const wanted = [
    { from: 'adopter', body: 'Is Max good with dogs?' },
    { from: 'owner', body: 'Yes, he is.' },
    { from: 'adopter', body: 'Can I visit?' },
  ] as const;
  const seen = (count: number) =>
    wanted
      .slice(0, count)
      .map(({ from, body }) => ({ body, fromMe: from === 'adopter' }));

  it('sends everything to a new conversation', () => {
    expect(missingDemoMessages([], wanted)).toEqual(wanted);
  });

  it('sends only what an earlier run left out', () => {
    expect(missingDemoMessages(seen(2), wanted)).toEqual([wanted[2]]);
  });

  it('sends nothing again once the conversation is complete', () => {
    expect(missingDemoMessages(seen(3), wanted)).toEqual([]);
  });

  it('leaves a conversation alone when someone else wrote in it', () => {
    expect(
      missingDemoMessages([...seen(1), { body: 'Hi!', fromMe: false }], wanted),
    ).toBeNull();
    expect(
      missingDemoMessages([...seen(3), { body: 'More', fromMe: true }], wanted),
    ).toBeNull();
    // Same text from the wrong side.
    expect(
      missingDemoMessages([{ body: wanted[0].body, fromMe: false }], wanted),
    ).toBeNull();
  });
});

describe('demoNotificationsToMarkRead', () => {
  const notification = (
    _id: string,
    type: AppNotification['type'],
    actor: string,
    read = false,
  ) => ({ _id, type, actor: { _id: actor }, read }) as AppNotification;

  it('marks only unread application notifications caused by demo accounts', () => {
    const seedUsers = new Set([ANA, JELENA]);
    const list = [
      notification('1', 'applicationReceived', JELENA),
      notification('2', 'applicationReceived', JELENA, true),
      notification('3', 'applicationReceived', VISITOR),
      notification('4', 'message', JELENA),
      notification('5', 'applicationAccepted', ANA),
    ];

    expect(
      demoNotificationsToMarkRead(list, seedUsers).map(({ _id }) => _id),
    ).toEqual(['1']);
  });
});

describe('reportSubmission', () => {
  it('counts a new report as created', () => {
    expect(reportSubmission(201, null)).toBe('created');
  });

  it('counts "already reported" as the open report being there, so a rerun adds none', () => {
    expect(reportSubmission(409, { code: 'ALREADY_REPORTED' })).toBe(
      'alreadyOpen',
    );
  });

  it('recognises an API without the report routes', () => {
    expect(reportSubmission(404, { code: 'ROUTE_NOT_FOUND' })).toBe(
      'unsupported',
    );
  });

  it.each([
    [409, { code: 'CANNOT_REPORT_SELF' }],
    [404, { code: 'PET_NOT_FOUND' }],
    [403, { code: 'EMAIL_NOT_VERIFIED' }],
    [429, { code: 'RATE_LIMITED' }],
    [409, null],
    [500, '<html>'],
  ])('treats %s %j as a failure', (status, body) => {
    expect(reportSubmission(status, body)).toBeNull();
  });
});

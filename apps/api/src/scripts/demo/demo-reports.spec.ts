import { describe, expect, it } from 'vitest';

import {
  createSignedInAgent,
  type SignedInAgent,
} from '../../test/auth-test-helpers';
import { ReportModel } from '../../features/reports/report.model';
import { PETS, REPORTS, USERS, type UserKey } from './demo-data';
import { applyDemoPurge, planDemoPurge } from './purge-demo';
import { reportSubmission } from './seed-guards';

/**
 * The demo reports through the real API, as seed-demo files them: the demo
 * accounts and the pets the reports name, then each report sent the way the
 * seed sends it, read with the seed's own `reportSubmission`.
 */
const setUpDemo = async () => {
  const agents = {} as Record<UserKey, SignedInAgent>;

  for (const key of Object.keys(USERS) as UserKey[]) {
    agents[key] = await createSignedInAgent(USERS[key].email, USERS[key].name);
  }

  const petIds = new Map<string, string>();

  for (const spec of REPORTS) {
    if ('pet' in spec && !petIds.has(spec.pet)) {
      const pet = PETS.find((candidate) => candidate.name === spec.pet);

      if (!pet) {
        throw new Error(`Unknown demo pet ${spec.pet}`);
      }

      const { owner, ...input } = pet;
      const created = await agents[owner].agent
        .post('/api/pets')
        .send(input)
        .expect(201);
      petIds.set(spec.pet, created.body._id);
    }
  }

  const fileReports = async () => {
    const outcomes = [];

    for (const spec of REPORTS) {
      const path =
        'pet' in spec
          ? `/api/pets/${petIds.get(spec.pet)}/reports`
          : `/api/users/${agents[spec.user].userId}/reports`;
      const response = await agents[spec.by].agent
        .post(path)
        .send({ reason: spec.reason, comment: spec.comment });

      outcomes.push(reportSubmission(response.status, response.body));
    }

    return outcomes;
  };

  return { agents, petIds, fileReports };
};

describe('demo reports', { timeout: 60_000 }, () => {
  it('files one open report of each kind, and none again on a rerun', async () => {
    const { agents, petIds, fileReports } = await setUpDemo();

    expect(await fileReports()).toEqual(['created', 'created']);
    expect(await fileReports()).toEqual(['alreadyOpen', 'alreadyOpen']);

    const stored = await ReportModel.find().sort({ createdAt: 1 }).lean();
    expect(
      stored.map((report) => ({
        type: report.targetType,
        status: report.status,
        reporter: report.reporter.toString(),
        targetUser: report.targetUser.toString(),
        targetPet: report.targetPet?.toString(),
      })),
    ).toEqual([
      {
        type: 'pet',
        status: 'open',
        reporter: agents.jelena.userId,
        targetUser: agents.marko.userId,
        targetPet: petIds.get('Pip'),
      },
      {
        type: 'user',
        status: 'open',
        reporter: agents.ana.userId,
        targetUser: agents.luka.userId,
        targetPet: undefined,
      },
    ]);
  });

  it('are removed by the purge, which keeps reports between other accounts', async () => {
    const { agents, petIds, fileReports } = await setUpDemo();
    await fileReports();
    const visitor = await createSignedInAgent('visitor@example.com', 'Visitor');
    const other = await createSignedInAgent('other@example.com', 'Other');
    // A visitor's report about a demo listing is about the demo: it goes too.
    await visitor.agent
      .post(`/api/pets/${petIds.get('Pip')}/reports`)
      .send({ reason: 'spam' })
      .expect(201);
    await visitor.agent
      .post(`/api/users/${other.userId}/reports`)
      .send({ reason: 'spam' })
      .expect(201);

    const plan = await planDemoPurge();
    const result = await applyDemoPurge(plan);

    expect(plan.problems).toEqual([]);
    expect(result.deleted.reports).toBe(3);
    const [kept] = await ReportModel.find().lean();
    expect(await ReportModel.countDocuments()).toBe(1);
    expect(kept.targetUser.toString()).toBe(other.userId);

    // A second purge finds nothing more, and the demo accounts can report
    // again from scratch (the seed's next run).
    expect((await planDemoPurge()).reportIds).toEqual([]);
    expect(
      (
        await agents.ana.agent
          .post(`/api/users/${agents.luka.userId}/reports`)
          .send({ reason: 'spam' })
      ).status,
    ).toBe(201);
  });
});

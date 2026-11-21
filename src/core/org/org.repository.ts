import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DB, type Database, type Executor } from '../db/db.module';
import { orgs, people, personIdentities } from '../db/schema';
import type { OrgId, PersonId } from '../shared/ids';

export type Org = Readonly<{ id: OrgId; name: string }>;
export type Person = Readonly<{ id: PersonId; orgId: OrgId; displayName: string }>;

@Injectable()
export class OrgRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async defaultOrg(): Promise<Org | null> {
    const [row] = await this.db
      .select({ id: orgs.id, name: orgs.name })
      .from(orgs)
      .orderBy(asc(orgs.createdAt))
      .limit(1);
    return row ?? null;
  }

  async personByIdentity(orgId: OrgId, provider: string, externalId: string): Promise<Person | null> {
    const [row] = await this.db
      .select({ id: people.id, orgId: people.orgId, displayName: people.displayName })
      .from(personIdentities)
      .innerJoin(people, eq(people.id, personIdentities.personId))
      .where(
        and(
          eq(people.orgId, orgId),
          eq(personIdentities.provider, provider),
          eq(personIdentities.externalId, externalId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async ensureOrg(executor: Executor, id: OrgId, name: string): Promise<void> {
    await executor.insert(orgs).values({ id, name }).onConflictDoNothing({ target: orgs.id });
  }

  async ensurePerson(executor: Executor, person: Person): Promise<void> {
    await executor
      .insert(people)
      .values({ id: person.id, orgId: person.orgId, displayName: person.displayName })
      .onConflictDoNothing({ target: people.id });
  }

  async ensureIdentity(
    executor: Executor,
    identity: Readonly<{ personId: PersonId; provider: string; externalId: string }>,
  ): Promise<void> {
    await executor
      .insert(personIdentities)
      .values(identity)
      .onConflictDoNothing({ target: [personIdentities.provider, personIdentities.externalId] });
  }
}

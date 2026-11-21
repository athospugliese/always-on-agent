import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AgentDirectory } from '../agents/agent.directory';
import { describeAgentLookupError } from '../agents/agents.errors';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { PersonTimezoneService } from '../memory/person-timezone.service';
import { err, ok, type Result } from '../shared/result';
import { parseRoutineDefinition, planRoutineImport } from './routine-definition.core';
import { describeRoutineDefinitionError, describeRoutineImportError } from './routines.errors';
import { RoutineRepository, type RoutineImportOutcome } from './routine.repository';
import { routineIdOf, timerIdOf, type OrgId, type PersonId } from '../shared/ids';

export type RoutineImportResult = Readonly<{ slug: string; outcome: RoutineImportOutcome | 'skippedInactiveAgent' }>;

@Injectable()
export class RoutineImportService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly agents: AgentDirectory,
    private readonly routines: RoutineRepository,
    private readonly timezones: PersonTimezoneService,
  ) {}

  async importFile(
    raw: string,
    orgId: OrgId,
    ownerPersonId: PersonId,
    now: Date,
  ): Promise<Result<RoutineImportResult, string>> {
    const definition = parseRoutineDefinition(raw);
    if (!definition.ok) {
      return err(describeRoutineDefinitionError(definition.error));
    }
    const found = await this.agents.findBySlug(orgId, definition.value.agentSlug);
    if (!found.ok) {
      return err(`agente ${definition.value.agentSlug} não existe`);
    }
    const agent = found.value;
    if (agent.status !== 'active') {
      return ok({ slug: definition.value.slug, outcome: 'skippedInactiveAgent' });
    }
    const resolved = await this.agents.resolve(agent.id);
    if (!resolved.ok) {
      return err(describeAgentLookupError(resolved.error));
    }
    const existing = await this.routines.findBySlug(orgId, definition.value.slug);
    const planned = planRoutineImport(definition.value, {
      routineId: existing?.id ?? routineIdOf(randomUUID()),
      orgId,
      agentId: agent.id,
      conversationId: agent.homeConversationId,
      ownerPersonId,
      agentToolNames: resolved.value.version.toolNames,
      defaultTarget: this.config.defaultReplyTo,
      timezone: await this.timezones.timezoneFor(orgId, agent.id, ownerPersonId),
      now,
    });
    if (!planned.ok) {
      return err(describeRoutineImportError(planned.error));
    }
    const outcome = await this.routines.apply({
      routine: planned.value.routine,
      sourceHash: createHash('sha256').update(raw).digest('hex'),
      firstDueAt: planned.value.firstDueAt,
      timerId: timerIdOf(randomUUID()),
      now,
    });
    return ok({ slug: definition.value.slug, outcome });
  }
}

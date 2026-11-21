import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.core';
import { MemoryRepository } from './memory.repository';
import { PROFILE_PATH, timezoneFromProfile } from './profile.core';
import type { AgentId, OrgId, PersonId } from '../shared/ids';

@Injectable()
export class PersonTimezoneService {
  constructor(
    private readonly memory: MemoryRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async timezoneFor(orgId: OrgId, agentId: AgentId, personId: PersonId | null): Promise<string> {
    if (personId === null) {
      return this.config.defaultTimezone;
    }
    const files = await this.memory.load({ kind: 'person', orgId, agentId, personId }, [PROFILE_PATH]);
    return timezoneFromProfile(files.get(PROFILE_PATH) ?? null, this.config.defaultTimezone);
  }
}

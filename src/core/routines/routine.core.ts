import { z } from 'zod';
import type { BudgetLimits } from '../guards/budget.core';
import { MEMORY_SCOPE_ORDER, type MemoryScope, type MemoryScopeKind } from '../memory/memory.core';
import type { ReplyTarget } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import type { AgentId, ConversationId, OrgId, PersonId, RoutineId } from '../shared/ids';

export type MemoryAccessLevel = 'none' | 'read_only' | 'read_write';

export const MEMORY_ACCESS_LEVELS: ReadonlyArray<MemoryAccessLevel> = ['none', 'read_only', 'read_write'];

export const memoryAccessSchema = z.object({
  org: z.enum(MEMORY_ACCESS_LEVELS),
  agent: z.enum(MEMORY_ACCESS_LEVELS),
  person: z.enum(MEMORY_ACCESS_LEVELS),
});

export type MemoryAccess = Readonly<z.infer<typeof memoryAccessSchema>>;

export const FULL_MEMORY_ACCESS: MemoryAccess = { org: 'read_write', agent: 'read_write', person: 'read_write' };

export const requiredFileSchema = z.object({ scope: z.enum(MEMORY_SCOPE_ORDER), path: z.string() });

export type RequiredFile = Readonly<z.infer<typeof requiredFileSchema>>;

export type Routine = Readonly<{
  id: RoutineId;
  orgId: OrgId;
  agentId: AgentId;
  slug: string;
  conversationId: ConversationId;
  ownerPersonId: PersonId;
  rrule: string;
  timezone: string | null;
  initialMessage: string;
  replyTo: ReplyTarget;
  alertTo: ReplyTarget | null;
  budgetUsd: number | null;
  maxDurationMs: number | null;
  memoryAccess: MemoryAccess;
  requiredFiles: ReadonlyArray<RequiredFile>;
  allowedTools: ReadonlyArray<string>;
  allowedDestinations: ReadonlyArray<string>;
  status: 'active' | 'disabled';
  updatedAt: Date;
}>;

export const readableScopes = (scopes: ReadonlyArray<MemoryScope>, access: MemoryAccess): ReadonlyArray<MemoryScope> =>
  scopes.filter((scope) => access[scope.kind] !== 'none');

export type MemoryAccessError = Readonly<{ kind: 'writeDenied'; scope: MemoryScopeKind; level: MemoryAccessLevel }>;

export const checkWriteAccess = (scope: MemoryScope, access: MemoryAccess): Result<MemoryScope, MemoryAccessError> =>
  access[scope.kind] === 'read_write' ? ok(scope) : err({ kind: 'writeDenied', scope: scope.kind, level: access[scope.kind] });

export const describeMemoryAccessError = (error: MemoryAccessError): string =>
  `A rotina desta run não permite gravar na memória do escopo ${error.scope} (acesso ${error.level}).`;

export const routineBudgetLimits = (limits: BudgetLimits, routineCapUsd: number | null): BudgetLimits =>
  routineCapUsd === null ? limits : { ...limits, perRunUsd: routineCapUsd, autoReleases: 0, capReason: 'routine_budget' };

export const requiredFileKey = (file: RequiredFile): string => `${file.scope}:${file.path}`;

export const missingRequiredFiles = (
  required: ReadonlyArray<RequiredFile>,
  loaded: ReadonlyMap<string, string | null>,
): ReadonlyArray<RequiredFile> =>
  required.filter((file) => (loaded.get(requiredFileKey(file)) ?? '').trim().length === 0);

export const requiredMemoryNotice = (slug: string, missing: ReadonlyArray<RequiredFile>): string =>
  `A rotina ${slug} não rodou: não consegui ler ${missing.map(requiredFileKey).join(', ')}. Ela não roda com valores padrão no lugar das suas preferências; crie ou corrija esses arquivos.`;

export type RoutineScope = Readonly<{ allowedTools: ReadonlyArray<string>; allowedDestinations: ReadonlyArray<string> }>;

export const targetKey = (target: ReplyTarget): string => `${target.channel}:${target.address}`;

export const routineScopeOf = (
  routine: Pick<Routine, 'allowedTools' | 'allowedDestinations' | 'replyTo'>,
  defaultTarget: ReplyTarget | null,
): RoutineScope => ({
  allowedTools: routine.allowedTools,
  allowedDestinations: [
    targetKey(routine.replyTo),
    ...routine.allowedDestinations.flatMap((destination) =>
      destination === 'default' ? (defaultTarget === null ? [] : [targetKey(defaultTarget)]) : [destination],
    ),
  ],
});

export const outsideRoutineScope = (
  call: Readonly<{ toolName: string; destination: string | null }>,
  scope: RoutineScope,
): boolean =>
  !scope.allowedTools.includes(call.toolName) ||
  (call.destination !== null && !scope.allowedDestinations.includes(call.destination));

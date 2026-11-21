import { z } from 'zod';

export const CHECKPOINT_FORMAT = 1;

export type Checkpoint = Readonly<{ format: number; runId: string; eventIds: ReadonlyArray<string>; turn: number }>;

const checkpointSchema = z.object({
  format: z.literal(CHECKPOINT_FORMAT),
  runId: z.string(),
  eventIds: z.array(z.string()),
  turn: z.number().int(),
});

const callSchema = z.object({ type: z.literal('function_call'), name: z.string() });

export const checkpointOf = (runId: string, eventIds: ReadonlyArray<string>, turn: number): Checkpoint => ({
  format: CHECKPOINT_FORMAT,
  runId,
  eventIds,
  turn,
});

export const onlyReadTools = (items: ReadonlyArray<unknown>, isReadTool: (name: string) => boolean): boolean =>
  items.every((item) => {
    const call = callSchema.safeParse(item);
    return !call.success || isReadTool(call.data.name);
  });

export const checkpointedEventIds = (
  trailing: ReadonlyArray<unknown>,
  claimedIds: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const claimed = new Set(claimedIds);
  const found = new Set<string>();
  for (const raw of trailing) {
    const checkpoint = checkpointSchema.safeParse(raw);
    if (!checkpoint.success) {
      break;
    }
    if (!checkpoint.data.eventIds.every((id) => claimed.has(id))) {
      return new Set();
    }
    for (const id of checkpoint.data.eventIds) {
      found.add(id);
    }
  }
  return found;
};

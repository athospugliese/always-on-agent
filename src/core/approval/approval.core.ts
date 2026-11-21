import { z } from 'zod';
import { replyTargetSchema } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';
import { approvalIdSchema, type ApprovalId } from '../shared/ids';

export const APPROVAL_DECIDED = 'approval.decided';
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export type ApprovalVerdict = 'approved' | 'rejected';

export type ApprovalRequest = Readonly<{ callId: string; toolName: string; arguments: unknown }>;

export type ApprovalRecord = Readonly<{
  id: ApprovalId;
  callId: string;
  toolName: string;
  arguments: unknown;
  status: 'pending' | ApprovalVerdict | 'expired';
}>;

export type ResumePlan =
  | Readonly<{ kind: 'wait'; pending: number }>
  | Readonly<{ kind: 'resume'; verdicts: ReadonlyMap<string, ApprovalVerdict> }>;

const decidedSchema = z.object({
  approvalId: approvalIdSchema,
  verdict: z.enum(['approved', 'rejected']),
  decidedBy: z.string().min(1),
  replyTo: replyTargetSchema.nullable(),
});

export type ApprovalDecidedPayload = Readonly<z.infer<typeof decidedSchema>>;

export const parseApprovalDecided = (payload: unknown): Result<ApprovalDecidedPayload, string> => {
  const parsed = decidedSchema.safeParse(payload);
  return parsed.success
    ? ok(parsed.data)
    : err(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
};

export const planResume = (records: ReadonlyArray<ApprovalRecord>): ResumePlan => {
  const pending = records.filter((record) => record.status === 'pending').length;
  if (pending > 0) {
    return { kind: 'wait', pending };
  }
  return {
    kind: 'resume',
    verdicts: new Map(
      records.map((record) => [record.callId, record.status === 'approved' ? 'approved' : 'rejected'] as const),
    ),
  };
};

export const quote = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

export const approvalMessage = (description: string): string => `🔐 Pedido de aprovação\n${description}`;

export const parseToolArguments = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
};

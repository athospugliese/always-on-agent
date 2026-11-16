import { z } from 'zod';
import type { ReplyTarget } from '../inbox/inbox.types';
import { err, ok, type Result } from '../shared/result';

export const APPROVAL_DECIDED = 'approval.decided';
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export type ApprovalVerdict = 'approved' | 'rejected';

export type ApprovalRequest = Readonly<{ callId: string; toolName: string; arguments: unknown }>;

export type ApprovalRecord = Readonly<{
  id: string;
  callId: string;
  toolName: string;
  arguments: unknown;
  status: 'pending' | ApprovalVerdict | 'expired';
}>;

export type ApprovalDecidedPayload = Readonly<{
  approvalId: string;
  verdict: ApprovalVerdict;
  decidedBy: string;
  replyTo: ReplyTarget | null;
}>;

export type ResumePlan =
  | Readonly<{ kind: 'wait'; pending: number }>
  | Readonly<{ kind: 'resume'; verdicts: ReadonlyMap<string, ApprovalVerdict> }>;

const decidedSchema = z.object({
  approvalId: z.string().min(1),
  verdict: z.enum(['approved', 'rejected']),
  decidedBy: z.string().min(1),
  replyTo: z.object({ channel: z.string(), address: z.string() }).nullable(),
});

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

const quote = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

const field = (args: unknown, name: string): string => {
  if (typeof args === 'object' && args !== null && name in args) {
    const value = (args as Record<string, unknown>)[name];
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  return '';
};

export const describeApprovalRequest = (request: ApprovalRequest): string => {
  switch (request.toolName) {
    case 'webhook_post':
      return `Postar no webhook **${field(request.arguments, 'webhook')}**:\n${quote(field(request.arguments, 'content'))}`;
    case 'memory_write':
      return `Alterar **${field(request.arguments, 'path')}** para:\n${quote(field(request.arguments, 'content'))}`;
    case 'timer_schedule':
      return `Criar schedule \`${field(request.arguments, 'rrule')}\` (${field(request.arguments, 'timezone') || 'timezone padrão'}):\n${quote(field(request.arguments, 'note'))}`;
    default:
      return `Executar **${request.toolName}** com:\n\`\`\`json\n${JSON.stringify(request.arguments, null, 2)}\n\`\`\``;
  }
};

export const approvalMessage = (request: ApprovalRequest): string =>
  `🔐 Pedido de aprovação\n${describeApprovalRequest(request)}`;

export const parseToolArguments = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
};

import { parseAgentStatus, type AgentStatus } from './core/agents/agents.core';
import type { AgentStatusChange } from './core/agents/agent-lifecycle.service';
import { err, ok, type Result } from './core/shared/result';

export const AGENT_STATUS_USAGE = 'Usage: npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>';

export type AgentStatusRequest = Readonly<{ slug: string; status: AgentStatus }>;

const argumentValue = (argv: ReadonlyArray<string>, name: string): string | undefined => {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
};

export const parseAgentStatusRequest = (argv: ReadonlyArray<string>): Result<AgentStatusRequest, string> => {
  const slug = argumentValue(argv, 'agent')?.trim() ?? '';
  const requested = argumentValue(argv, 'status')?.trim() ?? '';
  if (slug === '' || requested === '') {
    return err(AGENT_STATUS_USAGE);
  }
  const status = parseAgentStatus(requested);
  return status.ok ? ok({ slug, status: status.value }) : err(`${status.error}\n${AGENT_STATUS_USAGE}`);
};

export const describeAgentStatusChange = (change: AgentStatusChange): string =>
  change.from === change.to
    ? `agent ${change.slug}: already ${change.to}`
    : `agent ${change.slug}: ${change.from} -> ${change.to}`;

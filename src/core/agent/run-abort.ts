export type RunAbortReason = 'duration' | 'stop';

export class RunAbort extends Error {
  constructor(readonly reason: RunAbortReason) {
    super(`run aborted: ${reason}`);
    this.name = 'RunAbort';
  }
}

export const abortReasonOf = (signal: AbortSignal): RunAbortReason | null =>
  signal.aborted && signal.reason instanceof RunAbort ? signal.reason.reason : null;

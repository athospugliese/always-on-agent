import {
  InputGuardrailTripwireTriggered,
  MaxTurnsExceededError,
  ModelBehaviorError,
  ModelRefusalError,
  ModelTimeoutError,
  OutputGuardrailTripwireTriggered,
  UserError,
} from '@openai/agents';
import type { RunFailureKind } from '../worker/worker.core';

export const classifyRunError = (error: unknown): RunFailureKind => {
  if (error instanceof MaxTurnsExceededError) return 'maxTurns';
  if (error instanceof ModelRefusalError) return 'modelRefusal';
  if (error instanceof ModelTimeoutError) return 'modelTimeout';
  if (error instanceof ModelBehaviorError) return 'modelBehavior';
  if (error instanceof InputGuardrailTripwireTriggered || error instanceof OutputGuardrailTripwireTriggered) {
    return 'guardrail';
  }
  if (error instanceof UserError) return 'configuration';
  return 'unexpected';
};

export const errorReason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

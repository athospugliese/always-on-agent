import { Agent, run, type Model } from '@openai/agents';
import {
  CONTROL_CLASSIFIER_INSTRUCTIONS,
  controlClassificationSchema,
  type AgentName,
  type ControlClassification,
} from './control.core';

export const CONTROL_CLASSIFIER = Symbol('CONTROL_CLASSIFIER');

export interface ControlClassifier {
  classify(text: string, agents: ReadonlyArray<AgentName>): Promise<ControlClassification | null>;
}

const CLASSIFIER_TIMEOUT_MS = 5000;

export class ModelControlClassifier implements ControlClassifier {
  constructor(private readonly model: () => Promise<Model> | Model) {}

  async classify(text: string, agents: ReadonlyArray<AgentName>): Promise<ControlClassification | null> {
    const agent = new Agent({
      name: 'control-classifier',
      instructions: CONTROL_CLASSIFIER_INSTRUCTIONS,
      model: await this.model(),
      outputType: controlClassificationSchema,
    });
    const roster = agents.map((entry) => `${entry.slug} (${entry.displayName})`).join(', ');
    try {
      const result = await run(agent, `Agentes: ${roster}\nMensagem: ${JSON.stringify(text)}`, {
        maxTurns: 1,
        signal: AbortSignal.timeout(CLASSIFIER_TIMEOUT_MS),
      });
      const parsed = controlClassificationSchema.safeParse(result.finalOutput);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}

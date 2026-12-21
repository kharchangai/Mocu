import { readValue } from './conditions';
import { raceWithAbort } from '../services/ai/agent/abort';
import type { JevDecisionQuestion } from '../services/ai/tools/decision/Jev_model';
import { outputs, validateDecision, mapDecision, type Decision } from '../runtime/core/decision-contract';
export * from '../runtime/core/decision-contract';

export async function decide(config: Decision | undefined, input: unknown, signal: AbortSignal) {
  validateDecision(config);
  const options = outputs(config);
  const value = config.path ? readValue(input, config.path) : input;
  if (config.path && value === undefined) throw new Error('Decision field not found: ' + config.path);
  const route: JevDecisionQuestion = {
    type: config.type, instructions: config.question,
    criteria: config.type === 'noul' ? {true:'The condition holds.',false:'The condition does not hold.'}
      : config.type === 'score' ? options.map(o => o.label.trim())
      : Object.fromEntries(options.map(o => [o.id,o.label.trim()])),
  };
  const { getJevDecision } = await import('../services/ai/tools/decision/Jev_model');
  const response = await raceWithAbort(getJevDecision({signal,state:{input:value ?? null},questions:{route}}),signal);
  const answer = response?.answers?.route;
  return mapDecision(config,answer);
}

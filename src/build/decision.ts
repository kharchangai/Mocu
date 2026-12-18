import type { Node } from './system';
import { readValue } from './conditions';
import { raceWithAbort } from '../services/ai/agent/abort';
import type { JevDecisionQuestion } from '../services/ai/tools/decision/Jev_model';

export type Decision = {
  type: 'noul' | 'choice' | 'score';
  question: string;
  path?: string;
  threshold?: number;
  options?: { id: string; label: string }[];
  includeResult?: boolean;
};

export const binary = [{id:'yes',label:'Yes'}, {id:'no',label:'No'}];
export const initialDecision = (): Decision => ({
  type:'choice', question:'', options:['Option A','Option B','Option C'].map((label,i) => ({id:'opt_' + i,label})),
});

export function outputs(config?: Decision) {
  return config?.type === 'noul' ? binary : config?.options ?? [];
}

export function checkBranch(source: Node, branch?: string) {
  const options = source.kind === 'decision' ? outputs(source.decision) : source.kind === 'condition' ? binary : undefined;
  if (options ? !options.some(o => o.id === branch) : branch !== undefined)
    throw new Error('Choose a valid output on ' + source.title);
}

export function validateDecision(config?: Decision): asserts config is Decision {
  if (!config?.question.trim()) throw new Error('Enter a Decision question.');
  const options = outputs(config);
  if (options.length < 2 || options.some(o => !o.id.trim() || !o.label.trim()) ||
      new Set(options.map(o => o.id)).size !== options.length ||
      new Set(options.map(o => o.label.trim().toLowerCase())).size !== options.length)
    throw new Error('Decision needs at least two unique, non-empty options.');
  const threshold = config.threshold ?? 0.5;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error('Threshold must be between 0 and 1.');
}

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
  let index = -1;
  if (config.type === 'noul') {
    const p = answer?.noul ?? answer?.probabilities?.true;
    if (Number.isFinite(p) && p >= 0 && p <= 1) index = p >= (config.threshold ?? 0.5) ? 0 : 1;
  } else if (config.type === 'score') {
    const score = answer?.score;
    if (Number.isFinite(score) && score >= 0 && score <= options.length - 1) index = Math.round(score);
  } else {
    const choice = answer?.choice ?? answer?.selected ?? answer?.value ?? answer?.answer;
    index = options.findIndex(o => o.id === choice);
    if (choice == null) {
      const weights = options.map(o => answer?.probabilities?.[o.id]);
      const best = Math.max(...weights);
      if (weights.every(p => Number.isFinite(p) && p >= 0 && p <= 1) && weights.filter(p => p === best).length === 1)
        index = weights.indexOf(best);
    }
  }
  if (!options[index]) throw new Error('Decision model did not return a valid ' + config.type + ' result.');
  const { id, label } = options[index];
  return { branch:id, label, answer };
}

import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { readSettings } from '../../../store';
import { getChatGptStatus } from '../../../services/ai/chatgpt-account';
import { isReasoningEffort, type GatewayModel, type GatewayReasoningEffort } from '../../../services/ai/model-catalog';

async function defaultAgentModel() {
  const account = isTauri() && await getChatGptStatus();
  return account && account.model || (await readSettings()).expensiveModel;
}

export function AgentThinking({ models, model, value, disabled, onChange }: {
  models: GatewayModel[];
  model?: string | null;
  value?: GatewayReasoningEffort | null;
  disabled?: boolean;
  onChange: (effort: GatewayReasoningEffort | null) => void;
}) {
  const [fallback, setFallback] = useState('');
  useEffect(() => {
    let active = true;
    defaultAgentModel().then(id => { if (active) setFallback(id); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const id = model?.trim() || fallback;
  const selected = models.find(m => m.id === id) ?? models.find(m => m.id === id.replace(/^openai\//, ''));
  const levels = selected?.supportedReasoningEfforts ?? [];
  return <label>Thinking level
    <select disabled={disabled || (!levels.length && !value)} value={value ?? ''}
      onChange={event => onChange(isReasoningEffort(event.target.value) ? event.target.value : null)}>
      <option value="">{levels.length ? 'Model default' : selected ? 'Not supported' : 'Model default'}</option>
      {value && !levels.includes(value) && <option disabled value={value}>{value} (saved)</option>}
      {levels.map(level => <option key={level} value={level}>{level === 'xhigh' ? 'Extra high' : level[0].toUpperCase()+level.slice(1)}</option>)}
    </select>
  </label>;
}

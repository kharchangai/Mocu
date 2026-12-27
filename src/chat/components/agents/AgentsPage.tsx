import { AgentThinking } from './AgentThinking';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { DESKTOP_RESOURCES_CHANGED } from '../../../automation/desktop-events';
import { open } from '@tauri-apps/plugin-dialog';
import { Bot, Download, LoaderCircle, Pencil, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { IntegrationActions, IntegrationEmpty, IntegrationSearch } from '../../../components/IntegrationControls';
import { ResourceDeleteDialog } from '../../../components/ResourceDeleteDialog';
import { listAvailableAgents, type AvailableAgent } from '../../agent/agent-loader';
import type { AgentDefinition } from '../../agent/agent-definition-parser';
import {
  deleteAgentDefinition,
  exportAgentPackage,
  installAgentPackage,
  saveEditedAgent,
} from '../../agent/agent-storage';
import { listGatewayModels, type GatewayModel } from '../../../services/ai/model-catalog';
import './agents.css';

type AgentForm = {
  agentName: string;
  description: string;
  mainInstruction: string;
  agents: string;
  skills: string;
  tools: string;
  extensions: string;
  reasoningEffort: AvailableAgent['reasoningEffort'];
  llm: string;
};

const emptyForm: AgentForm = {
  agentName: '', description: '', mainInstruction: '', agents: '', skills: '', tools: '', extensions: '', llm: '', reasoningEffort:null,
};

function toForm(agent: AvailableAgent): AgentForm {
  return {
    agentName: agent.agentName,
    description: agent.description,
    mainInstruction: agent.mainInstruction,
    agents: agent.agents.join(', '),
    skills: agent.skills.join(', '),
    tools: agent.tools.join(', '),
    extensions: agent.extensions.join(', '),
    reasoningEffort:agent.reasoningEffort,
    llm: agent.llm ?? '',
  };
}

function toDefinition(form: AgentForm, current: AvailableAgent): AgentDefinition {
  const split = (value: string) => [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))];
  return {
    agentName: form.agentName.trim(),
    description: form.description.trim(),
    mainInstruction: form.mainInstruction.trim(),
    agents: split(form.agents),
    skills: split(form.skills),
    tools: split(form.tools),
    toolSelectionConfigured: form.tools !== current.tools.join(', ') ? true : current.toolSelectionConfigured,
    extensions: split(form.extensions),
    reasoningEffort:form.reasoningEffort,
    llm: form.llm.trim() || null,
  };
}

function getError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function AgentsPage() {
  const [modelSuggestions, setModelSuggestions] = useState<GatewayModel[]>([]);
  const [query, setQuery] = useState('');
  const [agents, setAgents] = useState<AvailableAgent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<AvailableAgent | null>(null);
  const [agentToDelete, setAgentToDelete] = useState<AvailableAgent | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [form, setForm] = useState<AgentForm>(emptyForm);

  const loadAgents = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setAgents(await listAvailableAgents());
    } catch (loadError) {
      setError(getError(loadError) || 'Could not load agents.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void loadAgents(); };
    refresh();
    window.addEventListener(DESKTOP_RESOURCES_CHANGED, refresh);
    return () => window.removeEventListener(DESKTOP_RESOURCES_CHANGED, refresh);
  }, [loadAgents]);

  useEffect(() => {
    if (!editing) return;
    let active = true;
    setModelSuggestions([]);
    void listGatewayModels().then(
      (models) => { if (active) setModelSuggestions(models); },
      () => { if (active) setModelSuggestions([]); },
    );
    return () => { active = false; };
  }, [editing]);

  const installAgent = async () => {
    setError(null);
    let selected: string | string[] | null;
    try {
      selected = await open({
        title: 'Install agent package',
        multiple: false,
        directory: false,
        filters: [{ name: 'Agent package', extensions: ['zip'] }],
      });
    } catch (dialogError) {
      setError(getError(dialogError));
      return;
    }
    if (!selected || Array.isArray(selected)) return;

    setBusy(true);
    setBusyMessage('Installing agent package…');
    setNotice(null);
    try {
      const definition = await installAgentPackage(selected);
      setNotice(`“${definition.agentName}” installed.`);
      await loadAgents();
    } catch (installError) {
      setError(getError(installError));
    } finally {
      setBusy(false);
      setBusyMessage(null);
    }
  };

  const beginEdit = (agent: AvailableAgent) => {
    setEditing(agent);
    setForm(toForm(agent));
    setError(null);
    setNotice(null);
  };

  const saveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing || busy) return;
    if (!form.agentName.trim() || !form.mainInstruction.trim()) {
      setError('Agent name and main instruction are required.');
      return;
    }

    setBusy(true);
    setBusyMessage('Saving agent changes…');
    setError(null);
    try {
      const name = form.agentName.trim();
      await saveEditedAgent(editing, toDefinition(form, editing));
      setEditing(null);
      setNotice(`“${name}” updated.`);
      await loadAgents();
    } catch (saveError) {
      setError(getError(saveError));
    } finally {
      setBusy(false);
      setBusyMessage(null);
    }
  };

  const removeAgent = (agent: AvailableAgent) => {
    setAgentToDelete(agent);
    setError(null);
    setNotice(null);
  };

  const confirmRemoveAgent = async () => {
    if (!agentToDelete) return;
    setBusy(true);
    setBusyMessage('Deleting agent…');
    setError(null);
    try {
      await deleteAgentDefinition(agentToDelete);
      setNotice(`“${agentToDelete.agentName}” deleted.`);
      setAgentToDelete(null);
      await loadAgents();
    } catch (deleteError) {
      throw deleteError;
    } finally {
      setBusy(false);
      setBusyMessage(null);
    }
  };

  const updateForm = (key: keyof AgentForm, value: string) => {
    setForm((current) => ({ ...current, ...(key === "llm" ? {reasoningEffort:null} : {}), [key]: value }));
  };

  const exportAgent = async (agent: AvailableAgent) => {
    try {
      const bytes = await exportAgentPackage(agent);
      const archive = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/zip' });
      const url = URL.createObjectURL(archive);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${agent.agentName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')}.zip`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      setError(getError(exportError));
    }
  };

  const search = query.trim().toLocaleLowerCase();
  const visibleAgents = agents.filter((agent) =>
    [agent.agentName, agent.description, agent.llm ?? ''].some((value) => value.toLocaleLowerCase().includes(search)),
  );

  return (
    <section className="agents-page integration-page">
      <header className="agents-page-header">
        <div>
          <h1>Agents</h1>
          <p>Find your agents and edit their instructions, models and tools.</p>
        </div>
        <div className="agents-page-header-actions">
          <button type="button" className="agents-install-button" onClick={() => void installAgent()} disabled={busy}>
            <Upload size={15} /> Install agent
          </button>
          <button type="button" className="agents-refresh-button" onClick={() => void loadAgents()} disabled={isLoading || busy} aria-label="Refresh agents" title="Refresh agents">
            <RefreshCw size={16} className={isLoading ? 'agents-refresh-spin' : ''} />
          </button>
        </div>
      </header>

      <div className="integration-toolbar">
        <IntegrationSearch label="Search agents" query={query} onChange={setQuery} resultLabel={isLoading ? undefined : `${visibleAgents.length} found`} />
      </div>

      {error && !editing ? <p className="agents-message agents-message-error" role="alert">{error}</p> : null}
      {notice ? <p className="agents-message agents-message-success" role="status">{notice}</p> : null}
      {busyMessage ? <p className="agents-operation-status" role="status" aria-live="polite"><LoaderCircle size={15} />{busyMessage}</p> : null}
      {isLoading ? (
        <p className="agents-message">Loading agents...</p>
      ) : visibleAgents.length === 0 ? (
        <IntegrationEmpty title={search ? 'No matching agents' : 'No agents installed'}>
          {!search && (
            <button type="button" className="agents-install-button" onClick={() => void installAgent()} disabled={busy}>
              <Upload size={15} aria-hidden="true" /> Install agent ZIP
            </button>
          )}
        </IntegrationEmpty>
      ) : (
        <div className="agents-grid">
          {visibleAgents.map((agent) => (
            <article className="agent-card" key={agent.path}>
              <div className="integration-card-heading">
                <div className="agent-card-icon"><Bot size={19} aria-hidden="true" /></div>
                <h2>{agent.agentName}</h2>
              </div>
              {agent.description && <p>{agent.description}</p>}
              <div className="agent-card-meta">
                <span className="integration-chip" title={agent.llm ?? undefined}>{agent.llm ?? 'Default model'}</span>
                {agent.reasoningEffort && <span className="integration-chip">Thinking · {agent.reasoningEffort}</span>}
                {agent.skills.length > 0 && <span>{agent.skills.length} {agent.skills.length === 1 ? 'skill' : 'skills'}</span>}
                {agent.extensions.length > 0 && <span>{agent.extensions.length} {agent.extensions.length === 1 ? 'extension' : 'extensions'}</span>}
                {agent.agents.length > 0 && <span>{agent.agents.length} {agent.agents.length === 1 ? 'child agent' : 'child agents'}</span>}
              </div>
              <div className="agent-card-actions">
                <button type="button" className="integration-primary-button" onClick={() => beginEdit(agent)} disabled={busy} aria-label={`Edit ${agent.agentName}`}><Pencil size={14} aria-hidden="true" /> Edit agent</button>
                <IntegrationActions>
                  <button type="button" className="agent-export-button" onClick={() => void exportAgent(agent)} aria-label={`Export ${agent.agentName}`}><Download size={14} aria-hidden="true" /> Export ZIP</button>
                  <button type="button" className="agent-delete-button" onClick={() => void removeAgent(agent)} disabled={busy} aria-label={`Delete ${agent.agentName}`}><Trash2 size={14} aria-hidden="true" /> Delete</button>
                </IntegrationActions>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing ? (
        <div className="agents-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setEditing(null); }}>
          <form className="agents-edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-agent-title" onSubmit={(event) => void saveEdit(event)}>
            <header>
              <h2 id="edit-agent-title">Edit agent</h2>
              <button type="button" className="agents-modal-close" onClick={() => setEditing(null)} disabled={busy} aria-label="Close"><X size={18} /></button>
            </header>
            {error && <p className="agents-message agents-message-error" role="alert">{error}</p>}
            <label>Agent name<input autoFocus value={form.agentName} onChange={(event) => updateForm('agentName', event.target.value)} required /></label>
            <label>Description<textarea rows={2} value={form.description} onChange={(event) => updateForm('description', event.target.value)} /></label>
            <label>Main instruction<textarea rows={7} value={form.mainInstruction} onChange={(event) => updateForm('mainInstruction', event.target.value)} required /></label>
            <label>Model <input value={form.llm} placeholder="Use the default model" list="agent-model-options" onChange={(event) => updateForm('llm', event.target.value)} /></label>
            <AgentThinking models={modelSuggestions} model={form.llm} value={form.reasoningEffort} onChange={reasoningEffort => setForm(current => ({...current, reasoningEffort}))}/>
            <datalist id="agent-model-options">
              {modelSuggestions.map((model) => <option key={model.id} value={model.id} label={model.name} />)}
            </datalist>
            <details className="integration-help">
              <summary>Skills, tools and other resources</summary>
              <p>Separate multiple names with commas.</p>
              <div className="agents-edit-fields">
                <label>Child agents<input value={form.agents} onChange={(event) => updateForm('agents', event.target.value)} /></label>
                <label>Skills<input value={form.skills} onChange={(event) => updateForm('skills', event.target.value)} /></label>
                <label>Tools<input value={form.tools} onChange={(event) => updateForm('tools', event.target.value)} /></label>
                <label>Extensions<input value={form.extensions} onChange={(event) => updateForm('extensions', event.target.value)} /></label>
              </div>
            </details>
            <footer>
              <button type="button" className="agents-cancel-button" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="agents-install-button" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
            </footer>
          </form>
        </div>
      ) : null}

      {agentToDelete ? (
        <ResourceDeleteDialog
          resourceType="Agent"
          resourceName={agentToDelete.agentName}
          description="The saved agent definition and its package files will be permanently removed."
          onCancel={() => setAgentToDelete(null)}
          onConfirm={confirmRemoveAgent}
        />
      ) : null}
    </section>
  );
}

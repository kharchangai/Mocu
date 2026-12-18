import { AgentThinking } from '../chat/components/agents/AgentThinking';
import { useState, useEffect } from 'react';
import { BaseDirectory, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { saveEditedAgent } from '../chat/agent/agent-storage';
import type { AgentDefinition } from '../chat/agent/agent-definition-parser';
import type { GatewayModel } from '../services/ai/model-catalog';
import { connectMcpServer, getMcpServerTools } from '../mcp/manager';
import type { McpToolInfo } from '../mcp/types';
import type { ExtensionManifest } from '../extensions/types/extension';
import { readExtensionCode, saveExtensionEdits } from './resources';
import type { Catalog, Node } from './system';
import { CommandEditor } from './ResourceWorkshop';
export function ResourceEditor({ node, catalog, models, busy, onChange, onUpdated, onError }: {
  node: Node; catalog: Catalog; models: GatewayModel[]; busy: boolean;
  onChange: (patch: Partial<Node>) => void; onUpdated: () => Promise<void>; onError: (message: string) => void;
}) {
  const agent = catalog.agents.find(({ agentName }) => agentName === node.ref);
  const extension = catalog.extensions.find(({ manifest }) => manifest.id === node.ref);
  const skill = catalog.skills.find(({ name }) => name === node.ref);
  const [definition, setDefinition] = useState<AgentDefinition | undefined>(agent && {
    agentName: agent.agentName, description: agent.description, mainInstruction: agent.mainInstruction,
    llm: agent.llm, reasoningEffort:agent.reasoningEffort, agents: agent.agents, skills: agent.skills, tools: agent.tools,
    extensions: agent.extensions, toolSelectionConfigured: agent.toolSelectionConfigured,
  });
  const [manifest, setManifest] = useState<ExtensionManifest | undefined>(extension?.manifest);
  const [editorTab, setEditorTab] = useState('main');
  const [code, setCode] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([]);
  useEffect(() => {
    let active = true;
    const task = node.kind === 'extension' && extension ? readExtensionCode(extension)
      : node.kind === 'skill' && skill ? readTextFile(skill.path, { baseDir: BaseDirectory.AppData }) : null;
    if (task) void task.then((text) => { if (active) setCode(text); }).catch((cause) => { if (active) onError(String(cause)); });
    return () => { active = false; };
  }, [node.kind, node.ref, extension?.manifestPath, skill?.path]); // Refresh only when the inspected resource changes.

  async function save() {
    setSaving(true);
    try {
      if (node.kind === 'agent' && agent && definition) {
        if (!definition.mainInstruction.trim()) throw new Error('Enter agent instructions.');
        await saveEditedAgent(agent, definition);
      }
      if (node.kind === 'extension' && extension && manifest && code !== undefined) await saveExtensionEdits(extension, JSON.stringify(manifest), code);
      if (node.kind === 'skill' && skill && code !== undefined) await writeTextFile(skill.path, code, { baseDir: BaseDirectory.AppData });
      await onUpdated();
      onError('');
    } catch (cause) { onError(String(cause)); }
    finally { setSaving(false); }
  }
  if (node.kind === 'input') return null;
  if (node.kind === 'tool') return <p>{AGENT_TOOL_CATALOG.find(({ name }) => name === node.ref)?.description ?? 'Attach this capability to an agent.'}</p>;
  const disabled = busy || saving;
  if (node.kind === 'mcp') return <div className="build-resource-editor">
    <h2>MCP tool</h2>
    <button disabled={disabled} onClick={async () => {
      setSaving(true);
      try {
        const tools = await getMcpServerTools(node.ref);
        if (!tools.length) await connectMcpServer(node.ref);
        setMcpTools(tools.length ? tools : await getMcpServerTools(node.ref));
        onError('');
      } catch (cause) { onError(String(cause)); }
      finally { setSaving(false); }
    }}>{saving ? 'Discovering…' : 'Discover tools'}</button>
    <label>Tool name<input disabled={disabled} list="build-mcp-tools" value={node.command ?? ''} onChange={(event) => onChange({ command: event.target.value })} /></label>
    <datalist id="build-mcp-tools">{mcpTools.map(({ name }) => <option key={name} value={name} />)}</datalist>
    {mcpTools.find(({ name }) => name === node.command)?.description}
    <small>Provide a JSON object as input. Use MCP settings to approve or enable the server.</small>
  </div>;
  return <div className="build-resource-editor">
    <h2>Saved resource</h2>
    <small>Changes here apply wherever this resource is used.</small>
    {node.kind === 'agent' && definition && <>
      <div className="build-categories">
        <button aria-pressed={editorTab === 'main'} onClick={() => setEditorTab('main')}>Instructions</button>
        <button aria-pressed={editorTab === 'capabilities'} onClick={() => setEditorTab('capabilities')}>Capabilities</button>
      </div>
      {editorTab === 'main' ? <>
      <label>Description<textarea disabled={disabled} value={definition.description} onChange={(event) => setDefinition({ ...definition, description: event.target.value })} /></label>
      <label>System prompt<textarea rows={7} disabled={disabled} value={definition.mainInstruction} onChange={(event) => setDefinition({ ...definition, mainInstruction: event.target.value })} /></label>
      <label>Model<input list="build-models" disabled={disabled} placeholder="Default model" value={definition.llm ?? ''} onChange={(event) => setDefinition({ ...definition, reasoningEffort:null, llm: event.target.value || null })} /></label>
      <AgentThinking models={models} model={definition.llm} value={definition.reasoningEffort} disabled={disabled} onChange={reasoningEffort => setDefinition({...definition,reasoningEffort})}/>
      <datalist id="build-models">{models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</datalist>
      </> : (['agents', 'skills', 'extensions', 'tools'] as const).map((field) => {
        const available = {
          agents: catalog.agents.filter(({ agentName }) => agentName !== definition.agentName).map(({ agentName }) => ({ id: agentName, title: agentName })),
          skills: catalog.skills.map(({ name }) => ({ id: name, title: name })),
          extensions: catalog.extensions.map(({ manifest }) => ({ id: manifest.id, title: manifest.name })),
          tools: AGENT_TOOL_CATALOG.map(({ name }) => ({ id: name, title: name })),
        }[field];
        const selected = field === 'tools' && !definition.toolSelectionConfigured ? available.map(({ id }) => id) : definition[field];
        const entries = [...available, ...selected.filter((id) => !available.some((entry) => entry.id === id)).map((id) => ({ id, title: id }))];
        return <details key={field} className="build-capability"><summary>{field} · {selected.length}</summary>
          {entries.map(({ id, title }) => <label key={id}><span><input type="checkbox" disabled={disabled} checked={selected.includes(id)}
            onChange={(event) => setDefinition({ ...definition, [field]: event.target.checked ? [...selected, id] : selected.filter((item) => item !== id),
              ...(field === 'tools' ? { toolSelectionConfigured: true } : {}) })} /> {title}</span></label>)}
        </details>;
      })}
    </>}
    {node.kind === 'extension' && extension && manifest && <>
      <div className="build-categories">
        <button aria-pressed={editorTab === 'main'} onClick={() => setEditorTab('main')}>Commands</button>
        <button aria-pressed={editorTab === 'code'} onClick={() => setEditorTab('code')}>Code</button>
      </div>
      {editorTab === 'main' ? <>
      <label>Command<select disabled={disabled} value={node.command ?? ''} onChange={(event) => onChange({ command: event.target.value })}><option value="">Choose a command</option>{extension.manifest.commands?.map((command) => <option key={command.id} value={command.id}>{command.title}</option>)}</select></label>
      <small>{extension.manifest.commands?.find(({ id }) => id === node.command)?.description}</small>
      <label>Extension description<textarea disabled={disabled} value={manifest.description} onChange={(event) => setManifest({ ...manifest, description: event.target.value })} /></label>
      <CommandEditor busy={disabled} commands={manifest.commands ?? []} onChange={(commands) => setManifest({ ...manifest, commands })} />
      </> : <label>Entry code<textarea className="build-code" rows={17} disabled={disabled || code === undefined} value={code ?? ''} onChange={(event) => setCode(event.target.value)} /></label>}
    </>}
    {node.kind === 'skill' && skill && <label>SKILL.md<textarea rows={10} disabled={disabled} value={code ?? ''} onChange={(event) => setCode(event.target.value)} /></label>}
    {((node.kind === 'agent' && agent) || (node.kind === 'extension' && extension) || (node.kind === 'skill' && skill))
      ? <button className="build-primary" disabled={disabled || (node.kind !== 'agent' && code === undefined)} onClick={() => void save()}>{saving ? 'Saving…' : 'Save resource'}</button>
      : <p>This resource is unavailable.</p>}
  </div>;
}



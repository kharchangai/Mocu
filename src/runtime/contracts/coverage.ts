import type { AgentToolName } from '../../chat/agent/agent-tool-catalog';
import type { Kind } from '../core/graph';
import type { Source } from '../../triggers/types';

type Coverage={status:'headless'|'gui'|'device-bound'|'interactive'|'unsupported';reason:string};
const headless=(reason:string):Coverage=>({status:'headless',reason});
export const buildCoverage:Record<Kind,Coverage>={
  input:headless('JSON, text and approved snapshot files'),
  condition:headless('Shared condition engine'),
  decision:headless('Pinned text model and shared decision result mapping'),
  tool:headless('Data, snapshot workspace, mediated scheduling and approved host profiles'),
  agent:headless('Portable saved agents, selected skills, delegated agents, pinned child workflows and explicit tools'),
  extension:headless('Registered extension JSON-RPC process or native desktop extension host'),
  skill:headless('Published instruction text; executable resources require a granted host tool'),
  mcp:headless('Managed deployment of HTTPS and portable npm MCP servers; approved host profiles for other compatible transports'),
  system:headless('Immutable nested releases and namespaced checkpoint/effect identities'),
};
export const savedAgentToolCoverage:Record<AgentToolName,Coverage>={
  run_javascript_demo:{status:'interactive',reason:'Legacy preview requires a compatible interactive host or explicit adapter'},
  terminal_executor:headless('Managed Linux isolated terminal with a private workspace; other hosts require an approved fixed-command profile'),
  filesystem:headless('Approved immutable snapshot reads and version-checked proposed changes'),
  documents:headless('Approved snapshot documents namespace; native store requires desktop or profile'),
  notes:headless('Approved snapshot notes namespace; native store requires desktop or profile'),
  perplexity_search:headless('On-demand managed deployment with the saved Perplexity provider'),
  summarize_text:headless('On-demand managed deployment with the saved Summarize LLM'),
  extract_entities:headless('On-demand managed deployment with the saved Extract LLM'),
  extract_typed_fields:headless('On-demand managed deployment with the saved Extractions API'),
  load_skill:headless('Explicitly selected skill text included in portable agent'),
  find_relevant_skills:headless('Selected skill context included; dynamic catalog discovery is desktop-bound'),
  desktop_notification:{status:'device-bound',reason:'Explicitly paired native worker or approved notification adapter'},
  schedule_action:headless('Lease-fenced creation of a schedule for the current or explicitly pinned release'),
  desktop_vision_action:{status:'gui',reason:'Managed Linux graphical session with saved vision provider deployed when needed, or approved native desktop session'},
};
export const triggerCoverage:Record<Source,Coverage>={
  'chat.turn.completed':headless('Explicit authenticated ingress or transferred desktop rule events'),
  'chat.message.user':headless('Explicit authenticated ingress or transferred desktop rule events'),
  'chat.message.assistant':headless('Explicit authenticated ingress or transferred desktop rule events'),
  'chat.message.any':headless('Shared rule source matching'),
  'file.created':headless('Approved project watcher or transferred desktop rule events'),
  'file.modified':headless('Approved project watcher or transferred desktop rule events'),
  'file.deleted':headless('Approved project watcher or transferred desktop rule events'),
  'agent.started':headless('Authenticated or forwarded desktop event'),
  'agent.completed':headless('Authenticated or forwarded desktop event'),
  'agent.failed':headless('Authenticated or forwarded desktop event'),
  'tool.completed':headless('Authenticated or forwarded desktop event'),
  'extension.event':headless('Authenticated connector or forwarded desktop extension event'),
  'system.completed':headless('Durable coordinator completion event'),
  'system.failed':headless('Durable coordinator failure event'),
  'schedule.fired':headless('Server UTC/IANA schedule event'),
  'trigger.completed':headless('Completed rule-linked run event with bounded chain'),
  'memory.updated':headless('Authenticated or forwarded desktop event'),
  'webhook.received':headless('Authenticated binding or rule ingress with deduplication'),
  'custom':headless('Authenticated binding or rule ingress with deduplication'),
};

import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { executeExtensionCommand } from '../extensions/services/extension-service';
import { callMcpTool, connectMcpServer, getMcpServerTools } from '../mcp/manager';
import { dataCommands, invokeDataTool } from '../runtime/core/data-tools';
import { textModelInput } from '../runtime/core/text-model';
import { loadCatalog } from './resources';
import { loadSystems } from './storage';

const resourceKind = z.enum(['agent','skill','extension','tool','mcp','system','input','condition','decision']);
type Resource = { kind:z.infer<typeof resourceKind>; ref:string; name:string; description?:string; command?:string };

export function assistantResources(projectPath: string) {
  return tool(async ({ action, kind, ref, command, query, offset = 0, limit = 25, args, input }, config) => {
    const signal = config?.signal;
    signal?.throwIfAborted();
    const catalog = await loadCatalog();
    signal?.throwIfAborted();
    const systems = loadSystems();
    const items: Resource[] = [
      ...catalog.agents.map(agent => ({ kind:'agent' as const, ref:agent.agentName, name:agent.agentName, description:agent.description })),
      ...catalog.skills.map(skill => ({ kind:'skill' as const, ref:skill.name, name:skill.name, description:skill.description })),
      ...catalog.extensions.flatMap(({ manifest }) => manifest.commands?.length
        ? manifest.commands.map(entry => ({ kind:'extension' as const, ref:manifest.id, name:manifest.name,
          command:entry.id, description:[entry.title,entry.description,manifest.description].filter(Boolean).join(' · ') }))
        : [{ kind:'extension' as const, ref:manifest.id, name:manifest.name, description:manifest.description }]),
      ...catalog.servers.filter(({config}) => config.enabled).map(({config}) => ({kind:'mcp' as const,ref:config.id,name:config.name,description:config.description})),
      ...systems.map(system => ({kind:'system' as const,ref:system.id,name:system.name})),
      ...AGENT_TOOL_CATALOG.map(entry => ({kind:'tool' as const,ref:entry.name,name:entry.name,description:entry.description})),
      ...dataCommands.map(entry => ({kind:'tool' as const,ref:'data',command:entry,name:'Data · ' + entry})),
      {kind:'tool',ref:'model',name:'Text model'},
      {kind:'input',ref:'',name:'Workflow input'},
      {kind:'input',ref:'trigger',name:'Trigger'},
      {kind:'condition',ref:'rule',name:'Condition'},
      {kind:'decision',ref:'decision',name:'Decision'},
    ];
    if (action === 'search') {
      const terms = query?.toLowerCase().trim().split(/\s+/).filter(Boolean) ?? [];
      const matches = items.filter(item => !kind || item.kind === kind).flatMap(item => {
        const labels = [item.name,item.ref,item.command].map(value => value?.toLowerCase() ?? '');
        const description = item.description?.toLowerCase();
        const scores = terms.map(term => labels.includes(term) ? 4 : labels.some(value => value.includes(term)) ? 2
          : description?.includes(term) ? 1 : 0);
        return scores.some(score => score === 0) ? [] : [{item,score:scores.reduce<number>((total,score) => total + score,0)}];
      }).sort((left,right) => right.score - left.score);
      return JSON.stringify({ items:matches.slice(offset,offset + limit).map(item =>
        ({ ...item.item, description:item.item.description?.slice(0,400) })), total:matches.length,
        nextOffset:offset + limit < matches.length ? offset + limit : null });
    }
    if (!kind || ref === undefined) throw new Error('Provide a kind and exact ref from search_build_resources search.');
    const matched = items.filter(item => item.kind === kind && item.ref === ref && (!command || command === item.command || kind === 'tool' || kind === 'mcp'));
    if (!matched.length) throw new Error('Resource or command not found. Search the catalog or inspect the resource.');
    let result: unknown = matched;
    const value = input === undefined ? args : input;
    if (kind === 'tool' && ref === 'data') {
      result = action === 'invoke' ? invokeDataTool(command, value) : {
        commands:dataCommands, input:{ identity:'any value', select:'{value, path}', sum:'number[]', count:'array', parse_json:'JSON string' },
      };
    } else if (kind === 'tool' && ref === 'model') {
      if (action === 'invoke') {
        if (!command) throw new Error('Specify a configured model ID as the command.');
        const {getAsyncLLMByModel} = await import('../services/ai/llm');
        const {prompt,system} = textModelInput.parse(value);
        const model = await getAsyncLLMByModel(command,{maxTokens:1024});
        const reply = await model.invoke([
          ...(system ? [{role:'system',content:system} as const] : []), {role:'user',content:prompt},
        ],{signal});
        result = reply.content;
      } else result = {command:'configured model ID', inputSchema:z.toJSONSchema(textModelInput)};
    } else if (kind === 'tool') {
      const { buildBuiltinTools } = await import('../chat/agent/agent-runner');
      const tools = buildBuiltinTools(projectPath)[ref] ?? [];
      if (action === 'inspect') result = tools.map(entry => ({
        name:entry.name, description:entry.description, inputSchema:entry.schema instanceof z.ZodType
          ? z.toJSONSchema(entry.schema, { unrepresentable:'any' }) : entry.schema,
      }));
      else {
        if (ref === 'terminal_executor') throw new Error('Choose a terminal folder or use the available terminal_executor tool.');
        if (ref === 'filesystem' && !projectPath) throw new Error('Choose a project or terminal folder before using file tools.');
        const entry = command ? tools.find(item => item.name === command) : tools.length === 1 ? tools[0] : undefined;
        if (!entry) throw new Error('Inspect the group and select an exact tool name as command.');
        signal?.throwIfAborted();
        result = await entry.invoke((args ?? {}) as never, { ...config, configurable:{ ...config?.configurable,projectPath } });
      }
    } else if (kind === 'extension') {
      const extension = catalog.extensions.find(({manifest}) => manifest.id === ref)!;
      if (action === 'inspect') result = extension.manifest;
      else {
        if (!command) throw new Error('Select a command from the extension manifest.');
        result = await executeExtensionCommand(extension,command,value,{signal,projectPath});
      }
    } else if (kind === 'mcp') {
      if (action === 'invoke' || command) {
        if (!command) throw new Error('Select a tool by exact command. Inspect the server first.');
        let entries = await getMcpServerTools(ref);
        if (!entries.length || action === 'invoke') {
          await connectMcpServer(ref);
          entries = await getMcpServerTools(ref);
        }
        const entry = entries.find(item => item.name === command);
        if (!entry) throw new Error('MCP command was not discovered. Inspect the server first.');
        const reply = action === 'invoke' ? await callMcpTool(ref,command,args ?? {},{signal}) : undefined;
        if (reply?.isError) throw new Error('MCP tool returned an error: ' + JSON.stringify(reply).slice(0,4000));
        result = reply ?? entry;
      } else {
        await connectMcpServer(ref);
        const entries = await getMcpServerTools(ref);
        result = { items:entries.slice(offset,offset + limit).map(({name,description}) => ({name,description})), total:entries.length };
      }
    } else if (kind === 'agent' && action === 'invoke') {
      const { runAgent } = await import('../chat/agent/agent-runner');
      const agent = catalog.agents.find(item => item.agentName === ref)!;
      if (typeof input !== 'string' || !input.trim()) throw new Error('Provide the message to the saved agent as input.');
      result = await runAgent({ agent, userMessage:input, projectPath, config:{...config, configurable:{
        ...config?.configurable, selectedBuildSystems:[],
      }} });
    } else if (action === 'invoke') {
      throw new Error('This resource cannot be called here. Use manage_build_graph for a workflow or inspect it and attach it to the graph.');
    }
    signal?.throwIfAborted();
    const content = typeof result === 'string' ? result : JSON.stringify(result ?? null);
    const end = offset + 12000;
    if (action === 'invoke' && content.length > 12000) return JSON.stringify({content:content.slice(0,12000), total:content.length, clipped:true});
    if (kind === 'mcp' && !command) return content;
    return content.length > 12000 || offset > 0
      ? JSON.stringify({content:content.slice(offset,end),total:content.length,nextOffset:end < content.length ? end : null})
      : content;
  }, {
    name:'search_build_resources',
    description:'Search installed workflow resources by keywords or kind without loading all definitions. Inspect one exact resource for commands or input schemas; edit_build_resource reads and edits agents, skills and extensions. Invoke one discovered built-in tool, extension command, MCP tool or saved agent if the task calls for it. Inspection does not call resource commands; MCP discovery uses its normal connection approval. For workflows use manage_build_graph.',
    schema:z.object({action:z.enum(['search','inspect','invoke']), kind:resourceKind.optional(),
      query:z.string().optional(), ref:z.string().optional(), command:z.string().optional(),
      offset:z.number().int().nonnegative().optional(), limit:z.number().int().min(1).max(100).optional(),
      args:z.record(z.string(),z.unknown()).optional(), input:z.json().optional() }),
  });
}

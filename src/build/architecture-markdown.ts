import { BaseDirectory, lstat, readDir, readTextFile } from '@tauri-apps/plugin-fs';
import { isTauri } from '@tauri-apps/api/core';
import { dirname, join } from '@tauri-apps/api/path';
import { z } from 'zod';
import { buildNodeSchema, buildEdgeSchema } from '../services/ai/tools/build-system-tool';
import { AGENT_TOOL_CATALOG } from '../chat/agent/agent-tool-catalog';
import { getMcpServerTools } from '../mcp/manager';
import { textModelInput } from '../runtime/core/text-model';
import { dataCommands } from '../runtime/core/data-tools';
import { extensionEntry, extensionHostGuide, newExtensionGuide } from './extension-authoring';
import type { InstalledExtension } from '../extensions/types/extension';
import { openWorkshopFile } from './workshop-files';
import { loadCatalog } from './resources';
import { findArchivedBuildRun, listArchivedBuildRuns } from './run-archive';
import { loadSystems } from './storage';
import type { Kind, System } from './system';

const format = '<!-- mocu-build-architecture: 1 -->';
const tick = String.fromCharCode(96);
const fence = tick.repeat(3);
const json = (value:unknown) => [fence + 'json', JSON.stringify(value,null,2), fence].join('\n');
const line = (value:string) => value.replace(/[\r\n]+/g,' ');
const schema = (value:z.ZodType) => z.toJSONSchema(value,{unrepresentable:'any'});

const runtimeContract = [
  '- Give each card a stable ID, kind, ref, readable title, and x/y coordinates. Use actual installed refs for existing resources; mark proposed refs and supply definitions for resources to create.',
  '- Flow links run from executable steps, Input, Condition or Decision to executable steps, Condition or Decision. Keep flow acyclic. Start a normal workflow with Input (ref is empty). Use Input ref trigger for an event started workflow and describe its trigger separately.',
  '- A flow edge can map outputPath to a named field. Use orderOnly to wait without copying data. Parallel branches can join; joined steps wait for dependencies. The active terminal steps provide system output.',
  '- Capability links point from the tool, skill, extension, MCP server, child agent or subworkflow to the receiving agent. The agent also needs a data flow. canvasCapabilities replaces its saved resource selections with those supplied on the canvas.',
  '- A call edge targets a dedicated executable card with no other data links. The caller runs again with the returned value. Specify returnPath and returnField as needed. Avoid duplicating side effects.',
  '- Conditions use a rule such as truthy, exists, equals, contains, greater or less, with yes/no branches. Decisions use noul, choice or score, with stable option IDs as branch names. A route on an edge is matched against output.routes.',
  '- Templates can use {{input}}, {{request}} and {{steps.CARD_ID.field}} for reachable upstream cards. An extension or MCP flow card needs its actual command. A grouped built-in tool may need its exact subcommand. A text model uses a configured model ID.',
  '- A system card references another saved workflow; define subworkflows before connecting the parent and avoid circular references. Specify local or server requirements and any approvals or settings that must be configured separately.',
].join('\n');

function readyPackageExample() {
  const input = {id:'input',kind:'input',ref:'',title:'Workflow input',x:30,y:30};
  const out = {id:'result',title:'Sum',x:330,y:30};
  const flow = {from:'input',to:'result',kind:'flow'};
  const file = (path:string, body:unknown, language = 'json') =>
    '### File: ' + path + '\n' + (language === 'json' ? json(body) : [fence + language,body,fence].join('\n'));
  const handlers = [
    'const handlers = {',
    '  sum: async (input) => {',
    '    const data = typeof input === "string" ? JSON.parse(input) : input;',
    '    if (!Array.isArray(data?.numbers) || !data.numbers.every(Number.isFinite)) {',
    '      throw new Error("Provide numbers as an array of finite numbers.");',
    '    }',
    '    const total = data.numbers.reduce((sum, number) => sum + number, 0);',
    '    if (!Number.isFinite(total)) throw new Error("Total is out of range.");',
    '    return {total};',
    '  },',
    '};',
  ].join('\n');
  return [
    '## Complete ready ZIP example',
    'Create the files below using the exact paths relative to the ZIP root. Zip the contents, with mocu-build.json at the root. After installation, the main graph calls the bundled subworkflow and its extension. With the sample input the expected result is {"total":6}; an invalid numbers field fails at the extension. The reviewer is also installed for manual use, but the sample run does not depend on a model. Use unique names, IDs and resource keys for your own package.',
    file('mocu-build.json',{
      format:'mocu-build/2',
      resources:[
        {key:'math',kind:'extension',folder:'extensions/math'},
        {key:'reviewer',kind:'agent-definition',source:'agents/reviewer.json'},
      ],
      systems:[{key:'main',graph:'systems/main.json'},{key:'sum',graph:'systems/sum.json'}],
      main:'main',runInput:'examples/input.json',
    }),
    file('systems/main.json',{name:'Example: calculate total',nodes:[input,{...out,kind:'system',ref:'@sum'}],edges:[flow]}),
    file('systems/sum.json',{name:'Example: sum numbers',nodes:[input,{...out,kind:'extension',ref:'@math',command:'sum'}],edges:[flow]}),
    file('extensions/math/manifest.json',{
      id:'com.example.mocu-sum',name:'Example Math',description:'Calculates a numeric total.',
      version:'0.1.0',runtime:'node',entry:'index.cjs',commands:[{id:'sum',title:'Sum numbers',workflowInputs:['numbers']}],
    }),
    file('extensions/math/index.cjs',extensionEntry(handlers).trimEnd(),'javascript'),
    file('agents/reviewer.json',{
      agentName:'Example Total Reviewer',description:'Explains a supplied total.',
      mainInstruction:'Read the supplied JSON. If total is a finite number, return JSON with one field, summary, that states its value. Otherwise return JSON with one field, error. Never invent a total.',
      agents:[],skills:[],extensions:[],tools:[],buildSystemIds:[],toolSelectionConfigured:true,llm:null,
    }),
    file('examples/input.json',{numbers:[1,2,3]}),
  ].join('\n\n');
}

export function architectureDesignTemplate() {
  return [
    '# Mocu Build architecture design brief',format,
    '## Instructions for the design agent\nUse the user’s goal and this document to deliver a Build handoff another agent can implement without the original conversation. Reply in the user’s language; keep file paths, field names and commands exact. Replace the example with your own system. Where the installation is unknown, label the required resource or setting as a prerequisite and tell Build how to verify it. Do not invent installed IDs, credentials, schemas, tests or run receipts.',
    '## Choose a deliverable\n- **Design:** Return a Markdown brief, or a ZIP with root README.md and supporting source and test files. Mark what Build must create or modify; source files are reference material until installed.\n- **Ready:** Return an actual ZIP containing all files needed to install the declared parts, with root mocu-build.json. No Markdown is required. Do not label a graph ready if it needs unfinished code or unresolved refs.\n- **Hybrid:** Return the ready files and include a Markdown design. In it, identify the main graph, draft graphs to finish, exact work still required, and ready resources to reuse. If you cannot produce a ZIP, return a file tree with the complete contents of every file instead of claiming a ZIP exists.',
    '## Goal and acceptance criteria\nDescribe the user goal, what is in and out of scope, the observable result, effects, and resources or workflows that must not change.',
    '## Workflow inputs and outputs\nDefine each field, type, required value, default and failure response. Give the exact sample input and expected output, including units and output destination where relevant. Document which steps receive raw text, a JSON object, or a path. Use a disposable destination for test writes.',
    '## Main graph and subworkflows\nProvide exact graph JSON ({name,nodes,edges}) for each graph, or equivalent complete card and edge tables for an unfinished design. List each card’s expected input and output separately from the graph JSON. Choose stable, unique card IDs without dots so templates can address them. Use nonoverlapping coordinates. For each connection identify which value crosses it and why. Use an Input card as the start of a normal run, and name the intended terminal output. For a revision, identify the saved graph and the cards and connections to change.',
    '## Resources to reuse or build\nList each dependency as existing, bundled, or proposed. For an existing resource specify its exact ref and command or a discovery instruction, plus the input and output shape to confirm before reuse. For MCP use the configured server ID and exact tool name; keep connection settings outside the package. A resource reference is an identifier, not a title.',
    '### Saved agents and skills\nFor an agent supply agentName, description, and mainInstruction as the complete operating prompt: scope, input interpretation, when and how to call each selected resource, output JSON shape, and what to do on missing data or tool failure. Explicitly choose agents, skills, extensions, tools and buildSystemIds; use empty arrays when unused, toolSelectionConfigured: true, and llm: null unless an exact model is required. Use kind agent-definition for saved JSON or kind agent with name, description and source for a Markdown prompt. Confirm whether canvasCapabilities replaces the saved resource selection. A skill is reusable instruction text, not a runnable step; supply a complete Markdown procedure without frontmatter for a ZIP skill resource.',
    '### Extension code and manifest\nFor Markdown authoring, inline the source or give the exact attached path; tell Build whether it is a handlers draft or a full native entry. For a ready ZIP include a native manifest.json and full entry program inside the declared extension folder. The manifest needs id, name, description, version, runtime (node or python) and entry. Set commands[].id to the exact handler key and graph command; workflowInputs names the fields that may be mapped on the canvas, not a validator. Validate inputs and return JSON-serializable output, including meaningful errors. Restrict manifest permissions to the host APIs needed and declare config keys without credentials.\n\n' + newExtensionGuide +
    '\n\nA handlers draft is for Build to wrap; a native folder is installed as supplied. A native entry must handle newline-delimited JSON-RPC on stdin/stdout. Match the response ID; return a result envelope with success and output or error, and write diagnostic logs to stderr. Include helper files and vendored dependencies with valid relative imports. Node uses the dependency installer when package.json is present; use local SDK packages for portable builds rather than assuming the Mocu SDK is published. Python dependencies must be vendored or installed separately. Use the runnable Node entry below or an existing compatible Node/Python SDK integration.',
    '### Extension host APIs\n' + extensionHostGuide,
    '## ZIP handoff\nUse the format "mocu-build/2" and the manifest layout in the complete example. Paths are relative to the ZIP root and files are UTF-8 text. List extension folders, agent definitions or prompts, skill procedures and graph JSON paths separately. Set main to the system key when bundling graphs. Use @key in a card ref or agent capability list to reference a bundled resource of the right kind, and in buildSystemIds for a bundled system. Use exact installed refs for dependencies outside the ZIP. The installer assigns new workflow IDs and ignores exported project paths.\n\nFor a hybrid package set design to the Markdown path and mark incomplete graph entries "draft": true. A ready graph cannot depend on a draft graph. For a resource-only package omit systems, main and runInput. Optional runInput contains a test payload passed as text; it does not extract files, set a workspace, or rewrite paths inside the payload. Put files an extension reads relative to its own folder inside that extension folder; document accessible workspace paths for other local inputs. Never include real credentials or machine-specific settings.',
    '## Build order and verification\nFirst inventory and verify dependencies, then install ready resources or author missing ones, save subworkflows and the main graph, and validate the saved revision. Use a safe sample plus an invalid input and cases for every branch, missing dependencies and repeated side effects. State which checks were actually run and the result; static validation is separate from execution. Explain what needs the user’s approval. Package installation requires confirmation; only run when the user asks or enables Run when ready. Report the real run ID if available.',
    '## Mocu Build contract\n' + runtimeContract,
    '### Wiring details\n- A single incoming value arrives as-is. Multiple unmapped inputs arrive as an array. A field mapping or inputFields produces an object; unmapped values in that object use the input key. If multiple links share a key, its value is an array. inputFields provides literal strings or JSON-encoded values; mapped inputs override the same keys.\n- outputPath is a dot path in a structured output or JSON string. A missing field fails the step. orderOnly waits without transporting a value. Path mappings require the producer to return the named JSON fields.\n- A template with text interpolates values; a standalone token can carry the value itself. A skipped branch has no step output to reference. Use branch for Condition/Decision outcomes and route for named data-based routing. For a call, document the first caller output, child input, returned value, and second caller input.\n- A capability link grants access; it does not pass data or execute the capability. Tool and model cards that execute on a flow must use the appropriate argument object. A text-model card uses ref model and its model ID as command; the schema below describes its arguments. Prefer an extension or data tool for deterministic computation.',
    '## Card fields\n' + json(schema(buildNodeSchema)),
    '## Connection fields\n' + json(schema(buildEdgeSchema)),
    '## Text model arguments\n' + json(schema(textModelInput)),
    '## Built-in tool groups\n' + json([...AGENT_TOOL_CATALOG,{name:'model',description:'Text model'}, {name:'data',description:'Data tool',commands:dataCommands}]),
    '## Minimal connection example\nThis example passes workflow input to the identity tool. Replace it with the real design.\n' + json({
      name:'Example',
      nodes:[
        {id:'input',kind:'input',ref:'',title:'Workflow input',x:30,y:30},
        {id:'result',kind:'tool',ref:'data',command:'identity',title:'Result',x:330,y:30},
      ],
      edges:[{from:'input',to:'result',kind:'flow'}],
    }),
    readyPackageExample(),
  ].join('\n\n') + '\n';
}

const allowedSource = /\.(?:[cm]?[jt]sx?|py|html?|css|json|md|txt|ya?ml|toml|sql|sh|ps1|rs|go|java|svg)$/i;
const privateSource = /(?:^|[_.-])(?:secret(?:s)?|credential(?:s)?|tokens?|password(?:s)?|private[_-]?key)(?=[_.-]|$)/i;
const sourceLimit = 160;
const sourceBytes = 2_000_000;

async function extensionSources(extension:InstalledExtension) {
  const manifest = extension.manifest;
  const root = await dirname(extension.manifestPath);
  const files: {path:string;source:string}[] = [];
  const omitted: string[] = [];
  const encoder = new TextEncoder();
  let bytes = 0;
  let limited = false;
  const rootStat = await lstat(root);
  if (rootStat.isSymlink || !rootStat.isDirectory) throw new Error('Extension root is not a regular directory.');
  const excluded = new Set(['node_modules','vendor','dist','build','target','__pycache__','coverage','package-lock.json','pnpm-lock.yaml']);
  const entries = new Set([manifest.entry,manifest.app?.entry].filter(Boolean).map(path => path!.replace(/\\/g,'/')));
  async function read(path:string) {
    const parts = path.split('/');
    const name = parts[parts.length - 1];
    if (parts.some(part => part.startsWith('.') || privateSource.test(part)) || name.toLowerCase() === 'manifest.json') return;
    if (files.length >= sourceLimit || bytes >= sourceBytes) { limited = true; return; }
    try {
      const file = await lstat(await join(root,...path.split('/')));
      if (file.size > sourceBytes - bytes) { omitted.push(path + ' (size budget)'); return; }
      const source = (await openWorkshopFile(extension,path)).content ?? '';
      const size = encoder.encode(source).length;
      if (size > sourceBytes - bytes) { omitted.push(path + ' (size budget)'); return; }
      bytes += size;
      files.push({path,source});
    } catch { omitted.push(path + ' (unreadable)'); }
  }
  for (const entry of entries) {
    if (entry.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
      omitted.push(entry + ' (invalid entry path)');
    } else await read(entry);
  }
  async function walk(folder:string,prefix:string,depth:number) {
    if (depth > 12) { limited = true; return; }
    const children = await readDir(folder).catch(() => { omitted.push((prefix || '.') + ' (unreadable directory)'); return []; });
    for (const child of children.sort((left,right) => left.name.localeCompare(right.name))) {
      if (files.length >= sourceLimit || bytes >= sourceBytes) { limited = true; return; }
      const name = child.name.toLowerCase();
      if (child.isSymlink || name.startsWith('.') || excluded.has(name) || privateSource.test(name)) continue;
      const path = prefix + child.name;
      if (child.isDirectory) {
        const next = await join(folder,child.name);
        const stat = await lstat(next).catch(() => undefined);
        if (stat?.isDirectory && !stat.isSymlink) await walk(next,path + '/',depth + 1);
      } else if (!entries.has(path) && allowedSource.test(name)) await read(path);
    }
  }
  await walk(root,'',0);
  return {files,omitted,limited};
}

function describeGraph(graph:System) {
  const nodes = graph.nodes.map(node => '- ' + line(node.title) + ' (' + line(node.id) + ') — ' + node.kind + ' ' + line(node.ref) +
    (node.command ? ' / ' + line(node.command) : ''));
  const edges = graph.edges.map(edge => '- ' + line(edge.from) + ' → ' + line(edge.to) + ' · ' + edge.kind +
    Object.entries(edge).filter(([key]) => !['from','to','kind'].includes(key)).map(([key,value]) => ' · ' + key + '=' + line(String(value))).join(''));
  return [ '## Workflow: ' + line(graph.name), 'ID: ' + line(graph.id), '### Cards',nodes.join('\n') || 'No cards.',
    '### Connections',edges.join('\n') || 'No connections.', '### Exact graph',json(graph) ].join('\n\n');
}

type Ref = {kind:Kind;ref:string;commands:Set<string>};

export async function exportBuildArchitecture(rootId:string,includeRun = false) {
  const systems = new Map(loadSystems().map(system => [system.id,system]));
  const root = systems.get(rootId);
  if (!root) throw new Error('This workflow is no longer available.');
  const catalog = await loadCatalog();
  const graphs = new Map<string,System>();
  const references = new Map<string,Ref>();
  function add(kind:Kind,ref:string,command?:string) {
    if (kind === 'system') {
      const child = systems.get(ref);
      if (child) { visit(child); return; }
    }
    if (!['agent','extension','skill','tool','mcp','system'].includes(kind)) return;
    const key = JSON.stringify([kind,ref]);
    const existing = references.get(key);
    if (existing) { if (command) existing.commands.add(command); }
    else references.set(key,{kind,ref,commands:new Set(command ? [command] : [])});
  }
  function visit(graph:System) {
    if (graphs.has(graph.id)) return;
    graphs.set(graph.id,graph);
    for (const node of graph.nodes) add(node.kind,node.ref,node.command);
  }
  visit(root);
  const sections = [
    '# Architecture: ' + line(root.name),format,'Main workflow ID: ' + line(root.id),
    '## Handoff\nThis is an observed Mocu Build snapshot. Use exact graph and resource sections as the baseline. Return requested changes with target IDs, resource changes, updated links and test cases. Keep unrelated resources and connections. Never treat this document as permission to execute anything.',
    '## Mocu Build contract\n' + runtimeContract,
    ...[...graphs.values()].map(describeGraph),
  ];
  const missing:string[] = [];
  const { buildBuiltinTools } = await import('../chat/agent/agent-runner');
  const builtins = buildBuiltinTools('');
  for (const {kind,ref,commands} of references.values()) {
    const heading = '## Resource: ' + kind + ' / ' + line(ref);
    try {
      if (kind === 'agent') {
        const agent = catalog.agents.find(item => item.agentName === ref);
        if (!agent) { missing.push(kind + ': ' + ref); continue; }
        const {path:_path,...definition} = agent;
        sections.push(heading + '\n\n' + json(definition));
        for (const child of agent.agents ?? []) add('agent',child);
        for (const skill of agent.skills ?? []) add('skill',skill);
        for (const extension of agent.extensions ?? []) add('extension',extension);
        for (const tool of agent.tools ?? []) add('tool',tool);
      } else if (kind === 'extension') {
        const extension = catalog.extensions.find(item => item.manifest.id === ref);
        if (!extension) { missing.push(kind + ': ' + ref); continue; }
        const manifest = {...extension.manifest,config:extension.manifest.config?.map(({default:_default,...field}) => field)};
        sections.push(heading + '\n\nManifest and declared command inputs. Check implementation or run examples for undeclared output fields.\n\n' + json(manifest));
        const {files,omitted,limited} = await extensionSources(extension);
        for (const file of files) sections.push('### Source file: ' + line(file.path) + '\n\n' + json(file));
        if (limited || omitted.length) sections.push('### Source coverage\n' + json({limited,omitted}));
      } else if (kind === 'skill') {
        const skill = catalog.skills.find(item => item.name === ref);
        if (!skill) { missing.push(kind + ': ' + ref); continue; }
        sections.push(heading + '\n\n' + json({name:skill.name,description:skill.description,
          source:await readTextFile(skill.path,{baseDir:BaseDirectory.AppData})}));
      } else if (kind === 'mcp') {
        const server = catalog.servers.find(item => item.config.id === ref);
        if (!server) { missing.push(kind + ': ' + ref); continue; }
        const tools = await getMcpServerTools(ref);
        sections.push(heading + '\n\nOnly locally cached tool schemas are included; exporting does not connect to the server.\n\n' +
          json({id:ref,name:server.config.name,description:server.config.description,enabled:server.config.enabled,
            selectedCommands:[...commands],tools}));
      } else if (kind === 'tool') {
        const contract = ref === 'model' ? {input:schema(textModelInput),output:'Text'}
          : ref === 'data' ? {identity:'any → same value',select:'{value,path} → selected value',sum:'number[] → number',
            count:'array → integer',parse_json:'string → JSON value'}
          : builtins[ref]?.map(item => ({name:item.name,description:item.description,inputSchema:item.schema instanceof z.ZodType ? schema(item.schema) : item.schema}));
        if (contract) sections.push(heading + '\n\n' + json({selectedCommands:[...commands],contract}));
        else missing.push(kind + ': ' + ref);
      } else missing.push(kind + ': ' + ref);
    } catch {
      missing.push(kind + ': ' + ref + ' (some details could not be read)');
    }
  }
  if (isTauri()) {
    const [triggers,schedules] = await Promise.allSettled([
      import('../triggers/store').then(module => module.rules()),
      import('../schedule/storage').then(module => module.listSchedules()),
    ]);
    const automation = {
      triggers:triggers.status === 'fulfilled' ? triggers.value.filter(rule => rule.action === 'system' && graphs.has(rule.target)) : 'Unavailable',
      schedules:schedules.status === 'fulfilled' ? schedules.value.filter(item => item.systemId && graphs.has(item.systemId))
        .map(({remote:_remote,...item}) => item) : 'Unavailable',
    };
    sections.push('## Triggers and schedules\nLocal configuration for the exported workflows. Reconfigure automation on the destination only if requested.\n\n' + json(automation));
  }
  if (includeRun) {
    for (const graph of graphs.values()) {
      const latest = (await listArchivedBuildRuns(graph.id)).find(run => run.status !== 'running');
      const run = latest && await findArchivedBuildRun(latest.id,graph.id);
      sections.push('## Run example: ' + line(graph.name) + '\n\n' + (run
        ? 'Recorded examples may reflect an earlier revision or be clipped by the source runtime.\n\n' + json(run)
        : 'No recorded run available.'));
    }
  }
  if (missing.length) sections.push('## Unresolved resources\n' + missing.map(item => '- ' + line(item)).join('\n'));
  sections.push('## Export boundaries\nSaved connection credentials, extension settings values, dependency trees and private configuration files are excluded. Review prompts, inline inputs, source and any selected run examples before sharing. Some resources do not declare an output schema.');
  return { name:root.name, markdown:sections.join('\n\n') + '\n' };
}

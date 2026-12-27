import { confirm } from '@tauri-apps/plugin-dialog';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { installBuildExtension } from '../extensions/services/extension-installer';
import { parseManifest } from '../extensions/services/extension-scanner';
import { buildEdgeSchema, buildNodeSchema } from '../services/ai/tools/build-system-tool';
import { REASONING_EFFORTS } from '../services/ai/reasoning';
import { groups, selectCapabilities, selectionFields } from './agent-capabilities';
import { checkAssistantGraph, graphSnapshot, type assistantGraph } from './assistant-graph';
import type { ArchitectureAttachment } from './architecture-attachment';
import { createBuildResource } from './build-tools';
import { createResource, loadCatalog, resourceSlug, type ResourceDraft } from './resources';
import { BUILD_SYSTEMS_CHANGED, loadSystems, storeSystems } from './storage';
import type { Catalog, System } from './system';
import { workshopFileParts } from './workshop-files';

const key = z.string().regex(/^[a-zA-Z0-9][\w.-]{0,79}$/);
const path = z.string().min(1).max(260);
const name = z.string().trim().min(1).max(100);
const description = z.string().trim().min(1);
const command = z.object({id:z.string().regex(/^[\w.-]+$/), title:name, description:z.string().optional(), workflowInputs:z.array(z.string()).optional()});
const legacyResource = z.object({
  kind:z.enum(['agent','skill','extension']), name, description, source:path,
  assets:z.array(path).max(24).optional(), commands:z.array(command).optional(),
}).strict();
const settings = {
  ...selectionFields, buildSystemIds:z.array(path).optional(),
  model:z.string().trim().min(1).nullish(), reasoningEffort:z.enum(REASONING_EFFORTS).nullish(),
};
const manifest = z.discriminatedUnion('format', [
  z.object({format:z.literal('mocu-build/1'), resources:z.array(legacyResource).max(32), graph:path}).strict(),
  z.object({
    format:z.literal('mocu-build/2'), design:path.optional(), main:key.optional(), runInput:path.optional(),
    resources:z.array(z.discriminatedUnion('kind',[
      z.object({key,kind:z.literal('agent'),name,description,source:path,...settings}).strict(),
      z.object({key,kind:z.literal('agent-definition'),source:path}).strict(),
      z.object({key,kind:z.literal('skill'),name,description,source:path}).strict(),
      z.object({key,kind:z.literal('extension'),folder:path}).strict(),
    ])).max(32).default([]),
    systems:z.array(z.object({key,graph:path,draft:z.boolean().optional()}).strict()).max(32).default([]),
  }).strict(),
]);
const graphSchema = z.object({
  id:z.string().min(1).optional(), name:z.string().trim().min(1).max(150), projectPath:z.string().optional(),
  nodes:z.array(buildNodeSchema.strict()).max(500), edges:z.array(buildEdgeSchema.strict()).max(2000),
}).strict();
const agentDefinition = z.object({
  agentName:name, description, mainInstruction:description, ...settings,
  llm:settings.model, toolSelectionConfigured:z.boolean().optional(),
}).strict().refine(data => data.toolSelectionConfigured !== false, 'Set explicit agent tool selections before packaging.');

type Draft = {kind:'agent'|'skill'|'extension'; name:string; source:string; draft:ResourceDraft};
type Native = {kind:'extension'; name:string; source:string; extension:Catalog['extensions'][number]; files:Map<string,string>};
type Resource = (Draft | Native) & {key:string; ref:string; folder:string};

function unique(values: string[], label: string) {
  if (new Set(values.map(value=>value.toLowerCase())).size !== values.length) throw new Error('Duplicate ' + label + '.');
}

function prepare(files:ReadonlyMap<string,string>, workspace:string) {
  const file = (filePath:string) => {
    const content = files.get(filePath);
    if (content === undefined) throw new Error('Missing package entry: ' + filePath);
    return content.replace(/^\uFEFF/,'');
  };
  const spec = manifest.parse(JSON.parse(file('mocu-build.json')));
  const modern = spec.format === 'mocu-build/2' ? spec : undefined;
  const legacy = spec.format === 'mocu-build/1' ? spec : undefined;
  const graphs = (modern?.systems ?? [{key:'main',graph:legacy!.graph,draft:false}])
    .map(entry => ({...entry,id:crypto.randomUUID(), data:graphSchema.parse(JSON.parse(file(entry.graph)))}));
  const main = modern ? modern.main : 'main';
  const mainId = graphs.find(entry=>entry.key===main)?.id;
  if ((graphs.length || main) && !mainId) throw new Error('Set main to the key of a bundled workflow.');
  if (modern?.runInput && !mainId) throw new Error('runInput requires a bundled main workflow.');
  unique(graphs.map(entry=>entry.key),'system keys');
  unique(graphs.map(entry=>entry.data.name),'workflow names');
  unique(graphs.flatMap(entry=>entry.data.id ? [entry.data.id] : []),'source workflow IDs');
  const design = modern?.design;
  if (design && (!/\.(md|markdown)$/i.test(design) || !file(design).trim())) throw new Error('design must point to a nonempty Markdown brief.');
  if (!graphs.length && !spec.resources.length && !design) throw new Error('Package has no workflows, resources or design.');
  const runInput = modern?.runInput ? file(modern.runInput) : undefined;

  function draftResource(entryKey:string, kind:Draft['kind'], title:string, source:string, draft:ResourceDraft):Resource {
    const slug = resourceSlug(title);
    const folder = kind==='extension' ? 'com.mocu.' + slug : slug;
    return {key:entryKey, kind, name:title, source, draft, folder, ref:kind==='agent' ? title : folder};
  }
  const resources:Resource[] = legacy ? legacy.resources.map(({kind,name:title,description,source,commands,assets}, index) => {
    let content = file(source);
    if (assets?.length) {
      if (kind!=='extension' || content.split('/*MOCU_ASSETS*/').length!==2)
        throw new Error('Provide exactly one /*MOCU_ASSETS*/ placeholder in the extension.');
      content = content.replace('/*MOCU_ASSETS*/', () => JSON.stringify(Object.fromEntries(assets.map(asset => [asset,file(asset)]))));
    }
    return draftResource(String(index),kind,title,source,{description,commands,content});
  }) : modern!.resources.map(entry => {
    if (entry.kind === 'extension') {
      workshopFileParts(entry.folder);
      const prefix = entry.folder + '/';
      const extensionFiles = new Map([...files].filter(([entryPath])=>entryPath.startsWith(prefix))
        .map(([entryPath,content])=>[entryPath.slice(prefix.length),content]));
      const manifestPath = prefix + 'manifest.json';
      const raw = file(manifestPath);
      const extensionManifest = parseManifest(raw,manifestPath);
      const id = extensionManifest.id;
      workshopFileParts(id);
      if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(id)) throw new Error('Invalid extension ID: ' + id);
      for (const entryPath of [extensionManifest.entry, extensionManifest.app?.entry]) {
        if (entryPath === undefined) continue;
        if (!extensionFiles.has(entryPath)) throw new Error('Missing extension entry: ' + prefix + entryPath);
      }
      if (JSON.parse(raw).app !== undefined && !extensionManifest.app) throw new Error('Invalid extension app: ' + id);
      if (extensionFiles.has('package.json')) {
        const npm = JSON.parse(file(prefix + 'package.json'));
        if (!npm || typeof npm !== 'object' || Array.isArray(npm)) throw new Error('Invalid package.json: ' + id);
      }
      for (const item of extensionManifest.commands ?? []) command.parse(item);
      unique((extensionManifest.commands ?? []).map(item=>item.id),'commands in ' + id);
      return {key:entry.key,kind:'extension',name:extensionManifest.name,ref:id,folder:id,source:entry.folder,
        files:extensionFiles,extension:{manifest:extensionManifest,path:entry.folder,manifestPath}};
    }
    if (entry.kind === 'agent-definition') {
      const {agentName,mainInstruction,llm,model,toolSelectionConfigured,...draft} = agentDefinition.parse(JSON.parse(file(entry.source)));
      return draftResource(entry.key,'agent',agentName,entry.source,{...draft,model:model ?? llm ?? undefined,content:mainInstruction});
    }
    const {key:entryKey,kind,name:title,source,...options} = entry;
    const draft:ResourceDraft = kind==='agent'
      ? {...options,content:file(source),model:entry.model ?? undefined}
      : {description:entry.description,content:file(source)};
    return draftResource(entryKey,kind,title,source,draft);
  });
  unique(resources.map(item=>item.key),'resource keys');
  unique(resources.map(item=>item.kind + ':' + item.folder),'resource destinations');
  function resolve(kind:string, ref:string) {
    if (modern && ref.startsWith('@')) {
      const alias = ref.slice(1);
      const id = kind==='system' ? graphs.find(item=>item.key===alias)?.id
        : resources.find(item=>item.kind===kind && item.key===alias)?.ref;
      if (!id) throw new Error('Unknown ' + kind + ' package reference: ' + ref);
      return id;
    }
    return kind==='system' ? graphs.find(item=>item.data.id===ref)?.id ?? ref : ref;
  }
  const systems: System[] = graphs.map(({id,data})=>({
    id,name:data.name,projectPath:workspace,nodes:data.nodes.map(node=>({...node,ref:resolve(node.kind,node.ref)})),edges:data.edges,
  }));
  const draftIds = new Set<string>(graphs.filter(entry=>entry.draft).map(entry=>entry.id));
  const agents:Resource[] = [];
  const active = new Set<string>();
  const visit = (resource:Resource & Draft) => {
    if (agents.includes(resource)) return;
    if (active.has(resource.ref)) throw new Error('Circular agent dependency: ' + resource.ref);
    active.add(resource.ref);
    for (const ref of resource.draft.agents ?? []) {
      const child = resources.find(item=>item.kind==='agent' && item.ref===ref);
      if (child && 'draft' in child) visit(child);
    }
    active.delete(resource.ref);
    agents.push(resource);
  };
  for (const resource of resources) {
    if (!('draft' in resource)) continue;
    const {draft,kind,name:title} = resource;
    const result = createBuildResource.schema.parse({...draft,kind,name:title});
    if (kind==='extension' && !result.commands?.length) throw new Error('Declare extension commands for ' + title);
    unique((result.commands ?? []).map(item=>item.id),'commands in ' + title);
    const singular = {agents:'agent',extensions:'extension',skills:'skill',tools:'tool'};
    for (const group of groups) {
      if (draft[group] && group!=='tools') draft[group] = draft[group].map(ref=>resolve(singular[group],ref));
    }
    if (draft.buildSystemIds) draft.buildSystemIds = draft.buildSystemIds.map(ref=>resolve('system',ref));
  }
  for (const resource of resources) if (resource.kind==='agent' && 'draft' in resource) visit(resource);
  return {design, mainId, runInput, runInputPath:modern?.runInput, resources, systems, graphs, draftIds,
    order:[...resources.filter(item=>item.kind!=='agent'),...agents]};
}

type Package = ReturnType<typeof prepare>;

async function preflight(plan:Package, installed:Catalog, current:System[]) {
  const catalog:Catalog = {agents:[...installed.agents],skills:[...installed.skills],
    extensions:[...installed.extensions],servers:installed.servers};
  for (const resource of plan.resources) {
    const {kind,ref} = resource;
    const match = (value:string) => value.toLowerCase()===ref.toLowerCase();
    if (kind==='agent') {
      if (catalog.agents.some(item=>match(item.agentName))) throw new Error('Agent already installed: ' + ref);
      if ('draft' in resource) catalog.agents.push({agentName:ref,description:resource.draft.description} as Catalog['agents'][number]);
    } else if (kind==='skill') {
      if (catalog.skills.some(item=>match(item.name))) throw new Error('Skill already installed: ' + ref);
      if ('draft' in resource) catalog.skills.push({name:ref,description:resource.draft.description} as Catalog['skills'][number]);
    } else {
      if (catalog.extensions.some(item=>match(item.manifest.id))) throw new Error('Extension already installed: ' + ref);
      catalog.extensions.push('extension' in resource ? resource.extension
        : {manifest:{id:ref,commands:resource.draft.commands}} as Catalog['extensions'][number]);
    }
  }
  checkGraphNames(plan,current);
  const all = [...current,...plan.systems];
  for (const resource of plan.resources) {
    if (resource.kind!=='agent' || !('draft' in resource)) continue;
    selectCapabilities(resource.draft,catalog,resource.ref);
    for (const id of resource.draft.buildSystemIds ?? []) {
      if (!all.some(system=>system.id===id)) throw new Error('Unknown workflow assigned to agent ' + resource.ref + ': ' + id);
    }
  }
  await validateGraphs(plan,all,catalog);
}

function checkGraphNames(plan:Package, current:System[]) {
  for (const graph of plan.systems) {
    if (current.some(saved=>saved.name.toLowerCase()===graph.name.toLowerCase())) throw new Error('Workflow already exists: ' + graph.name);
  }
}

async function validateGraphs(plan:Package, all:System[], catalog:Catalog) {
  for (const graph of plan.systems) {
    if (!plan.draftIds.has(graph.id) && graph.nodes.some(node=>node.kind==='system' && plan.draftIds.has(node.ref)))
      throw new Error('Mark ' + graph.name + ' as a draft because it references a draft workflow.');
    await checkAssistantGraph(graph,all,true,catalog,plan.draftIds);
  }
}

export function packageInstaller(attachment:ArchitectureAttachment, graph:ReturnType<typeof assistantGraph>, options:{
  workspace?:string; onInstalled:(systems:System[], mainId:string|undefined, validated:ReadonlyMap<string,string>)=>void;
}) {
  const files = attachment.files;
  if (!files?.has('mocu-build.json')) return [];
  let plan:Package | undefined;
  let started = false;
  let receipt:string | undefined;
  return [tool(async ({action,input},config) => {
    const signal = config?.signal;
    signal?.throwIfAborted();
    plan ??= prepare(files,options.workspace ?? '');
    if (action==='run') {
      if (!receipt || !plan.mainId) throw new Error('Install a package with a main workflow before running.');
      return graph.invoke({action:'run',id:plan.mainId,input:input ?? plan.runInput ?? ''},config);
    }
    if (action==='install' && receipt) return receipt;
    const summary = {
      design:plan.design, main:plan.graphs.find(item=>item.id===plan!.mainId)?.key, runInput:plan.runInputPath,
      workflows:plan.graphs.map(({key,data,graph,draft})=>({key,name:data.name,graph,draft:!!draft,cards:data.nodes.length,connections:data.edges.length})),
      resources:plan.resources.map(item=>({key:item.key,kind:item.kind,name:item.name,ref:item.ref,source:item.source,
        ...(item.kind==='agent' && 'draft' in item ? {capabilities:Object.fromEntries(groups.map(group=>[group,item.draft[group] ?? []]))} : {}),
        ...('files' in item ? {files:item.files.size,installsNpmDependencies:item.files.has('package.json'),permissions:item.extension.manifest.permissions} : {}),
      })),
    };
    if (action==='preview' && receipt) return JSON.stringify(summary);
    if (started) throw new Error('Installation already attempted. Inspect its receipt before making further changes.');
    await preflight(plan,await loadCatalog(),loadSystems());
    signal?.throwIfAborted();
    if (action==='preview') return JSON.stringify(summary);
    if (!plan.systems.length && !plan.resources.length) throw new Error('This ZIP only contains a design. Read it and use the normal Build tools.');
    if (started) throw new Error('Installation already attempted. Inspect its receipt before making further changes.');
    started = true;
    const approved = await confirm([
      'Install resources and workflows from ' + attachment.name + '?',
      ...summary.resources.map(item => item.kind + ': ' + item.ref + ' (' + item.source + ')' +
        ('installsNpmDependencies' in item && item.installsNpmDependencies ? ' — runs npm install' : '')),
      ...summary.workflows.map(item => 'Workflow: ' + item.name),
      'Extensions and their dependencies can execute code with your account permissions.',
    ].join('\n'),{title:'Install Build package',kind:'warning'});
    if (!approved) throw new Error('Package installation declined. Leave the supplied package resources uninstalled.');
    const installed:{key:string;kind:string;ref:string}[] = [];
    try {
      await preflight(plan,await loadCatalog(),loadSystems());
      for (const resource of plan.order) {
        signal?.throwIfAborted();
        const {key,kind,ref} = resource;
        if ('files' in resource) await installBuildExtension(ref,resource.files);
        else await createResource(kind,resource.name,resource.draft);
        installed.push({key,kind,ref});
      }
      signal?.throwIfAborted();
      const before = loadSystems();
      const catalog = plan.systems.length ? await loadCatalog() : undefined;
      const all = [...before,...plan.systems];
      checkGraphNames(plan,before);
      if (catalog) await validateGraphs(plan,all,catalog);
      signal?.throwIfAborted();
      if (plan.systems.length) {
        if (JSON.stringify(before)!==JSON.stringify(loadSystems())) throw new Error('Saved workflows changed during package validation.');
        storeSystems(all);
      }
      const snapshots = new Map(plan.systems.filter(item=>!plan!.draftIds.has(item.id))
        .map(item=>[item.id,graphSnapshot(item,all)]));
      receipt = JSON.stringify({installed,mainId:plan.mainId,design:plan.design,
        workflows:plan.graphs.map(({key,id,data,draft})=>({key,id,name:data.name,draft:!!draft}))});
      options.onInstalled(plan.systems,plan.mainId,snapshots);
      return receipt;
    } catch (error) {
      throw new Error('Package installation stopped. Installed resources: ' + JSON.stringify(installed) + '. ' + String(error));
    } finally {
      if (installed.length || receipt) window.dispatchEvent(new Event(BUILD_SYSTEMS_CHANGED));
    }
  },{
    name:'install_build_package',
    description:'Preview or install declared ready resources and workflows in the attached ZIP. Preview is read-only. Install only if the current user asks to install or build using the bundled resources. A hybrid design may require further authoring after installation. Run only when the user requests it, after finishing the design; run uses the current saved main workflow, with the optional input override or bundled runInput.',
    schema:z.object({action:z.enum(['preview','install','run']),input:z.string().optional()}),
  })];
}

const { spawn } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const readline = require('node:readline')
const { createHash } = require('node:crypto')
const adapter = path.join(process.env.APPDATA || path.join(require('node:os').homedir(),'AppData','Roaming'), 'npm/node_modules/@agentclientprotocol/codex-acp/dist/index.js')
const active = new Map()
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
async function connect(onEvent = () => {}, approve = async () => null) {
  const child = spawn(process.execPath, [adapter], { windowsHide: true, stdio: ['pipe','pipe','ignore'] })
  const pending = new Map()
  let sequence = 0
  let denied = false
  function fail() {
    for (const task of pending.values()) task.reject(Error('ACP disconnected'))
    pending.clear()
  }
  child.on('error', fail)
  child.on('exit', fail)
  child.stdin.on('error', fail)
  function send(message) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0', ...message}) + '\n')
  }
  readline.createInterface({input: child.stdout}).on('line', line => {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.method === 'session/request_permission') {
      approve(msg.params).catch(()=>null).then(optionId=>{
        if (!optionId) denied = true
        const outcome = optionId ? {outcome:'selected',optionId} : {outcome:'cancelled'}
        send({id:msg.id,result:{outcome}})
      })
    } else if (msg.method && msg.id != null) {
      send({id:msg.id,error:{code:-32601,message:'Unsupported'}})
    } else if (msg.method) onEvent(msg)
    else {
      const task = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) task?.reject(Error(msg.error.message))
      else task?.resolve(msg.result)
    }
  })
  function call(method, params = {}) {
    return new Promise((resolve,reject) => {
      const id = ++sequence
      pending.set(id,{resolve,reject})
      send({id,method,params})
    })
  }
  child.on('close',()=>clearTimeout(timer))
  const close = () => {
    child.stdin.end()
    const grace = setTimeout(()=>{if(child.exitCode===null && !child.killed)child.kill()},5000)
    grace.unref()
    child.once('close',()=>clearTimeout(grace))
  }
  const timer = setTimeout(() => child.kill(), 840000)
  timer.unref()
  try {
    const info = await call('initialize',{protocolVersion:1,clientCapabilities:{_meta:{jetbrains:{air:{version:1,capabilities:['sessionIndex','sessionRewind','asyncTasks','goal','subagent','nativeSubagentSessions','modelList','knownModels','recommendedValue','reasoningEfforts','contextCompaction','commandAction','agentFileChangeReportRequest']}}}}})
    if (info.protocolVersion !== 1 || !info.agentCapabilities) throw Error('Unsupported ACP')
    return {call,close,info,send,get denied(){return denied}}
  } catch (e) {
    close()
    throw e
  }
}
async function list(client,{query='',offset=0}={},id) {
  if (!Number.isSafeInteger(offset) || offset<0 || typeof query !== 'string') throw Error('Use a text query and non-negative offset')
  const chats = []
  let cursor
  do {
    const page = await client.call('session/list',cursor ? {cursor} : {})
    for (const row of page.sessions) {
      if (id && row.sessionId === id) return row
      if (!id && [row.title,row.cwd,row.sessionId].some(v=>v?.toLowerCase().includes(query.toLowerCase()))) {
        chats.push({sessionId:row.sessionId,title:row.title || '',cwd:row.cwd,project:path.basename(row.cwd),lastActivity:row.updatedAt,updatedAt:row.updatedAt})
      }
    }
    cursor = page.nextCursor
  } while (cursor && (id || chats.length <= offset+30))
  if (id) throw Error('Session unavailable')
  return {chats:chats.slice(offset,offset+30),nextOffset:chats.length>offset+30?offset+30:null,nextAction:'ask'}
}
function isInside(root,folder) {
  try {
    const relative = path.relative(fs.realpathSync(root),fs.realpathSync(folder))
    return !relative.startsWith('..'+path.sep) && relative !== '..' && !path.isAbsolute(relative)
  } catch {
    return false
  }
}

async function resolveProject(client,sessionId,cwd,project) {
  try {
    const record = await client.call('_session/batch_get',{sessionIds:[sessionId]})
    const row = record.sessions.find(item=>item.sessionId===sessionId)
    if (row?.cwd) return row
    return await list(client,{},sessionId)
  } catch (error) {
    if (project) throw Error('Cannot verify session project')
    if (error.message !== 'Session unavailable' || !cwd || !path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) throw error
    // Older sessions can be readable by exact ID but absent from the ACP index.
    await client.call('_session/read',{sessionId})
    return {sessionId,cwd}
  }
}
async function execute(command,input={},approve,context={}) {
  const interactive = ['ask_interactive','new_chat_interactive'].includes(command)
  if (interactive) command = command.replace('_interactive','')
  input ??= {}
  let {requestId,sessionId,prompt,cwd} = input
  if (typeof sessionId === 'string') sessionId = sessionId.toLowerCase() || undefined
  const base = {requestId:requestId??null,sessionId:sessionId??null,status:'error',answer:null,error:null}
  const fromApp = context?.source === 'app-ui'
  const project = context?.projectPath
  const callerKey = hash([context?.source,context?.chatId,project])
  const events = []
  let streaming = false
  let answer = ''
  let file
  let digest
  let client
  let createdSession
  let sent = false
  try {
    // The app knows its requestId before session/new provides the new ID.
    if (!sessionId && fromApp && requestId && ['progress','cancel','steer','consent','stop_task'].includes(command)) {
      for (const [id,turn] of active) {
        if (turn.created && turn.requestId===requestId && turn.callerKey===callerKey) sessionId=base.sessionId=id
      }
    }
    if (command === 'consent') {
      const turn = active.get(sessionId)
      if (!fromApp || !turn?.decision || turn.requestId !== requestId || turn.callerKey !== callerKey || turn.decision.id !== input.id) throw Error('No matching permission')
      turn.decision.finish(input.allow === true)
      return {accepted:true}
    }
    if (command === 'stop_task' || command === 'progress' || command === 'cancel' || command === 'steer') {
      const turn = active.get(sessionId)
      if (!turn?.client || turn.requestId !== requestId || turn.callerKey !== callerKey) throw Error('No matching turn')
      if (command === 'stop_task' && !input.asyncTaskId) throw Error('Explicit asyncTaskId required')
      if (command === 'stop_task') return await turn.client.call('_session/async_task/stop',{sessionId,asyncTaskId:input.asyncTaskId})
      if (command === 'cancel') turn.decision?.finish(false)
      if (command === 'cancel') turn.client.send({method:'session/cancel',params:{sessionId}})
      if (command === 'steer' && !prompt?.trim()) throw Error('A steering prompt is required')
      if (command === 'steer') {
        const response = await turn.client.call('_session/steering',{sessionId,prompt:[{type:'text',text:prompt}]})
        if (response?.accepted === false || response?.status === 'promptRequired') throw Error('Steering unavailable. Send a separate turn after completion.')
      }
      return {...base,status:'running',events:turn.events.slice(input.offset || 0),permission:fromApp?turn.decision?.details:undefined}
    }
    if (sessionId && !uuid.test(sessionId)) throw Error('Invalid sessionId')
    if (command === 'new_chat' || command === 'ask') {
      if (input.settings?.mode && (!fromApp || !['read-only','workspace-write'].includes(input.settings.mode))) throw Error('Restricted app modes only')
      if (!fromApp && (input.settings?.collaboration_mode || input.settings?.['fast-mode'])) throw Error('Select service and collaboration preferences in the app')
      if (project && cwd && !isInside(project,cwd)) throw Error('Outside caller project')
      if (input.ephemeral && command !== 'new_chat') throw Error('Temporary sessions require new_chat')
      if (input.ephemeral && !fromApp) throw Error('Temporary sessions require the app')
      if (input.profile && !sessionId) throw Error('Select an explicit sessionId')
      if (command === 'new_chat' && sessionId) throw Error('New chat cannot target an existing session')
      if ((command === 'ask' && !uuid.test(sessionId)) || typeof requestId !== 'string' || !requestId.trim() || typeof prompt !== 'string' || !prompt.trim()) throw Error('Explicit sessionId, requestId and prompt required')
      if (sessionId && active.has(sessionId)) return {...base,status:'busy',error:'Session busy'}
      const dir = path.join(__dirname,'.state')
      fs.mkdirSync(dir,{recursive:true})
      const target = path.join(dir,hash([sessionId || 'new',requestId])+'.json')
      digest = hash(input.images || input.settings || input.resources || cwd || input.ephemeral ? [prompt,input.images,input.settings,input.resources,cwd,input.ephemeral] : ['prompt-only',prompt])
      if (fs.existsSync(target)) {
        const old = JSON.parse(fs.readFileSync(target,'utf8'))
        if (old.project && old.project !== hash(project || '')) throw Error('Outside caller project')
        if (old.digest !== digest) throw Error('requestId conflict')
        if (old.result.status === 'unknown' || old.until > Date.now()) return old.result
        fs.unlinkSync(target)
      }
      fs.writeFileSync(target,JSON.stringify({digest,project:hash(project || ''),result:{...base,status:'unknown',error:'Check before retry'}}),{flag:'wx'})
      file = target
      if (sessionId) active.set(sessionId,{callerKey,requestId,events})
    }
    client = await connect(({method,params})=>{
      if (!streaming || method !== 'session/update' || params.sessionId !== sessionId) return
      const u = params.update
      if (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') answer += u.content.text
      const event = {type:u.sessionUpdate,toolCallId:u.toolCallId,status:u.status}
      if (u.sessionUpdate === 'agent_message_chunk') event.text = u.content.text
      if (u.sessionUpdate === 'agent_message_chunk' && u.content.type==='image') event.image = u.content
      if (u.sessionUpdate === 'tool_call_update') event.output = u.content?.filter(c=>c.type==='content' && c.content?.type==='text').map(c=>c.content.text.slice(0,2000))
      if (u.sessionUpdate === 'plan') event.entries = u.entries
      if (u.sessionUpdate === 'available_commands_update') event.commands = u.availableCommands
      if (u.sessionUpdate === 'usage_update') event.usage = u
      if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
        event.title = u.title
        event.kind = u.kind
        event.locations = u.locations
        event.diffs = u.content?.filter(c=>c.type==='diff')
      }
      if (u._meta?.jetbrains?.air) {
        const {asyncTaskId,subagent,cursorId} = u._meta.jetbrains.air
        Object.assign(event,{asyncTaskId,subagent,cursorId})
      }
      events.push(event)
      if (context?.toolCallId && (event.text || event.title)) {
        const params = {toolCallId:context.toolCallId,toolName:'Codex ACP',text:event.text || event.title}
        console.log(JSON.stringify({jsonrpc:'2.0',method:'mocu.extension.activity',params}))
      }
    },async params=>{
      if (!fromApp) return interactive ? approve?.(params) : null
      const turn = active.get(sessionId)
      const once = params.options.find(o=>o.kind==='allow_once')
      if (!turn || !once || turn.decision) return null
      const id = require('node:crypto').randomUUID()
      const accepted = await new Promise(resolve=>{
        const timer = setTimeout(()=>finish(false),85000)
        function finish(value) {
          clearTimeout(timer)
          delete turn.decision
          resolve(value)
        }
        turn.decision = {id,finish,details:{id,title:params.toolCall.title,locations:params.toolCall.locations}}
      })
      return accepted ? once.optionId : null
    })
    if (command === 'project_options' && project && !isInside(project,cwd)) throw Error('Outside caller project')
    if (command === 'project_options' && cwd && path.isAbsolute(cwd)) return await client.call('session/options',{cwd,mcpServers:[]})
    if (command === 'list_chats') {
      const result = await list(client,input)
      if (project) result.chats = result.chats.filter(item=>item.cwd && isInside(project,item.cwd))
      if (!project && !result.chats.length && uuid.test(input.query)) {
        const sessionId = input.query.toLowerCase()
        const metadata = await client.call('_session/read',{sessionId})
        result.chats.push({sessionId,title:metadata.title || sessionId,cwd:metadata.cwd || '',requiresProject:!metadata.cwd})
      }
      return result
    }
    if (command === 'login' && fromApp) {
      const method = client.info.authMethods.find(m=>m.id==='chatgpt')
      if (!method) throw Error('ChatGPT sign-in unavailable')
      await client.call('authenticate',{methodId:method.id})
      return {authenticated:true}
    }
    if (command === 'quota') return await client.call('quota/status')
    if (command === 'connection') {
      const auth = await client.call('authentication/status')
      return {...client.info,authenticated:auth.authenticated ?? auth.isAuthenticated ?? Boolean(auth.account || auth.email || (auth.type && auth.type !== 'none'))}
    }
    if (command === 'new_chat') {
      if (input.ephemeral && !client.info.agentCapabilities.sessionCapabilities?._meta?.ephemeral) throw Error('Temporary chat unavailable')
      if (context?.projectPath && path.relative(fs.realpathSync(context.projectPath),fs.realpathSync(cwd))) throw Error('Choose the caller project')
      if (sessionId || !prompt?.trim() || !requestId?.trim()) throw Error('New chat requires first prompt and requestId')
      if (!path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) throw Error('Absolute project directory required')
      const created = createdSession = await client.call('session/new',{cwd,mcpServers:[],_meta:{codex:{ephemeral:input.ephemeral===true}}})
      if (!uuid.test(created.sessionId)) throw Error('Adapter did not return a valid sessionId')
      sessionId = base.sessionId = created.sessionId
      active.set(sessionId,{callerKey,requestId,events,client,created:true})
    }
    if (!sessionId) throw Error('Session required')
    if (['archive','unarchive','rewind','rename','fork'].includes(command) && !fromApp) throw Error('Use the Mocu ACP app for history changes')
    if (command === 'unarchive' && sessionId) return await client.call('_session/unarchive',{sessionId})
    const row = command === 'new_chat' || (command === 'history' && !context?.projectPath) ? {cwd} : await resolveProject(client,sessionId,cwd,project)
    if (project && !isInside(project,row.cwd)) throw Error('Outside caller project')
    if (command === 'rename' && input.title?.trim()) return await client.call('_session/rename',{sessionId,title:input.title})
    if (command === 'archive') return await client.call('_session/archive',{sessionId})
    if (command === 'fork') return await client.call('session/fork',{sessionId,cwd:row.cwd,mcpServers:[]})
    if (command === 'history') {
      const updates = []
      const reader = await connect(msg=>{
        if (msg.method==='session/update' && msg.params.sessionId===sessionId) updates.push(msg.params.update)
      })
      try {
        const metadata = await reader.call('_session/read',{sessionId,cwd:row.cwd})
        return {metadata,updates}
      } finally { reader.close() }
    }
    if (command === 'options') return await client.call('session/options',{sessionId,cwd:row.cwd})
    if (command !== 'ask' && !['new_chat','goal','rewind'].includes(command)) throw Error('Unsupported command')
    const session = command === 'new_chat' ? createdSession : await client.call('session/resume',{sessionId,cwd:row.cwd,mcpServers:[]})
    if (session.sessionId && session.sessionId !== sessionId) throw Error('Session mismatch')

    if (command === 'goal' && !fromApp) throw Error('Set goals explicitly in the app')
    if (command === 'goal') return await client.call('_session/goal',{sessionId,action:input.action,objective:input.objective})
    if (command === 'rewind' && input.cursorId) return await client.call('_session/rewind',{sessionId,cursorId:input.cursorId})
    if (command === 'rewind') throw Error('Explicit cursorId required')
    for (const [configId,value] of Object.entries(input.settings ?? {})) {
      const option = session.configOptions?.find(o=>o.id===configId)
      if (configId === 'mode') {
        if (!fromApp || !option || !['read-only','workspace-write'].includes(value)) throw Error('Select a restricted mode in the app')
      } else if (!option || !['model','reasoning_effort','fast-mode','collaboration_mode'].includes(configId)) throw Error('Unsupported setting')
      await client.call('session/set_config_option',{sessionId,configId,value})
    }
    active.get(sessionId).client = client
    streaming = true
    const blocks = [{type:'text',text:prompt},...(input.images??[]).map(({data,mimeType})=>{
      if (!client.info.agentCapabilities.promptCapabilities.image || !/^image\/(png|jpeg|webp)$/.test(mimeType)) throw Error('Unsupported image')
      return {type:'image',data,mimeType}
    })]
    for (const resource of input.resources ?? []) {
      if (!client.info.agentCapabilities.promptCapabilities.embeddedContext || typeof resource.text !== 'string') throw Error('Embedded text required')
      const uri = new URL(resource.uri)
      if (uri.username || uri.password || !['file:','mocu:'].includes(uri.protocol)) throw Error('Unsupported resource URI')
      blocks.push({type:'resource',resource:{uri:uri.href,text:resource.text,mimeType:'text/plain'}})
    }
    sent = true
    const result = await client.call('session/prompt',{sessionId,prompt:blocks})
    if (client.denied) return {...base,status:'needs_approval',error:'Permission required'}
    if (result.stopReason === 'cancelled') return {...base,status:'cancelled',error:'Cancelled'}
    if (result.stopReason !== 'end_turn' || !answer.trim()) return {...base,status:result.stopReason,error:'Incomplete response'}
    const output = {...base,status:'completed',answer,usage:result.usage}
    if (input.ephemeral) {
      fs.writeFileSync(file,JSON.stringify({digest,project:hash(project || ''),result:{...base,status:'completed',error:'Temporary response is not retained'},until:Date.now()+600000}))
      return output
    }
    if (!file) return output
    const temp = file+'.tmp'
    fs.writeFileSync(temp,JSON.stringify({digest,project:hash(project || ''),result:output,until:Date.now()+600000}))
    fs.renameSync(temp,file)
    return output
  } catch (e) {
    const busy = /locked|busy|writer lock|in use by another/i.test(e.message)
    const detail = e.message.replace(/Bearer\s+\S+|sk-[\w-]{10,}|https?:\/\/\S+|[\w.+-]+@[\w.-]+/gi,'[redacted]').slice(0,180)
    return {...base,status:busy?'busy':sent?'unknown':'error',error:busy?'Session busy':sent?'Check history before retry':detail}
  } finally {
    client?.close()
    if (file) {
      active.get(sessionId)?.decision?.finish(false)
      active.delete(sessionId)
      if (!sent && fs.existsSync(file)) fs.unlinkSync(file)
    }
  }
}
module.exports = {execute,connect}
if (require.main === module) {
  const replies = new Map()
  function permission(command,context) {
    return async ({toolCall,options})=>{
      const once = options.find(o=>o.kind==='allow_once')
      if (!context?.chatId || !once) return null
      const id = require('node:crypto').randomUUID()
      const response = await new Promise(resolve=>{
        const timer = setTimeout(()=>finish(null),90000)
        function finish(value) {
          clearTimeout(timer)
          replies.delete(id)
          resolve(value)
        }
        replies.set(id,finish)
        const params = {
          command,context,title:'Codex ACP · '+toolCall.kind,
          message:[toolCall.title,...(toolCall.locations??[]).map(l=>l.path)].join('\n'),
          inputEnabled:false,
          buttons:[{id:'deny',label:'رد',variant:'danger'},{id:'accept',label:'فقط این بار',variant:'primary'}]
        }
        console.log(JSON.stringify({jsonrpc:'2.0',id,method:'mocu.extension.interact',params}))
      })
      return response?.actionId==='accept' ? once.optionId : null
    }
  }
  readline.createInterface({input:process.stdin}).on('line',async line=>{
    let id
    try {
      const request = JSON.parse(line)
      id = request.id
      if (!request.method) return replies.get(id)?.(request.result)
      if (request.method !== 'extension.execute') throw Error()
      const output = await execute(request.params.command,request.params.input,permission(request.params.command,request.params.context),request.params.context)
      console.log(JSON.stringify({jsonrpc:'2.0',id,result:{success:true,output}}))
    } catch {
      console.log(JSON.stringify({jsonrpc:'2.0',id,result:{success:false,error:'Invalid request'}}))
    }
  })
}

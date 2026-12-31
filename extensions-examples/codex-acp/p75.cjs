const { execute } = require('../com.mocu.codex-bridge/index.cjs')
const { randomUUID } = require('node:crypto')
const readline = require('node:readline')

async function transform(input) {
  if (input?.probe !== 'P75') throw Error('Explicit P75 test only')
  const result = await execute('ask', {
    sessionId: require('./p75.json').sessionId,
    requestId: input.requestId || randomUUID(),
    cwd: require('./p75.json').cwd,
    prompt: 'P75 from Mocu Codex Probe. Reply only with P75 and the exact team completion event from our previous discussion. No tools or further tests.'
  })
  const resume = {
    status: result.status === 'completed' ? 0 : 1,
    error: result.error,
    out: result.answer || '',
    stderr: ''
  }
  return {...result, resume, proxy:{status:null,out:'',stderr:'',error:'Retired. Use connection over ACP.'}}
}

module.exports = {transform}
if (require.main === module) {
  readline.createInterface({input:process.stdin}).on('line',async line=>{
    let id
    try {
      const rpc = JSON.parse(line)
      id = rpc.id
      if (rpc.method !== 'extension.execute' || rpc.params.command !== 'transform') throw Error('Unknown command')
      const output = await transform(rpc.params.input)
      console.log(JSON.stringify({jsonrpc:'2.0',id,result:{success:true,output}}))
    } catch (e) {
      console.log(JSON.stringify({jsonrpc:'2.0',id,result:{success:false,error:e.message}}))
    }
  })
}

import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const text = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Provide '+label+'.');
  return value.trim();
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function invokeProviderTool(command, input, profile, signal) {
  if (!object(input) || !profile?.model || !profile?.key) throw new Error('Invalid tool input or provider configuration.');
  const endpoint = new URL(profile.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('Tool provider must use HTTPS.');
  let payload;
  switch (command) {
    case 'model_chat': {
      if (!Array.isArray(input.messages) || !Array.isArray(input.tools)) throw new Error('Invalid model request.');
      payload = {model:profile.model,max_tokens:1024,messages:input.messages};
      if(input.reasoningEffort)payload.reasoning={effort:input.reasoningEffort};
      if(input.tools.length)payload.tools=input.tools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description??tool.ref+'/'+tool.command,parameters:tool.inputSchema??{type:'object',additionalProperties:true}}}));
      break;
    }
    case 'perplexity_search':
      payload = { model: profile.model, messages: [
        { role: 'system', content: 'You are a precise web search assistant. Search the web and provide a factual, clear, and up-to-date summary answering the user’s query. Provide links or sources if available.' },
        { role: 'user', content: text(input.query, 'a search query') },
      ] };
      break;
    case 'summarize_text': {
      const instructions = typeof input.instructions === 'string' ? input.instructions.trim() : '';
      const system = 'Summarize the supplied text faithfully. Preserve important facts, decisions, names, dates, numbers, and caveats. Do not add information that is not present in the source.';
      payload = { model: profile.model, messages: [
        { role: 'system', content: system+(instructions?'\n\nAdditional summary requirements from the agent: '+instructions:'') },
        { role: 'user', content: text(input.text, 'non-empty text to summarize') },
      ] };
      break;
    }
    case 'extract_entities': {
      if (!object(input.entities) || !Object.keys(input.entities).length || Object.values(input.entities).some(value => typeof value !== 'string')) throw new Error('Define at least one named entity with a description.');
      const scaledown = { entities: input.entities };
      if (input.threshold !== undefined) {
        if (typeof input.threshold !== 'number' || input.threshold < 0 || input.threshold > 1) throw new Error('Threshold must be between 0 and 1.');
        scaledown.threshold = input.threshold;
      }
      if (input.top_n !== undefined) {
        if (!Number.isInteger(input.top_n) || input.top_n < 1) throw new Error('top_n must be a positive integer.');
        scaledown.top_n = input.top_n;
      }
      payload = { model: profile.model, messages: [{ role: 'user', content: text(input.text, 'non-empty text to inspect') }], provider: { options: { scaledown } } };
      break;
    }
    case 'extract_typed_fields': {
      const validTypes = ['text','number','date','datetime','time','duration','list','estimate','forecast'];
      if (!(typeof input.state === 'string' && input.state.trim() || Array.isArray(input.state) && input.state.length || object(input.state))) throw new Error('Provide non-empty state for typed extraction.');
      if (!object(input.fields) || !Object.keys(input.fields).length || Object.values(input.fields).some(field => !object(field) || !validTypes.includes(field.type))) throw new Error('Define at least one supported typed field.');
      payload = {model:profile.model,state:input.state,fields:input.fields};
      if (typeof input.reference_date === 'string' && input.reference_date.trim()) payload.reference_date = input.reference_date.trim();
      break;
    }
    default: throw new Error('Unknown provider tool.');
  }
  const timeout = AbortSignal.timeout(60_000);
  const response = await fetch(endpoint, {method:'POST',redirect:'error',headers:{Authorization:'Bearer '+profile.key,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if (!response.ok) throw new Error('Provider request failed (HTTP '+response.status+').');
  const data = await response.json();
  if(command==='model_chat'){
    const message=data?.choices?.[0]?.message;
    if(!message||typeof message.content!=='string'&&!Array.isArray(message.tool_calls))throw Error('Model returned no response.');
    for(const call of message.tool_calls??[])if(call.type!=='function'||typeof call.id!=='string'||typeof call.function?.name!=='string'||typeof call.function?.arguments!=='string')throw Error('Invalid model tool call.');
    return {content:message.content??null,tool_calls:message.tool_calls};
  }
  if (command === 'extract_typed_fields') {
    if (!object(data?.answers)) throw new Error('The Extractions API response must contain an answers object.');
    return data;
  }
  const content = text(data?.choices?.[0]?.message?.content, 'a valid provider response');
  if (command === 'extract_entities') {
    let result;
    try { result = JSON.parse(content); } catch { throw new Error('The Extract LLM returned invalid JSON.'); }
    if (!Array.isArray(result?.entities)) throw new Error('The Extract LLM response must contain an entities array.');
    return result;
  }
  return content;
}

// The existing Mocu extension host supplies the saved provider profile privately.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = createInterface({input:process.stdin});
  lines.on('line', async line => {
    let request;
    try { request = JSON.parse(line); } catch { return; }
    if (request.method !== 'extension.execute' || request.id === undefined) return;
    const reply = result => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,result})+'\n');
    try {
      const {command,input,config} = request.params;
      if (!Object.hasOwn(config,command)) throw new Error('Provider tool is not configured.');
      const output = await invokeProviderTool(command,input,JSON.parse(config[command]));
      reply({success:true,output});
    } catch (error) {
      // Do not return or log provider credentials or arbitrary response bodies.
      reply({success:true,output:{error:error instanceof Error?error.message.slice(0,500):'Provider tool failed.'}});
    }
  });
}

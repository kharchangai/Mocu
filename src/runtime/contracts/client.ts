export class ServerResponseError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export class Client {
  constructor(private url: string, private token: string, private transport: typeof fetch = fetch) {
    const endpoint = new URL(url);
    if (endpoint.username || endpoint.password) throw new Error('Do not put credentials in the server URL');
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)))
      throw new Error('Use HTTPS for remote connections');
  }
  async call<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.transport(new URL(path,this.url),{
      method,redirect:'error',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},
      body:body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    });
    const raw = await response.text();
    if (!raw.trim()) throw new ServerResponseError(`Server returned an empty response (HTTP ${response.status}, ${method} ${path}). Check the connection and retry.`, response.status);
    let data: any;
    try { data = JSON.parse(raw); }
    catch { throw new ServerResponseError(`Server returned an invalid JSON response (HTTP ${response.status}, ${method} ${path}).`, response.status); }
    if (!response.ok) {
      const detail=data?.message??data?.issues?.map((issue:{path:string[];message:string})=>issue.path.join('.')+': '+issue.message).join('; ');
      throw new ServerResponseError((data?.code??'HTTP '+response.status)+(detail&&detail!==data?.code?' — '+detail:''), response.status);
    }
    return data as T;
  }
}

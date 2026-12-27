import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const maximum = 8 * 1024 * 1024;
const usage = 'Usage: mocu desktop <command> [--json <object> | --file <path> | --stdin]\nDiscover commands and their input schemas: mocu desktop commands';

function readSession() {
  const home = homedir();
  const data = process.platform === 'win32' ? process.env.APPDATA || join(home, 'AppData', 'Roaming') :
    process.platform === 'darwin' ? join(home, 'Library', 'Application Support') :
    process.env.XDG_DATA_HOME && isAbsolute(process.env.XDG_DATA_HOME) ? process.env.XDG_DATA_HOME : join(home, '.local', 'share');
  const path = process.env.MOCU_DESKTOP_SESSION_FILE || join(data, 'com.mocu.app', 'desktop-cli.json');
  let value: { port?: unknown; token?: unknown } | null;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Open Mocu to use the desktop CLI.');
    throw new Error('Could not read the Mocu desktop session.');
  }
  if (!value || typeof value.port !== 'number' || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
      typeof value.token !== 'string' || !/^[a-f\d]{64}$/i.test(value.token)) {
    throw new Error('Invalid Mocu desktop session. Restart Mocu and try again.');
  }
  return { port: value.port, token: value.token };
}

export async function desktopCli(args: string[]) {
  const [command, flag, value, ...extra] = args;
  if (!command || command === '--help' || command === 'help') {
    console.log(usage);
    return;
  }
  if (extra.length || (flag === '--stdin' ? value !== undefined :
    flag !== undefined && (!(flag === '--json' || flag === '--file') || value === undefined))) {
    throw new Error(usage);
  }
  const raw = flag === '--stdin' ? readFileSync(0, 'utf8') :
    flag === '--file' ? readFileSync(value, 'utf8') : value ?? '{}';
  const input: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Arguments must be a JSON object');
  console.log(JSON.stringify(await requestDesktop(command, input), null, 2));
}

export async function requestDesktop(command: string, input: object): Promise<unknown> {
  const request = Buffer.from(JSON.stringify({ command, args: input }));
  if (request.length > maximum) throw new Error('Desktop CLI request is too large');
  const { port, token } = readSession();

  const socket = createConnection({ host: '127.0.0.1', port });
  socket.setNoDelay(true);
  const timer = setTimeout(() => socket.destroy(new Error('Desktop CLI request timed out; check state before retrying')), 40_000);
  const chunks = socket[Symbol.asyncIterator]();
  let remainder = Buffer.alloc(0);
  async function read(size: number) {
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      if (!remainder.length) {
        const { value, done } = await chunks.next();
        if (done) throw new Error('Mocu closed the CLI connection before responding');
        remainder = value;
      }
      const copied = remainder.copy(bytes, offset, 0, size - offset);
      remainder = remainder.subarray(copied);
      offset += copied;
    }
    return bytes;
  }
  try {
    const nonce = randomBytes(32);
    socket.write(nonce);
    const challenge = Buffer.concat([nonce, await read(32)]);
    const proof = (role: string, payload?: Buffer) => {
      const mac = createHmac('sha256', token).update('mocu-desktop-v1/' + role).update(challenge);
      return (payload ? mac.update(payload) : mac).digest();
    };
    if (!timingSafeEqual(await read(32), proof('server'))) throw new Error('Could not authenticate the Mocu desktop session');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(request.length);
    socket.write(Buffer.concat([proof('client', request), length, request]));
    const size = (await read(4)).readUInt32BE();
    if (!size || size > maximum) throw new Error('Invalid desktop CLI response size');
    const response = await read(size);
    if (!timingSafeEqual(await read(32), proof('response', response))) throw new Error('Invalid Mocu desktop response signature');
    const result = JSON.parse(response.toString('utf8'));
    if (!result.ok) throw new Error(result.error);
    return result.result;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
      throw new Error('Open Mocu to use the desktop CLI.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

import { z } from 'zod';
import { readValue } from '../../build/conditions';

export const dataCommands = ['identity', 'select', 'sum', 'count', 'parse_json'] as const;

export function invokeDataTool(command: string | undefined, value: unknown): unknown {
  if (typeof value === 'string' && ['sum','count','select'].includes(command??'')) value=JSON.parse(value);
  switch (command) {
    case 'identity': return value;
    case 'select': {
      const args = z.object({value: z.json(), path: z.string()}).parse(value);
      const selected = readValue(args.value, args.path);
      if (selected === undefined) throw new Error('Missing selected field');
      return selected;
    }
    case 'sum': {
      const total = z.array(z.number()).parse(value).reduce((a,b) => a+b, 0);
      if (!Number.isFinite(total)) throw new Error('Numeric overflow');
      return total;
    }
    case 'parse_json': return z.json().parse(JSON.parse(z.string().parse(value)));
    case 'count': return z.array(z.unknown()).parse(value).length;
    default: throw new Error('Unsupported tool');
  }
}

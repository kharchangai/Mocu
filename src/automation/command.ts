import { z } from 'zod';

export const id = z.string().trim().min(1);
export const empty = z.strictObject({});
export const withId = z.strictObject({ id });
export const confirmId = withId.extend({ confirm: z.literal(true) });
export const absolutePath = z.string().regex(/^(?:[A-Za-z]:[\\/]|\/|\\\\)/).refine(path => !path.includes('\0'));

export function command<Schema extends z.ZodType, Result>(
  description: string, schema: Schema, run: (args: z.output<Schema>) => Result,
) {
  return { description, schema, run: (args: unknown) => run(schema.parse(args)) };
}

export function found<Value>(value: Value | undefined | null, kind: string): Value {
  if (value == null) throw new Error(kind + ' not found');
  return value;
}

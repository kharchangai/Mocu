import { z } from 'zod';

export const textModelInput = z.object({
  prompt: z.string().min(1).max(64_000),
  system: z.string().max(16_000).optional(),
}).strict();
export type TextModelInput = z.infer<typeof textModelInput>;

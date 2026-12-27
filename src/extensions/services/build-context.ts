type Parent = { extensionId: string; buildRunId: string; buildNodeId: string };
const active = new Map<string, Parent>();

export async function withBuildContext<T>(parent: Parent, execute: (key: string) => Promise<T>) {
  const key = crypto.randomUUID();
  active.set(key, parent);
  try {
    return await execute(key);
  } finally {
    active.delete(key);
  }
}

export function buildParent(extensionId: string, key: unknown) {
  const parent = typeof key === 'string' && active.get(key);
  return parent && parent.extensionId === extensionId ? parent : undefined;
}

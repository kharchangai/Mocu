import { z } from 'zod';

export const extensionInstallCapability = 'extensions.install.v1';
export const extensionPackageLimit = 16 * 1024 * 1024;
export const extensionPackagePart = 256 * 1024;

export function portableExtensionPath(path: string) {
  const parts = path.split('/');
  return path.length <= 512 && parts.every(part =>
    part.length > 0 && part !== '.' && part !== '..' &&
    !/[\\:\x00-\x1f<>?*|"]/.test(part) && !/[. ]$/.test(part) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) &&
    !['.git', '.mocu', 'node_modules', '.venv', '__pycache__', '.npmrc', '.pypirc'].includes(part.toLowerCase()) &&
    !part.toLowerCase().startsWith('.env')
  );
}

export const extensionPackageSchema = z.object({
  id: z.string().min(1).max(128),
  runtime: z.enum(['node', 'python']),
  entry: z.string().refine(portableExtensionPath),
  commands: z.array(z.string().min(1).max(128)).min(1).max(100),
  agentsAccess: z.boolean(),
  permissions: z.array(z.string().max(128)).max(64).default([]),
  files: z.array(z.object({
    path: z.string().refine(portableExtensionPath),
    content: z.string(),
  }).strict()).min(1).max(5000),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  agents: z.array(z.object({name:z.string(), instruction:z.string(), model:z.string()})).max(64),
}).strict().superRefine((pkg, ctx) => {
  const paths = pkg.files.map(file => file.path.toLowerCase());
  if (new Set(paths).size !== paths.length || !pkg.files.some(file => file.path === pkg.entry))
    ctx.addIssue({code:'custom', message:'Duplicate package path or missing entry point'});
});

export type ExtensionPackage = z.infer<typeof extensionPackageSchema>;
export type ExtensionDeployment = {ref:string; hash:string; size:number; commands:string[]; worker:string; status:'pending'|'ready'|'failed'; error?:string};

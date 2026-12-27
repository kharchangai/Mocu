import { useState } from 'react';
import { FileText } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import type { System } from './system';

export function ArchitectureMenu({system,onError}: {system?:System;onError:(message:string) => void}) {
  const [busy,setBusy] = useState(false);
  async function write(includeRun = false, template = false) {
    if (busy) return;
    setBusy(true); onError('');
    try {
      const {architectureDesignTemplate,exportBuildArchitecture} = await import('./architecture-markdown');
      const file = !template && system ? await exportBuildArchitecture(system.id,includeRun)
        : {name:'Mocu Build design template',markdown:architectureDesignTemplate()};
      const name = (file.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').replace(/[. ]+$/g,'').slice(0,100) || 'Build') + ' - architecture.md';
      if (isTauri()) {
        const path = await save({defaultPath:name,filters:[{name:'Markdown',extensions:['md']}]});
        if (path) await writeTextFile(path,file.markdown);
      } else {
        const url = URL.createObjectURL(new Blob([file.markdown],{type:'text/markdown;charset=utf-8'}));
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = name;
        document.body.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url),30_000);
      }
    } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <details className="build-architecture-menu">
    <summary><FileText size={15}/> {busy ? 'Preparing Markdown…' : 'Architecture'}</summary>
    <div>
      {system && <>
        <button disabled={busy} onClick={() => void write()}>Export workflow Markdown</button>
        <button disabled={busy} onClick={() => void write(true)}>Export with latest run</button>
      </>}
      <button disabled={busy} onClick={() => void write(false,true)}>Download design template</button>
    </div>
  </details>;
}

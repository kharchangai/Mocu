import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Download, FileText, History, LayoutTemplate } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import type { System } from './system';

export function ArchitectureMenu({system,onError}: {system?:System;onError:(message:string) => void}) {
  const [busy,setBusy] = useState(false);
  const [expanded,setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const actionsId = useId();
  const systemId = system?.id;

  useEffect(() => { setExpanded(false); }, [systemId]);
  useEffect(() => {
    if (!expanded) return;
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setExpanded(false);
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [expanded]);

  async function write(includeRun = false, template = false) {
    if (busy) return;
    trigger.current?.focus();
    setExpanded(false);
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
  return <div className="build-architecture-menu" ref={root} onKeyDown={event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.stopPropagation();
    setExpanded(false);
    trigger.current?.focus();
  }}>
    <button type="button" className="build-architecture-trigger" ref={trigger} aria-expanded={expanded}
      aria-controls={actionsId} aria-disabled={busy} onClick={() => { if (!busy) setExpanded(value => !value); }}>
      <FileText size={15} aria-hidden="true" /> {busy ? 'Preparing Markdown…' : 'Architecture'}
      <ChevronDown size={13} className="build-architecture-chevron" aria-hidden="true" />
    </button>
    <div id={actionsId} hidden={!expanded} className="build-architecture-actions">
      <div className="build-architecture-caption">Markdown export</div>
      {system && <>
        <button type="button" onClick={() => void write()}><Download size={16} aria-hidden="true" /><span>Export workflow Markdown<small>Graph, wiring and resources</small></span></button>
        <button type="button" onClick={() => void write(true)}><History size={16} aria-hidden="true" /><span>Export with latest run<small>Include recorded input and output</small></span></button>
      </>}
      <button type="button" onClick={() => void write(false,true)}><LayoutTemplate size={16} aria-hidden="true" /><span>Download design template<small>Start a new workflow design</small></span></button>
    </div>
  </div>;
}

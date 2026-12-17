import { useEffect, useRef, useState } from 'react';
import { ArrowUp, GitBranch, Sparkles, Square, X } from 'lucide-react';
import type { BaseMessage } from '@langchain/core/messages';
import type { System } from './system';

export function BuildAssistant({ open, selected, onClose, onOpenSystem }: {
  open: boolean; selected?: System; onClose: () => void; onOpenSystem: (id: string) => void;
}) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [activity, setActivity] = useState('');
  const [savedId, setSavedId] = useState('');
  const [error, setError] = useState('');
  const history = useRef<BaseMessage[]>([]);
  const request = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [open, messages, activity, error]);

  async function send(message = input) {
    const text = message.trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setInput('');
    setError('');
    setActivity('Opening the assistant');
    setMessages((items) => [...items, { role: 'user', text }]);
    try {
      const { answerBuildRequest } = await import('./build-assistant');
      const reply = await answerBuildRequest(history.current, text, selected?.id, controller.signal, setActivity, setSavedId);
      history.current = reply.history;
      setMessages((items) => [...items, { role: 'assistant', text: reply.answer }]);
    } catch (cause) {
      if (controller.signal.aborted) setError('Stopped. Any changes already saved are available in Build.');
      else setError(cause instanceof Error ? cause.message : String(cause));
      setInput((value) => value || text);
    } finally {
      request.current = null;
      setActivity('');
    }
  }

  if (!open) return null;
  return <aside className="build-assistant" aria-label="Build assistant">
    <header>
      <span className="build-assistant-icon"><Sparkles size={17} /></span>
      <div><h2>Build assistant</h2><small>{selected?.name ?? 'All systems'}</small></div>
      <button aria-label="Close Build assistant" onClick={onClose}><X size={17} /></button>
    </header>
    <div className="build-assistant-thread" ref={thread} role="log">
      {!messages.length && <div className="build-assistant-empty">
        <h3>{selected ? 'What would you like to change?' : 'What do you want to build?'}</h3>
        <p>Describe the workflow and what it should produce. You can also ask how Build works.</p>
      </div>}
      {messages.map(({ role, text }, index) => <div key={index} className={`build-assistant-message is-${role}`} dir="auto">{text}</div>)}
      {activity && <small className="build-assistant-status">{activity}…</small>}
      {error && <p role="alert" className="build-assistant-error">{error}</p>}
    </div>
    {selected && !activity && <button className="build-assistant-open" onClick={() => void send('Inspect the latest run of this workflow. Identify the failing step and explain how to fix it.')}>Inspect latest run</button>}
    {savedId && <button className="build-assistant-open" onClick={() => onOpenSystem(savedId)}><GitBranch size={16} /> Open saved workflow</button>}
    <form className="build-assistant-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <textarea aria-label="Message Build assistant" dir="auto" placeholder="Describe a workflow or ask a question…" value={input} rows={3}
        onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
        }} />
      {activity ? <button type="button" aria-label="Stop assistant" onClick={() => request.current?.abort()}><Square size={15} /></button>
        : <button type="submit" className="build-primary" disabled={!input.trim()} aria-label="Send message"><ArrowUp size={17} /></button>}
    </form>
  </aside>;
}

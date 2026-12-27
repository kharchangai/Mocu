import { useState } from 'react';
import { ArrowUpRight, Check, CircleAlert, Clock, LoaderCircle, Server, Square } from 'lucide-react';
import type { ServerRunSummary } from '../../runtime/contracts/server-status';
import './ServerChatActivity.css';

export type ServerChatProgress = {
  phase: string;
  run?: ServerRunSummary;
  desktop?: boolean;
  live?: boolean;
  stale?: boolean;
};

const phases = {
  preparing: ['Preparing your request', 'Getting the conversation and selected resources ready.', 'active'],
  sending: ['Sending to your server', 'Your request is saved here until the server accepts it.', 'active'],
  delivery: ['Waiting to reach the server', 'Your request is saved here and will be sent when the connection returns.', 'waiting'],
  retrying: ['Delivery will retry', 'Your request is saved here. Mocu will try sending it again automatically.', 'waiting'],
  delivery_failed: ['Server could not accept the request', 'Open Server to see the delivery error and retry.', 'warning'],
  submitted: ['Sent to your server', 'Waiting for the next status update.', 'waiting'],
  queued: ['In the server queue', 'Your request will start when a compatible worker is available.', 'waiting'],
  running: ['Server agent is working', 'The agent is processing your request.', 'active'],
  waiting_approval: ['Your approval is needed', 'Open Server to review the action and let the agent continue.', 'warning'],
  succeeded: ['Server run completed', 'The reply will appear here when it syncs.', 'success'],
  failed: ['Server run failed', 'Open Server to see what happened.', 'warning'],
  cancelled: ['Server run stopped', 'This run was cancelled.', 'waiting'],
  needs_review: ['Server run needs review', 'Open Server to review the saved progress.', 'warning'],
  partial: ['Server run partially completed', 'Open Server to see what was saved.', 'warning'],
  expired: ['Server run expired', 'The run did not finish in time.', 'warning'],
} as const;

export function ServerChatActivity({ progress, onOpen, onStop }: {
  progress: ServerChatProgress;
  onOpen: () => void;
  onStop?: () => Promise<void>;
}) {
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState(false);
  const { phase, run, desktop, live, stale } = progress;
  const [title, description, tone] = phases[phase as keyof typeof phases] ?? phases.submitted;
  const active = tone === 'active' && !stale;
  const Indicator = active ? LoaderCircle : tone === 'success' ? Check : tone === 'warning' ? CircleAlert : Clock;

  async function stop() {
    if (!onStop || stopping) return;
    setStopping(true);
    setStopError(false);
    try {
      await onStop();
    } catch {
      setStopError(true);
    } finally {
      setStopping(false);
    }
  }

  return (
    <div className="server-chat-activity" data-tone={stale ? 'waiting' : tone}>
      <div className="server-chat-activity-icon" aria-hidden="true"><Server size={18} /></div>
      <div className="server-chat-activity-body">
        <div className="server-chat-activity-eyebrow">
          {live ? 'PC + server backup' : 'Personal server'}
          {run?.agentName && <><span aria-hidden="true">·</span><bdi>{run.agentName}</bdi></>}
        </div>
        <div role="status">
          <div className="server-chat-activity-title">
            <Indicator size={15} className={active ? 'server-chat-spinner' : undefined} aria-hidden="true" />
            <span>{phase === 'running' && desktop ? 'Agent is working on this PC' : title}</span>
          </div>
          <p>{stale ? 'Connection interrupted. Showing the last known status.' : description}</p>
        </div>
        {phase === 'running' && run && <div className="server-chat-activity-metrics">
          {run.step && <bdi>{run.step}</bdi>}
          {!!run.agentToolCalls && <span>{run.agentToolCalls} tool {run.agentToolCalls === 1 ? 'call' : 'calls'}</span>}
          {!!run.completedSteps && <span>{run.completedSteps} {run.completedSteps === 1 ? 'checkpoint' : 'checkpoints'}</span>}
        </div>}
        {stopError && <p role="alert">Couldn’t stop the run. Check Server or try again.</p>}
      </div>
      <div className="server-chat-activity-actions">
        {phase !== 'preparing' && <button type="button" onClick={onOpen}>
          {phase === 'waiting_approval' || phase === 'needs_review' ? 'Review in Server' : 'Open Server'}
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>}
        {onStop && <button type="button" className="server-chat-stop" onClick={() => void stop()} disabled={stopping}>
          <Square size={11} aria-hidden="true" /> {stopping ? 'Stopping…' : 'Stop run'}
        </button>}
      </div>
    </div>
  );
}

export function ServerChatReplyLabel() {
  return <div className="server-chat-reply-label"><Server size={13} aria-hidden="true" /> Server run</div>;
}

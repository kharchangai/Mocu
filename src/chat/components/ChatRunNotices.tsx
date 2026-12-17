import { AlertCircle, Check, CircleHelp, X } from 'lucide-react';
import type { ChatRunNotice } from '../services/chatRunNotices';
import './chat-run-notices.css';

const styles = {
  completed: { icon: Check, title: 'Reply ready', action: 'Open chat' },
  question: { icon: CircleHelp, title: 'Waiting for your reply', action: 'Answer' },
  error: { icon: AlertCircle, title: 'Chat needs attention', action: 'Open chat' },
};

export function ChatRunNotices({ notices, onOpen, onDismiss }: {
  notices: ChatRunNotice[];
  onOpen: (notice: ChatRunNotice) => void;
  onDismiss: (id: string) => void;
}) {
  if (!notices.length) return null;
  return (
    <aside className="chat-run-notices" aria-label="Chat notifications" aria-live="polite">
      {notices.map((notice) => {
        const { icon: Icon, title, action } = styles[notice.kind];
        return (
          <section className={`chat-run-notice chat-run-notice--${notice.kind}`} key={notice.id}>
            <span className="chat-run-notice-icon" aria-hidden="true"><Icon size={18} /></span>
            <div className="chat-run-notice-copy">
              <strong>{title}</strong>
              <p>{notice.title}</p>
              {notice.detail && <small>{notice.detail}</small>}
              <button type="button" className="chat-run-notice-open" onClick={() => onOpen(notice)}>{action}</button>
            </div>
            <button type="button" className="chat-run-notice-dismiss" title="Dismiss" aria-label={`Dismiss notification for ${notice.title}`} onClick={() => onDismiss(notice.id)}><X size={15} /></button>
          </section>
        );
      })}
    </aside>
  );
}

// src/chat/components/ChatStatusBubble.tsx
//
// In-chat status line shown while the agent works.
//
import { useProjectRunProgress } from '../services/projectRunProgress';

// Friendly, human-readable label per status/tool.
const STATUS_LABELS: Record<string, string> = {
  listening: 'Listening…',
  speaking: 'Speaking…',
  perplexity_search: 'Searching the web…',
  execute_research_pipeline: 'Running a research pipeline…',
  memory_action: 'Accessing long-term memory…',
  terminal_executor: 'Running a terminal command…',
  desktop_vision_action: 'Looking at your screen…',
  schedule_action: 'Managing the schedule…',
  generate_personalized_prompt: 'Crafting a personalized prompt…',
  happy: 'Done!',
};

const prettifyStatus = (status: string): string =>
  status
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

type ChatStatusBubbleProps = {
  agentName?: string;
  isLoading: boolean;
  projectChatId?: string;
  activeTool?: string;
  showFallback?: boolean;
};

export function ChatStatusBubble({
  agentName = 'Mocu',
  isLoading,
  projectChatId,
  activeTool,
  showFallback = true,
}: ChatStatusBubbleProps) {
  const projectProgress = useProjectRunProgress(projectChatId);

  if (!isLoading || (!showFallback && !projectProgress)) {
    return null;
  }

  const fallback = activeTool
    ? STATUS_LABELS[activeTool] ?? `${prettifyStatus(activeTool)}…`
    : `${agentName} is thinking…`;
  const label = projectProgress || fallback;

  return (
    <div
      className="chat-status-line"
      role="status"
      aria-label={label}
    >
      <span
        className="chat-status-line__dot"
        aria-hidden="true"
      />
      <span className="chat-status-line__label">{label}</span>
    </div>
  );
}

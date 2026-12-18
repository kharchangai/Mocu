import { FileText, FilePenLine, Search, Terminal, Puzzle, Boxes, Wrench, CircleAlert } from 'lucide-react';
// src/chat/components/ToolActivityFeed.tsx
//
// The agent trace shown inside the chat: what the agent thought and
// which tools it ran, in order, while it works.
//
// Kept intentionally minimal (black & white, one line per entry):
//
//   ✦ dim italic text      the model's thinking, streamed live
//   ↳ dim text             words the model wrote before running tools
//   ● label  preview   ›  one tool call — click the arrow for its log
//
// The component is presentational: the entries come in as props from
// the useToolActivity hook, so the trace can be shown per message
// (above the agent's response) and stay visible after the answer
// arrives.

import { memo, useState } from 'react';

import type { AgentToolActivity } from '../services/toolActivity';
import { GeneratedAudioPlayer } from './GeneratedAudioPlayer';
import type { GeneratedChatAudio } from '../types/generatedAudio';
import './ToolActivityFeed.css';

/*
 * Short, neutral label per tool — reads the same before and after the
 * call finished. Unknown tools fall back to their prettified name.
 */
const TOOL_LABELS: Record<string, string> = {
  perplexity_search: 'Web search',
  execute_research_pipeline: 'Research pipeline',
  memory_action: 'Long-term memory',
  terminal_executor: 'Terminal',
  read_knowledge_doc: 'Read document',
  read_file: 'Read file',
  edit_file: 'Edit file',
  write_file: 'Write file',
  find_file: 'Find files',
  search_saved: 'Search docs and notes',
  tool_guide: 'Load tools',
  build_system: 'Build system',
  desktop_vision_action: 'Screen look',
  schedule_action: 'Schedule',
  generate_personalized_prompt: 'Personalized prompt',
};

const prettifyToolName = (tool: string): string =>
  tool
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

export const getToolLabel = (tool: string): string =>
  TOOL_LABELS[tool] ?? prettifyToolName(tool);

/*
 * Best-effort one-line summary of the tool input for the row preview /
 * the expanded "input" block. Well-known keys (command, query, ...) are
 * shown as-is; anything else falls back to pretty-printed JSON.
 */
const describeToolInput = (
  args: Record<string, unknown>,
): string => {
  if (typeof args.command === 'string' && args.command.trim()) {
    return args.command.trim();
  }

  if (typeof args.query === 'string' && args.query.trim()) {
    return args.query.trim();
  }

  if (typeof args.task === 'string' && args.task.trim()) {
    return args.task.trim();
  }

  if (!args || Object.keys(args).length === 0) {
    return '';
  }

  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
};

const truncate = (text: string, maxLength: number): string =>
  text.length > maxLength
    ? `${text.slice(0, maxLength)}…`
    : text;

/*
 * Two kinds of model lines:
 *
 *   ✦ thought — the model's reasoning: streams word by word while the
 *               model works and STAYS fully visible afterwards (like
 *               pi's thinking lines), in dim gray italic.
 *   ↳ note    — ordinary text the model wrote before running tools:
 *               one quiet row with a preview that grows while it
 *               streams; click it to read the complete text.
 *
 * The agent's response is a separate thing and only appears at the
 * very end of the turn.
 */
const TraceTextImpl = ({
  activity,
}: {
  activity: AgentToolActivity;
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const text = activity.text?.trim() ?? '';
  const isThought = activity.kind === 'thought';
  const isRunning = activity.status === 'running';

  /*
   * ✦ Model thinking — never collapsed, never hidden: the user must be
   * able to watch the model think and read it all afterwards.
   */
  if (isThought) {
    if (!text && !isRunning) {
      return null;
    }

    return (
      <div
        className={`trace-text trace-text--thought${
          isRunning ? ' trace-text--running' : ''
        }`}
      >
        <span
          className="trace-text__mark"
          aria-hidden="true"
        >
          ✦
        </span>

        <p className="trace-text__content">
          {text || 'Thinking…'}
        </p>
      </div>
    );
  }

  /* ↳ Model words before tools — a row you can click open. */
  if (!text) {
    return null;
  }

  return (
    <div
      className={`trace-text trace-text--note${
        isRunning ? ' trace-text--note-streaming' : ''
      }`}
    >
      <button
        type="button"
        className="trace-text__row"
        onClick={() =>
          setIsOpen((previous) => !previous)
        }
        aria-expanded={isOpen}
        aria-label={
          isOpen
            ? 'Words before tools — hide them'
            : 'Words before tools — show them'
        }
      >
        <span
          className="trace-text__mark"
          aria-hidden="true"
        >
          ↳
        </span>

        <span className="trace-text__preview">
          {truncate(
            text.replace(/\s+/g, ' '),
            110,
          )}
        </span>

        <span
          className={`trace-text__chevron${
            isOpen ? ' trace-text__chevron--open' : ''
          }`}
          aria-hidden="true"
        >
          ›
        </span>
      </button>

      {isOpen ? (
        <p className="trace-text__content trace-text__content--full">
          {text}
        </p>
      ) : null}
    </div>
  );
};

const TraceText = memo(TraceTextImpl);

const TraceToolImpl = ({
  activity,
}: {
  activity: AgentToolActivity;
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const isRunning = activity.status === 'running';

  const inputText = describeToolInput(activity.args ?? {});
  const resultText = activity.result?.trim() ?? '';
  const streamLog = activity.streamLog?.trim() ?? '';
  let generatedAudios: GeneratedChatAudio[] = [];
  let displayResult = resultText;
  if (activity.tool === 'text_to_speech' && resultText) {
    try {
      const parsed: unknown = JSON.parse(resultText);
      if (parsed && typeof parsed === 'object') {
        if ('summary' in parsed && typeof parsed.summary === 'string') {
          displayResult = parsed.summary;
        }
        if ('audios' in parsed && Array.isArray(parsed.audios)) {
          generatedAudios = parsed.audios.filter((item): item is GeneratedChatAudio =>
            Boolean(item && typeof item === 'object' &&
              'id' in item && typeof item.id === 'string' &&
              'name' in item && typeof item.name === 'string' &&
              'mimeType' in item && typeof item.mimeType === 'string' &&
              'path' in item && typeof item.path === 'string' &&
              'text' in item && typeof item.text === 'string'),
          );
        }
      }
    } catch {
      // Existing and non-TTS tool logs remain plain text.
    }
  }

  const outputText =
    [streamLog, displayResult].filter(Boolean).join('\n\n') ||
    (isRunning ? '…' : 'No output.');
  const Icon = activity.tool === 'terminal_executor' ? Terminal
    : activity.tool.startsWith('extension_') ? Puzzle
    : activity.tool === 'build_system' ? Boxes
    : /search|find/.test(activity.tool) ? Search
    : /^read_/.test(activity.tool) ? FileText
    : /^(update|edit|write)_/.test(activity.tool) ? FilePenLine : Wrench;
  const subject = [activity.args?.fileName, activity.args?.path, activity.args?.query, activity.args?.action, activity.args?.command].find(value => typeof value === 'string');
  const summary = typeof subject === 'string' ? subject : inputText;
  const preview = summary
    ? truncate(summary.replace(/\s+/g, ' '), 80)
    : '';

  return (
    <div className="trace-tool" data-status={activity.status}>
      <button
        type="button"
        className="trace-tool__row"
        onClick={() => setIsOpen((previous) => !previous)}
        aria-expanded={isOpen}
        aria-label={`${getToolLabel(activity.tool)}${
          isOpen ? ' — hide log' : ' — show log'
        }`}
      >
        <span
          className={`trace-tool__status trace-tool__status--${activity.status}`}
          aria-hidden="true"
        >
          {isRunning ? (
            <span className="trace-tool__spinner" />
          ) : activity.status === 'error' ? (
            <CircleAlert size={14}/>
          ) : activity.status === 'cancelled' ? (
            '–'
          ) : (
            <Icon size={14}/>
          )}
        </span>

        <span className="trace-tool__label">
          {activity.agentName && <small>{activity.agentName} · </small>}{getToolLabel(activity.tool)}
        </span>

        {isRunning && activity.progressMessage ? (
          <span className="trace-tool__preview" role="status">{activity.progressMessage}</span>
        ) : preview ? (
          <span className="trace-tool__preview">
            {preview}
          </span>
        ) : null}

        <span
          className={`trace-tool__chevron${
            isOpen ? ' trace-tool__chevron--open' : ''
          }`}
          aria-hidden="true"
        >
          ›
        </span>
      </button>

      {isOpen ? (
        <div className="trace-tool__details">
          <div className="trace-tool__meta">
            {activity.tool} · {activity.status}
          </div>

          {inputText ? (
            <pre className="trace-tool__pre">
              {activity.args && Object.keys(activity.args).length > 1 ? JSON.stringify(activity.args, null, 2) : inputText}
            </pre>
          ) : null}

          <div className="trace-tool__meta">{activity.status === "error" ? "Error" : "Output"}</div>
          <pre dir="auto" className="trace-tool__pre trace-tool__pre--output">
            {outputText}
          </pre>
          {generatedAudios.length > 0 ? (
            <div className="trace-tool__audio-results" aria-label="Generated speech audio">
              {generatedAudios.map((audio) => (
                <span className="trace-tool__audio-item" key={audio.id}>
                  <span>{audio.text}</span>
                  <GeneratedAudioPlayer audio={audio} />
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const TraceTool = memo(TraceToolImpl);

type ToolActivityFeedProps = {
  activities: AgentToolActivity[];
  nested?: boolean;
};

function ToolActivityFeedImpl({
  activities, nested,
}: ToolActivityFeedProps) {
  const [expanded, setExpanded] = useState(false);
  const visibleActivities = activities.filter(
    (activity) => activity.tool !== 'ask_user',
  );

  const calls = visibleActivities.filter(a => !a.kind || a.kind === 'tool');
  const running = calls.filter(a => a.status === 'running');
  const errors = calls.filter(a => a.status === 'error').length;
  const grouped = !nested && calls.length > 7;
  const recent = new Set(calls.slice(-4));
  const shown = !grouped || expanded ? visibleActivities : visibleActivities.filter(item =>
    recent.has(item) || item.status === 'running' || item.status === 'error' || item.kind === 'note');
  if (visibleActivities.length === 0) {
    return null;
  }

  return (
    <div
      className="tool-activity-feed"
      aria-label="Agent activity"
    >
      {grouped && <button type="button" className="trace-summary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <strong>{calls.length} actions</strong>
        <span>{running.length ? running.length + ' running · ' + getToolLabel(running[0].tool) : 'Tool history'}</span>
        {errors > 0 && <b>{errors} failed</b>}<span>{expanded ? 'Show less' : 'Show all'}</span>
      </button>}
      {shown.map((activity) =>
        activity.kind === 'thought' ||
        activity.kind === 'note' ? (
          <TraceText
            key={activity.id}
            activity={activity}
          />
        ) : (
          <TraceTool
            key={activity.id}
            activity={activity}
          />
        ),
      )}
    </div>
  );
}

/*
 * Memoized so typing in the composer does not re-render the trace of
 * finished turns. The activities array is a stable reference from the
 * tool-activity store, so this only re-renders when a turn is actually
 * committed.
 */
export const ToolActivityFeed = memo(ToolActivityFeedImpl);

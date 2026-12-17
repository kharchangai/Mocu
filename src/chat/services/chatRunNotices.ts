import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { showDesktopNotification } from '../../services/desktop-notifications';
import { getPendingAskUserQuestion } from '../../services/ai/tools/ask-user-tool';

export const CHAT_RUN_NOTICE_EVENT = 'mocu-chat-run-notice';
export const OPEN_NOTIFIED_CHAT_EVENT = 'mocu-open-notified-chat';

export type ChatRunNotice = {
  id: string;
  chatId: string;
  kind: 'completed' | 'question' | 'error';
  title: string;
  detail?: string;
};

export function notifyChatRun(chatId: string, kind: 'completed' | 'error', detail?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CHAT_RUN_NOTICE_EVENT, { detail: { chatId, kind, detail } }));
}

export function useChatRunNotices(chatTitles: ReadonlyMap<string, string>) {
  const [notices, setNotices] = useState<ChatRunNotice[]>([]);
  const titles = useRef(chatTitles);
  titles.current = chatTitles;
  const timers = useRef(new Map<string, number>());
  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setNotices((current) => current.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    let disposed = false;
    let desktopQueue = Promise.resolve();
    const push = (id: string, chatId: string, kind: ChatRunNotice['kind'], detail?: string) => {
      const notice = { id, chatId, kind, title: titles.current.get(chatId) ?? 'Chat', detail };
      setNotices((current) => [notice, ...current.filter((item) => item.id !== id)]);
      if (kind !== 'question') {
        timers.current.set(id, window.setTimeout(() => dismiss(id), kind === 'error' ? 14000 : 8000));
      }
      if (isTauri() && !document.hasFocus()) {
        desktopQueue = desktopQueue.then(async () => {
          if (disposed || document.hasFocus() || !titles.current.has(chatId)) return;
          if (kind === 'question') {
            const pending = getPendingAskUserQuestion(chatId);
            if (!pending || questionId(chatId, pending.toolCallId) !== id) return;
          }
          const durationMs = 7000;
          const { detail: _detail, ...desktopNotice } = notice;
          await showDesktopNotification({
            title: 'Mocu',
            position: 'bottom-right',
            width: 370,
            height: 125,
            durationMs,
            chatNotice: desktopNotice,
          });
          await new Promise<void>((resolve) => window.setTimeout(resolve, durationMs));
        }).catch((error) => console.warn('[Chat notifications] Desktop notification failed:', error));
      }
    };
    const questionId = (chatId: string, toolCallId: string) => JSON.stringify([chatId, toolCallId]);
    const handleRun = (event: Event) => {
      const { chatId, kind, detail } = (event as CustomEvent<Omit<ChatRunNotice, 'id' | 'title'>>).detail;
      push(crypto.randomUUID(), chatId, kind, detail);
    };
    const handleQuestion = (event: Event) => {
      const { chatId, toolCallId, question } = (event as CustomEvent<{ chatId?: string; toolCallId: string; question: string }>).detail;
      if (chatId && (titles.current.has(chatId) || chatId.startsWith('chat_'))) {
        push(questionId(chatId, toolCallId), chatId, 'question', question.slice(0, 180));
      }
    };
    const handleAnswer = (event: Event) => {
      const { chatId, toolCallId } = (event as CustomEvent<{ chatId?: string; toolCallId: string }>).detail;
      if (chatId) dismiss(questionId(chatId, toolCallId));
    };
    window.addEventListener(CHAT_RUN_NOTICE_EVENT, handleRun);
    window.addEventListener('mocu_ask_user', handleQuestion);
    window.addEventListener('mocu_ask_user_resolved', handleAnswer);
    const activeTimers = timers.current;
    return () => {
      disposed = true;
      window.removeEventListener(CHAT_RUN_NOTICE_EVENT, handleRun);
      window.removeEventListener('mocu_ask_user', handleQuestion);
      window.removeEventListener('mocu_ask_user_resolved', handleAnswer);
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
    };
  }, [dismiss]);

  return { notices, dismiss };
}

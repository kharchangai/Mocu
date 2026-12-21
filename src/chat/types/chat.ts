import type { InlineVisual } from "./inlineVisual";
import type { ChatImageAttachment } from './imageAttachment';
import type { GeneratedChatImage } from './generatedImage';
import type { GeneratedChatAudio } from './generatedAudio';
import type { GeneratedChatVideo } from './generatedVideo';
import type { AgentToolActivity } from '../services/toolActivity';

export type ChatRole = 'user' | 'assistant' | 'system';

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  attachments?: ChatImageAttachment[];
  generatedImages?: GeneratedChatImage[];
  generatedAudio?: GeneratedChatAudio[];
  generatedVideos?: GeneratedChatVideo[];
  visuals?: InlineVisual[];
  toolActivities?: AgentToolActivity[];
  /** Non-fatal follow-up issues; the assistant response is still valid. */
  postResponseWarnings?: string[];
};
export type ChatConversation = {
  id: string;
  title: string;
  messages: ChatMessage[];
  projectPath: string;
  historyFilePath: string;
  createdAt: string;
  updatedAt: string;
};

export type RecentChat = {
  id: string;
  title: string;
};

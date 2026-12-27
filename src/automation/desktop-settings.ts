import { z } from 'zod';
import { command, empty } from './command';
import { readSettings, saveSettings, type AppSettings } from '../store';
import { CHATGPT_CONNECTION_CHANGED, getChatGptStatus, selectChatGptModel, signInToChatGpt, signOutOfChatGpt } from '../services/ai/chatgpt-account';
import { startJob } from './desktop-jobs';
import { DESKTOP_SETTINGS_CHANGED } from './desktop-events';

const text = z.string();
const weight = z.number().min(0).max(1);
const fields = {
  gatewayBaseUrl: text, llmModel: text,
  cheapBaseUrl: text, cheapModel: text, mediumBaseUrl: text, mediumModel: text, expensiveBaseUrl: text, expensiveModel: text,
  summarizeModel: text, extractModel: text, clairicModel: text, extractionEndpointUrl: text, imageModel: text, videoModel: text,
  sttModel: text, ttsModel: text, ttsVoice: text,
  embeddingBaseUrl: text, embeddingModel: text, visionBaseUrl: text, visionModel: text,
  perplexityBaseUrl: text, perplexityModel: text, searchDepth: z.number().int().positive(),
  docsBm25Weight: weight, docsKeywordWeight: weight, docsEmbeddingWeight: weight, docsRelevanceThreshold: weight,
  docsResultCap: z.number().int().positive(), docsCandidateDepth: z.number().int().positive(),
  docsJevEnabled: z.boolean(), docsJevCandidateLimit: z.number().int().positive(),
  docsJevTimeoutMs: z.number().int().positive(), docsJevWeight: weight,
  decisionEndpointUrl: text, decisionModel: text,
} satisfies Partial<Record<keyof AppSettings, z.ZodType>>;
const publicKeys = Object.keys(fields) as (keyof typeof fields)[];
let pending: Promise<unknown> = Promise.resolve();

export const settingsCommands = {
  'account.status': command('Read the ChatGPT connection and available models', empty, getChatGptStatus),
  'account.sign-in': command('Open the normal browser sign-in for ChatGPT', empty,
    () => startJob('account.sign-in', async () => {
      const result = await signInToChatGpt();
      window.dispatchEvent(new Event(CHATGPT_CONNECTION_CHANGED));
      return result;
    })),
  'account.sign-out': command('Disconnect the ChatGPT account', z.strictObject({ confirm: z.literal(true) }), async () => {
    const result = await signOutOfChatGpt();
    window.dispatchEvent(new Event(CHATGPT_CONNECTION_CHANGED));
    return result;
  }),
  'account.model': command('Select a connected ChatGPT model', z.strictObject({ model: text.nullable() }), async ({ model }) => {
    const result = await selectChatGptModel(model);
    window.dispatchEvent(new Event(CHATGPT_CONNECTION_CHANGED));
    return result;
  }),
  'settings.get': command('Read app preferences without API keys', empty, async () => {
    const settings = await readSettings();
    return Object.fromEntries(publicKeys.map(key => [key, settings[key]]));
  }),
  'settings.update': command('Change app preferences and optionally set API credentials; values are not echoed',
    z.strictObject({
      ...fields, apiKey: text, embeddingApiKey: text, visionApiKey: text, perplexityApiKey: text, decisionApiKey: text,
    }).partial(), changes => {
      const result = pending.then(async () => {
        await saveSettings({ ...await readSettings(), ...changes });
        window.dispatchEvent(new Event(DESKTOP_SETTINGS_CHANGED));
        return { updated: Object.keys(changes) };
      });
      pending = result.catch(() => undefined);
      return result;
    }),
};

import { emit } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import {
  CHATGPT_CONNECTION_CHANGED,
  getChatGptStatus,
  selectChatGptModel,
  signInToChatGpt,
  signOutOfChatGpt,
  type ChatGptStatus,
} from "../services/ai/chatgpt-account";

export function ChatGptSettings() {
  const [status, setStatus] = useState<ChatGptStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getChatGptStatus().then(
      (next) => { if (active) setStatus(next); },
      (reason) => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, []);

  async function update(operation: () => Promise<ChatGptStatus>) {
    setBusy(true);
    setError("");
    try {
      setStatus(await operation());
      await emit(CHATGPT_CONNECTION_CHANGED);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-card">
      <h4 className="settings-card-title">Chat and project model connection</h4>
      <p className="settings-card-description">
        Use the API gateway or your ChatGPT plan for chat and project requests.
        Embeddings, Perplexity, and media tools use their API settings.
      </p>
      <label className="settings-field">
        <span className="settings-label">Connection</span>
        <select
          className="settings-input"
          value={status?.model ? "chatgpt" : "api"}
          disabled={busy || !status}
          onChange={(event) => {
            const model = event.target.value === "chatgpt" ? status?.models[0]?.slug : null;
            if (model !== undefined) void update(() => selectChatGptModel(model));
          }}
        >
          <option value="api">API gateway</option>
          <option value="chatgpt" disabled={!status?.connected}>ChatGPT plan</option>
        </select>
      </label>
      {status?.connected ? (
        <>
          <p className="settings-card-description">
            {status.email ? `Connected as ${status.email}` : "ChatGPT connected"}
          </p>
          {status.model && (
            <label className="settings-field">
              <span className="settings-label">ChatGPT model</span>
              <select
                className="settings-input"
                value={status.model}
                disabled={busy}
                onChange={(event) => {
                  const model = event.target.value;
                  void update(() => selectChatGptModel(model));
                }}
              >
                {status.models.map((model) => (
                  <option key={model.slug} value={model.slug}>{model.display_name}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="settings-button-primary" disabled={busy} onClick={() => void update(signOutOfChatGpt)}>
            Sign out of ChatGPT
          </button>
        </>
      ) : (
        <button type="button" className="settings-button-primary" disabled={busy} onClick={() => void update(signInToChatGpt)}>
          {busy ? "Waiting for ChatGPT…" : "Continue with ChatGPT"}
        </button>
      )}
      <p className="settings-card-description">On Windows, Mocu remembers your ChatGPT connection until you sign out or access expires.</p>
      {error && <p className="settings-card-description" role="alert">{error}</p>}
    </div>
  );
}

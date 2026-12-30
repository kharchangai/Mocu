import { ChatGptSettings } from "./ChatGptSettings";
import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  OPENROUTER_GATEWAY_URL, OPENROUTER_DEFAULT_LLM_MODEL,
  OPENROUTER_CHEAP_DEFAULT_MODEL, OPENROUTER_MEDIUM_DEFAULT_MODEL, OPENROUTER_EXPENSIVE_DEFAULT_MODEL,
  OPENROUTER_SUMMARIZE_DEFAULT_MODEL, OPENROUTER_EXTRACT_DEFAULT_MODEL, OPENROUTER_IMAGE_DEFAULT_MODEL,
  OPENROUTER_VIDEO_DEFAULT_MODEL,
  OPENROUTER_STT_DEFAULT_MODEL, OPENROUTER_TTS_DEFAULT_MODEL, OPENROUTER_TTS_DEFAULT_VOICE,
  OPENROUTER_VISION_DEFAULT_MODEL, OPENROUTER_EMBEDDING_DEFAULT_MODEL, OPENROUTER_PERPLEXITY_DEFAULT_MODEL,
  OPENROUTER_DECISION_DEFAULT_ENDPOINT, OPENROUTER_DECISION_DEFAULT_MODEL,
  OPENROUTER_CLAIRIC_DEFAULT_MODEL, getExtractionEndpointForGateway,
  getDecisionEndpointForGateway, readSettings, saveSettings,
} from "../store";
import { DOCS_RETRIEVAL_DEFAULTS } from "../chat/docs/docs-retrieval-config";
import { fetchGatewayModels, type GatewayModel } from "../services/ai/model-catalog";

import "./Settings.css";
import { DESKTOP_SETTINGS_CHANGED } from "../automation/desktop-events";

type SettingsProps = {
  onClose?: () => void;
  onSaved?: () => void | Promise<void>;
  onOpenServer?: () => void;
};

type LlmTierCardProps = { title: string; description: string; model: string; disabled: boolean; onModelChange: (value: string) => void };
const LlmTierCard: React.FC<LlmTierCardProps> = ({ title, description, model, disabled, onModelChange }) => <div className="settings-card"><div className="settings-card-header"><h4 className="settings-card-title">{title}</h4><p className="settings-card-description">{description}</p></div><div className="settings-field"><label className="settings-label">Model Name</label><input type="text" value={model} disabled={disabled} onChange={(event) => onModelChange(event.target.value)} className="settings-input" /></div></div>;

export const Settings: React.FC<SettingsProps> = ({
  onClose,
  onSaved,
  onOpenServer,
}) => {
  const [cliCommand, setCliCommand] = useState("");
  const [cliStatus, setCliStatus] = useState("");
  const [mcpLaunch, setMcpLaunch] = useState<{ command: string; args: string[] } | null>(null);
  const [mcpFormat, setMcpFormat] = useState("mcpServers");
  const [mcpStatus, setMcpStatus] = useState("");
  const mcpConfig = mcpLaunch ? JSON.stringify(mcpFormat === "servers"
    ? { servers: { mocu: { type: "stdio", ...mcpLaunch } } }
    : { mcpServers: { mocu: mcpLaunch } }, null, 2) : "";
  useEffect(() => {
    let active = true;
    void invoke<string>("desktop_cli_example").then((command) => {
      if (active) setCliCommand(command);
    }).catch(() => {});
    void invoke<{ command: string; args: string[] }>("desktop_mcp_launch").then((launch) => {
      if (active) setMcpLaunch(launch);
    }).catch(() => {
      if (active) setMcpStatus("The MCP bridge is unavailable in this build.");
    });
    return () => { active = false; };
  }, []);
  // Shared LLM gateway settings
  const settingsScroll = useRef<HTMLDivElement>(null);
  const [apiKey, setApiKey] = useState("");
  const [gatewayProvider, setGatewayProvider] = useState<"openrouter" | "custom">("openrouter");
  const [gatewayBaseUrl, setGatewayBaseUrl] = useState(OPENROUTER_GATEWAY_URL);
  const [agentModels, setAgentModels] = useState<GatewayModel[]>([]);
  const [agentModelsError, setAgentModelsError] = useState(false);
  const [isLoadingAgentModels, setIsLoadingAgentModels] = useState(false);
  const agentModelsRequest = useRef(0);
  useEffect(() => {
    setAgentModels([]);
    setAgentModelsError(false);
    setIsLoadingAgentModels(false);
    return () => { agentModelsRequest.current += 1; };
  }, [gatewayBaseUrl, apiKey]);

  const loadAgentModels = async () => {
    const request = ++agentModelsRequest.current;
    setIsLoadingAgentModels(true);
    setAgentModelsError(false);
    try {
      const models = await fetchGatewayModels(gatewayBaseUrl, apiKey);
      if (agentModelsRequest.current === request) setAgentModels(models);
    } catch {
      if (agentModelsRequest.current === request) setAgentModelsError(true);
    } finally {
      if (agentModelsRequest.current === request) setIsLoadingAgentModels(false);
    }
  };
  const [llmModel, setLlmModel] = useState(OPENROUTER_DEFAULT_LLM_MODEL);
  // Keep legacy dedicated keys until the user explicitly switches gateways.
  const [dedicatedKeys, setDedicatedKeys] = useState({ embedding: "", vision: "", perplexity: "" });
  const [embeddingBaseUrl, setEmbeddingBaseUrl] = useState(OPENROUTER_GATEWAY_URL);

  const [cheapModel, setCheapModel] = useState(OPENROUTER_CHEAP_DEFAULT_MODEL);
  const [mediumModel, setMediumModel] = useState(OPENROUTER_MEDIUM_DEFAULT_MODEL);
  const [expensiveModel, setExpensiveModel] = useState(OPENROUTER_EXPENSIVE_DEFAULT_MODEL);
  const [summarizeModel, setSummarizeModel] = useState(OPENROUTER_SUMMARIZE_DEFAULT_MODEL);
  const [extractModel, setExtractModel] = useState(OPENROUTER_EXTRACT_DEFAULT_MODEL);
  const [clairicModel, setClairicModel] = useState(OPENROUTER_CLAIRIC_DEFAULT_MODEL);
  const [extractionEndpointUrl, setExtractionEndpointUrl] = useState(getExtractionEndpointForGateway(OPENROUTER_GATEWAY_URL));
  const [imageModel, setImageModel] = useState(OPENROUTER_IMAGE_DEFAULT_MODEL);
  const [videoModel, setVideoModel] = useState(OPENROUTER_VIDEO_DEFAULT_MODEL);

  // Speech settings
  const [sttModel, setSttModel] = useState(OPENROUTER_STT_DEFAULT_MODEL);
  const [ttsModel, setTtsModel] = useState(OPENROUTER_TTS_DEFAULT_MODEL);
  const [ttsVoice, setTtsVoice] = useState(OPENROUTER_TTS_DEFAULT_VOICE);

  // Embedding settings
  const [embeddingModel, setEmbeddingModel] = useState(OPENROUTER_EMBEDDING_DEFAULT_MODEL);

  // Vision settings
  const [visionModel, setVisionModel] = useState(OPENROUTER_VISION_DEFAULT_MODEL);

  // Perplexity settings
  const [perplexityModel, setPerplexityModel] = useState(OPENROUTER_PERPLEXITY_DEFAULT_MODEL);
  const [searchDepth, setSearchDepth] = useState(3);

  // Decision (Jev) settings
  const [decisionApiKey, setDecisionApiKey] = useState("");
  const [decisionEndpointUrl, setDecisionEndpointUrl] = useState(OPENROUTER_DECISION_DEFAULT_ENDPOINT);
  const [decisionModel, setDecisionModel] = useState(OPENROUTER_DECISION_DEFAULT_MODEL);

  // Docs retrieval settings (hybrid search)
  const [docsBm25Weight, setDocsBm25Weight] = useState(
    DOCS_RETRIEVAL_DEFAULTS.weights.bm25,
  );
  const [docsKeywordWeight, setDocsKeywordWeight] = useState(
    DOCS_RETRIEVAL_DEFAULTS.weights.keyword,
  );
  const [docsEmbeddingWeight, setDocsEmbeddingWeight] = useState(
    DOCS_RETRIEVAL_DEFAULTS.weights.embedding,
  );
  const [docsRelevanceThreshold, setDocsRelevanceThreshold] = useState(
    DOCS_RETRIEVAL_DEFAULTS.relevanceThreshold,
  );
  const [docsResultCap, setDocsResultCap] = useState(
    DOCS_RETRIEVAL_DEFAULTS.resultCap,
  );
  const [docsCandidateDepth, setDocsCandidateDepth] = useState(
    DOCS_RETRIEVAL_DEFAULTS.candidateDepth,
  );
  const [docsJevEnabled, setDocsJevEnabled] = useState(
    DOCS_RETRIEVAL_DEFAULTS.jev.enabled,
  );
  const [docsJevCandidateLimit, setDocsJevCandidateLimit] = useState(
    DOCS_RETRIEVAL_DEFAULTS.jev.candidateLimit,
  );
  const [docsJevTimeoutMs, setDocsJevTimeoutMs] = useState(
    DOCS_RETRIEVAL_DEFAULTS.jev.timeoutMs,
  );
  const [docsJevWeight, setDocsJevWeight] = useState(
    DOCS_RETRIEVAL_DEFAULTS.jev.weight,
  );

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [gatewayError, setGatewayError] = useState("");
  const [isCheckingForUpdates, setIsCheckingForUpdates] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const appWindow = getCurrentWebviewWindow();

  useEffect(() => {
    let isMounted = true;

    const loadSettings = async () => {
      try {
        const settings = await readSettings();

        if (!isMounted) {
          return;
        }

        setApiKey(settings.apiKey);
        setGatewayBaseUrl(settings.gatewayBaseUrl || OPENROUTER_GATEWAY_URL);
        setEmbeddingBaseUrl(settings.embeddingBaseUrl || settings.gatewayBaseUrl || OPENROUTER_GATEWAY_URL);
        const isDefaultOpenRouter = settings.gatewayBaseUrl.replace(/\/+$/, "") === OPENROUTER_GATEWAY_URL;
        setGatewayProvider(isDefaultOpenRouter ? "openrouter" : "custom");
        setLlmModel(settings.llmModel);
        setDedicatedKeys({
          embedding: settings.embeddingApiKey === settings.apiKey ? "" : settings.embeddingApiKey,
          vision: settings.visionApiKey === settings.apiKey ? "" : settings.visionApiKey,
          perplexity: settings.perplexityApiKey === settings.apiKey ? "" : settings.perplexityApiKey,
        });
        setCheapModel(settings.cheapModel);
        setMediumModel(settings.mediumModel);
        setExpensiveModel(settings.expensiveModel);
        setSummarizeModel(settings.summarizeModel);
        setExtractModel(settings.extractModel);
        setClairicModel(settings.clairicModel);
        setExtractionEndpointUrl(settings.extractionEndpointUrl);
        setImageModel(settings.imageModel);
        setVideoModel(settings.videoModel);
        setSttModel(settings.sttModel);
        setTtsModel(settings.ttsModel);
        setTtsVoice(settings.ttsVoice);

        setEmbeddingModel(settings.embeddingModel);
        setVisionModel(settings.visionModel);
        setPerplexityModel(settings.perplexityModel);
        setSearchDepth(settings.searchDepth);

        setDecisionApiKey(settings.decisionApiKey);
        setDecisionEndpointUrl(settings.decisionEndpointUrl);
        setDecisionModel(settings.decisionModel);

        setDocsBm25Weight(settings.docsBm25Weight);
        setDocsKeywordWeight(settings.docsKeywordWeight);
        setDocsEmbeddingWeight(settings.docsEmbeddingWeight);
        setDocsRelevanceThreshold(settings.docsRelevanceThreshold);
        setDocsResultCap(settings.docsResultCap);
        setDocsCandidateDepth(settings.docsCandidateDepth);
        setDocsJevEnabled(settings.docsJevEnabled);
        setDocsJevCandidateLimit(settings.docsJevCandidateLimit);
        setDocsJevTimeoutMs(settings.docsJevTimeoutMs);
        setDocsJevWeight(settings.docsJevWeight);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    const refresh = () => { void loadSettings(); };
    refresh();
    window.addEventListener(DESKTOP_SETTINGS_CHANGED, refresh);

    return () => {
      isMounted = false;
      window.removeEventListener(DESKTOP_SETTINGS_CHANGED, refresh);
    };
  }, []);

  const changeGatewayBaseUrl = (nextBaseUrl: string) => {
    // Follow the shared URL unless the user customized an API endpoint.
    if (!decisionEndpointUrl || decisionEndpointUrl === getDecisionEndpointForGateway(gatewayBaseUrl)) {
      setDecisionEndpointUrl(getDecisionEndpointForGateway(nextBaseUrl));
    }
    if (!extractionEndpointUrl || extractionEndpointUrl === getExtractionEndpointForGateway(gatewayBaseUrl)) {
      setExtractionEndpointUrl(getExtractionEndpointForGateway(nextBaseUrl));
    }
    setGatewayBaseUrl(nextBaseUrl);
    if (!embeddingBaseUrl || embeddingBaseUrl === gatewayBaseUrl) {
      setEmbeddingBaseUrl(nextBaseUrl);
    }
    setGatewayError("");
  };

  const changeGatewayProvider = (provider: "openrouter" | "custom") => {
    setGatewayProvider(provider);
    setApiKey("");
    setDedicatedKeys({ embedding: "", vision: "", perplexity: "" });
    setDecisionApiKey("");
    const nextBaseUrl = provider === "openrouter" ? OPENROUTER_GATEWAY_URL : "";
    setGatewayBaseUrl(nextBaseUrl);
    setEmbeddingBaseUrl(nextBaseUrl);
    setDecisionEndpointUrl(getDecisionEndpointForGateway(nextBaseUrl));
    setExtractionEndpointUrl(getExtractionEndpointForGateway(nextBaseUrl));
    setGatewayError("");
    // Deliberately leave all model selections unchanged.
  };
  const handleSave = async () => {
    if (isSaving) {
      return;
    }

    if (!apiKey.trim() || (gatewayProvider === "custom" && !gatewayBaseUrl.trim())) {
      setGatewayError(gatewayProvider === "custom"
        ? "Enter both the custom gateway base URL and API key."
        : "Enter your OpenRouter API key to continue.");
      return;
    }
    setGatewayError("");

    setIsSaving(true);

    try {
      await saveSettings({
        apiKey,
        gatewayBaseUrl,
        llmModel,
        cheapBaseUrl: gatewayBaseUrl,
        cheapModel,
        summarizeModel,
        extractModel,
        clairicModel,
        extractionEndpointUrl,

        mediumBaseUrl: gatewayBaseUrl,
        mediumModel,

        expensiveBaseUrl: gatewayBaseUrl,
        expensiveModel,

        // Speech settings
        sttModel,
        ttsModel,
        ttsVoice,

        embeddingApiKey: dedicatedKeys.embedding,
        embeddingBaseUrl,
        embeddingModel,

        visionApiKey: dedicatedKeys.vision,
        visionBaseUrl: gatewayBaseUrl,
        visionModel,
        imageModel,
        videoModel,

        perplexityApiKey: dedicatedKeys.perplexity,
        perplexityBaseUrl: gatewayBaseUrl,
        perplexityModel,
        searchDepth,

        decisionApiKey,
        decisionEndpointUrl,
        decisionModel,

        docsBm25Weight,
        docsKeywordWeight,
        docsEmbeddingWeight,
        docsRelevanceThreshold,
        docsResultCap,
        docsCandidateDepth,
        docsJevEnabled,
        docsJevCandidateLimit,
        docsJevTimeoutMs,
        docsJevWeight,
      });

      /*
       * Embedded mode: hand control back to the chat page.
       * Standalone fallback: close the settings window.
       */
      if (onSaved) {
        await onSaved();
      }

      if (onClose) {
        onClose();
      } else {
        await appWindow.close();
      }
    } catch (error) {
      console.error("Failed to save settings:", error);
      setGatewayError("Could not save settings. Please try again.");
      setIsSaving(false);
    }
  };

  const handleCheckForUpdates = async () => {
    if (isCheckingForUpdates || isInstallingUpdate) {
      return;
    }

    setIsCheckingForUpdates(true);
    setUpdateStatus("Checking for updates...");
    setUpdateProgress(null);

    try {
      if (availableUpdate) {
        await availableUpdate.close();
        setAvailableUpdate(null);
      }

      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdateStatus(`Version ${update.version} is available.`);
      } else {
        setAvailableUpdate(null);
        setUpdateStatus("Mocu is up to date.");
      }
    } catch (error) {
      console.error("Failed to check for Mocu updates:", error);
      setUpdateStatus("Could not check for updates. Please check your internet connection and try again.");
    } finally {
      setIsCheckingForUpdates(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!availableUpdate || isCheckingForUpdates || isInstallingUpdate) {
      return;
    }

    const confirmed = window.confirm(
      `Download and install Mocu ${availableUpdate.version} now? The app will restart when the update is ready.`,
    );
    if (!confirmed) {
      return;
    }

    const update = availableUpdate;
    let downloadedBytes = 0;
    let totalBytes: number | undefined;
    setIsInstallingUpdate(true);
    setUpdateProgress(0);
    setUpdateStatus("Downloading update...");

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength;
          setUpdateStatus("Downloading update...");
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes && totalBytes > 0) {
            setUpdateProgress(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
          }
        } else if (event.event === "Finished") {
          setUpdateProgress(100);
          setUpdateStatus("Installing update and restarting Mocu...");
        }
      });

      await update.close();
      setAvailableUpdate(null);
      await relaunch();
    } catch (error) {
      console.error("Failed to install Mocu update:", error);
      setUpdateProgress(null);
      setUpdateStatus("The update could not be installed. Please try again or download the latest release manually.");
    } finally {
      setIsInstallingUpdate(false);
    }
  };

  const handleCancel = async () => {
    if (isSaving) {
      return;
    }

    if (onClose) {
      onClose();
      return;
    }

    await appWindow.close();
  };

  if (isLoading) {
    return (
      <div className="settings-page">
        <div className="settings-loading">
          <span className="settings-loading-text">
            Loading settings...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="settings-page">
      <header className="settings-header">
        <div>
          <h3 className="settings-title">Settings</h3>
          <p className="settings-subtitle">
            Configure API keys, models and research options for Mocu.
          </p>
        </div>
      </header>

      <nav className="settings-section-nav" aria-label="Settings sections">
        {[
          { id: "models", label: "Models" },
          { id: "speech", label: "Speech" },
          { id: "media", label: "Media" },
          { id: "research", label: "Research" },
          { id: "server", label: "Personal Server" },
          { id: "cli", label: "CLI" },
          { id: "updates", label: "Updates" },
        ].map(({ id, label }) => (
          <button key={id} type="button" onClick={() => {
            const heading = settingsScroll.current?.querySelector<HTMLElement>(`[data-settings-section="${id}"]`);
            heading?.scrollIntoView({ block: "start" });
            heading?.focus({ preventScroll: true });
          }}>{label}</button>
        ))}
      </nav>

      <div className="settings-scroll" ref={settingsScroll}>
        {/* ---------- Models ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-title" data-settings-section="models" tabIndex={-1}>Models</h5>

          <div className="settings-model-configuration">
            <ChatGptSettings />
            <div className="settings-card">
              <div className="settings-card-header">
                <h4 className="settings-card-title">AI Gateway</h4>
                <p className="settings-card-description">
                  Start with OpenRouter: add your API key and Mocu is ready. You can switch to another OpenAI-compatible gateway anytime.
                </p>
              </div>

              <div className="settings-field">
                <label className="settings-label">Gateway</label>
                <select value={gatewayProvider} disabled={isSaving}
                  onChange={(event) => changeGatewayProvider(event.target.value as "openrouter" | "custom")}
                  className="settings-input">
                  <option value="openrouter">OpenRouter (recommended)</option>
                  <option value="custom">Custom OpenAI-compatible gateway</option>
                </select>
              </div>
              {gatewayProvider === "custom" && <div className="settings-field">
                <label className="settings-label">Shared Gateway Base URL</label>
                <input type="text" value={gatewayBaseUrl} disabled={isSaving}
                  onChange={(event) => changeGatewayBaseUrl(event.target.value)}
                  placeholder="https://your-gateway.example/v1" className="settings-input" required />
              </div>}
              <div className="settings-field">
                <label className="settings-label">API Key</label>
                <input
                  type="password"
                  value={apiKey}
                  disabled={isSaving}
                  onChange={(event) => { setApiKey(event.target.value); setGatewayError(""); }}
                  placeholder="Paste your gateway API key"
                  className="settings-input"
                />
                <p className="settings-card-description">
                  Shared by all models and Decision, unless you configure a separate key.
                </p>
                {gatewayError && <p className="settings-card-description" role="alert">{gatewayError}</p>}
              </div>
            </div>

          <div className="settings-card">
            <div className="settings-field">
              <label className="settings-label" htmlFor="settings-agent-model">Default Agent Model (API)</label>
              <p className="settings-card-description">
                Used by Build, Triggers, and agents without their own model when using the API gateway.
                This also sets the Expensive LLM tier.
              </p>
              <input id="settings-agent-model" type="text" value={expensiveModel}
                onChange={event => setExpensiveModel(event.target.value)}
                disabled={isSaving} className="settings-input" />
              <button type="button" className="settings-button-secondary"
                disabled={isSaving || isLoadingAgentModels || !gatewayBaseUrl.trim()}
                onClick={() => void loadAgentModels()}>
                {isLoadingAgentModels ? "Loading models…" : "Load gateway models"}
              </button>
              {agentModels.length > 0 && <select aria-label="Select a gateway model"
                className="settings-input" disabled={isSaving}
                value={agentModels.some(model => model.id === expensiveModel) ? expensiveModel : ""}
                onChange={event => setExpensiveModel(event.target.value)}>
                <option value="" disabled>Choose a model</option>
                {agentModels.map(model => <option key={model.id} value={model.id}>{model.id}</option>)}
              </select>}
              {agentModelsError && <p role="status" className="settings-card-description">
                Could not load gateway models. Check the gateway URL and API key, or enter a model ID above.
              </p>}
            </div>
          </div>

          <details className="settings-advanced"><summary>Customize models</summary>
            <div className="settings-card"><label className="settings-label">Main Chat Model</label><input type="text" value={llmModel} disabled={isSaving} onChange={(event) => setLlmModel(event.target.value)} className="settings-input" /></div>
            <LlmTierCard title="Cheap LLM" description="Fast, low-cost tasks." model={cheapModel} disabled={isSaving} onModelChange={setCheapModel} />
            <LlmTierCard title="Medium LLM" description="Balanced daily use." model={mediumModel} disabled={isSaving} onModelChange={setMediumModel} />
            <LlmTierCard title="Summarize LLM" description="Model for summarizing text." model={summarizeModel} disabled={isSaving} onModelChange={setSummarizeModel} />
            <LlmTierCard title="Extract LLM" description="Model for extracting named entities from text." model={extractModel} disabled={isSaving} onModelChange={setExtractModel} />
            <LlmTierCard title="Clairic Typed Extraction" description="Typed extraction, computation, estimates and forecasts through OpenRouter's Extractions API." model={clairicModel} disabled={isSaving} onModelChange={setClairicModel} />
            <div className="settings-card">
              <div className="settings-field">
                <label className="settings-label">Clairic Extractions API Endpoint</label>
                <input type="text" value={extractionEndpointUrl} disabled={isSaving}
                  onChange={(event) => setExtractionEndpointUrl(event.target.value)}
                  placeholder="https://openrouter.ai/api/alpha/extractions" className="settings-input" />
              </div>
            </div>
          </details>
          </div>

          <div className="settings-card settings-model-summary">
            <p className="settings-card-description">Current model configuration. A custom gateway must support the selected models and APIs.</p>
            <div className="settings-model-list">
              {[ ["Main chat", llmModel], ["Cheap", cheapModel], ["Medium", mediumModel], ["Expensive", expensiveModel], ["Summarize", summarizeModel], ["Extract", extractModel], ["Clairic extraction", clairicModel], ["STT", sttModel], ["TTS", ttsModel], ["Vision", visionModel], ["Image generation", imageModel], ["Video generation", videoModel], ["Embedding", embeddingModel], ["Perplexity", perplexityModel], ["Decision", decisionModel] ].map(([name, model]) => <div className="settings-model-row" key={name}><span className="settings-model-tier">{name}</span><span className="settings-model-id">{model}</span></div>)}
            </div>
          </div>
        </section>

        {/* ---------- Speech ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-label" data-settings-section="speech" tabIndex={-1}>Speech</h5>

          <div className="settings-card">
            <div className="settings-field">
              <label className="settings-label">STT Model</label>
              <input
                type="text"
                value={sttModel}
                disabled={isSaving}
                onChange={(event) => setSttModel(event.target.value)}
                placeholder="Your speech-to-text model name"
                className="settings-input"
              />
            </div>

            <div className="settings-grid-2">
              <div className="settings-field">
                <label className="settings-label">TTS Model</label>
                <input
                  type="text"
                  value={ttsModel}
                  disabled={isSaving}
                  onChange={(event) => setTtsModel(event.target.value)}
                  placeholder="TTS model"
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">TTS Voice</label>
                <input
                  type="text"
                  value={ttsVoice}
                  disabled={isSaving}
                  onChange={(event) => setTtsVoice(event.target.value)}
                  placeholder="Voice name"
                  className="settings-input"
                />
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Embedding ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-label">Embedding Model</h5>
          <div className="settings-card">
            <p className="settings-card-description">Use any embedding model supported by your provider's OpenAI-compatible embeddings API. Enter a base URL (for example, https://openrouter.ai/api/v1) or the full /embeddings endpoint.</p>
            <div className="settings-field">
              <label className="settings-label">Model</label>
              <input value={embeddingModel} disabled={isSaving} onChange={(event) => setEmbeddingModel(event.target.value)} className="settings-input" placeholder="amazon/titan-embed-text-v1" />
            </div>
            <div className="settings-field">
              <label className="settings-label">Embeddings API Base URL</label>
              <input type="text" value={embeddingBaseUrl} disabled={isSaving} onChange={(event) => setEmbeddingBaseUrl(event.target.value)} className="settings-input" placeholder="https://openrouter.ai/api/v1" />
            </div>
            <div className="settings-field">
              <label className="settings-label">Embeddings API Key (optional)</label>
              <input type="password" value={dedicatedKeys.embedding} disabled={isSaving} onChange={(event) => setDedicatedKeys((current) => ({ ...current, embedding: event.target.value }))} className="settings-input" placeholder="Leave blank to use the shared API key" />
            </div>
          </div>
        </section>

        {/* ---------- Vision ---------- */}
        <section className="settings-section"><h5 className="settings-section-label" data-settings-section="media" tabIndex={-1}>Vision Model</h5><div className="settings-card"><p className="settings-card-description">Uses the shared gateway URL and API key configured above.</p><div className="settings-field"><label className="settings-label">Model</label><input value={visionModel} disabled={isSaving} onChange={(event)=>setVisionModel(event.target.value)} className="settings-input"/></div></div></section>

        {/* ---------- Image generation ---------- */}
        <section className="settings-section"><h5 className="settings-section-label">Image Generation</h5><div className="settings-card"><p className="settings-card-description">Uses the shared gateway URL and API key configured above to generate and save images.</p><div className="settings-field"><label className="settings-label">Image Generation Model</label><input value={imageModel} disabled={isSaving} onChange={(event) => setImageModel(event.target.value)} className="settings-input" placeholder="qwen/qwen-image-2.1-turbo" /></div></div></section>

        <section className="settings-section"><h5 className="settings-section-label">Video Generation</h5><div className="settings-card"><p className="settings-card-description">Uses the shared gateway URL and API key configured above to generate, play, and save videos.</p><div className="settings-field"><label className="settings-label">Video Generation Model</label><input value={videoModel} disabled={isSaving} onChange={(event) => setVideoModel(event.target.value)} className="settings-input" placeholder="tbc/mischief-1" /></div></div></section>

        {/* ---------- Perplexity ---------- */}
        <section className="settings-section"><h5 className="settings-section-label" data-settings-section="research" tabIndex={-1}>Perplexity (Research Engine)</h5><div className="settings-card"><p className="settings-card-description">Uses the shared gateway URL and API key configured above.</p><div className="settings-grid-2"><div className="settings-field"><label className="settings-label">Model</label><input value={perplexityModel} disabled={isSaving} onChange={(event)=>setPerplexityModel(event.target.value)} className="settings-input"/></div><div className="settings-field"><label className="settings-label">Search Depth</label><input type="number" min="1" max="10" value={searchDepth} disabled={isSaving} onChange={(event)=>setSearchDepth(Number(event.target.value)||3)} className="settings-input"/></div></div></div></section>

        {/* ---------- Decision (Jev) ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-label">Decision</h5>

          <div className="settings-card">
            <div className="settings-card-header">
              <h4 className="settings-card-title">Decision settings</h4>
              <p className="settings-card-description">
                Uses the shared gateway API key and an automatically configured endpoint. You can override either below.
              </p>
            </div>

            <details className="settings-advanced">
              <summary>Advanced Decision settings</summary>
              <div className="settings-field">
                <label className="settings-label">Separate API Key (optional)</label>
                <input
                  type="password"
                  value={decisionApiKey}
                  disabled={isSaving}
                  onChange={(event) => setDecisionApiKey(event.target.value)}
                  placeholder="Leave blank to use the shared gateway key"
                  className="settings-input"
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">Endpoint URL</label>
                <input
                  type="text"
                  value={decisionEndpointUrl}
                  disabled={isSaving}
                  onChange={(event) => setDecisionEndpointUrl(event.target.value)}
                  placeholder="https://openrouter.ai/api/alpha/decisions"
                  className="settings-input"
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">Model</label>
                <input
                  type="text"
                  value={decisionModel}
                  disabled={isSaving}
                  onChange={(event) => setDecisionModel(event.target.value)}
                  placeholder="~typesafe/jev-latest"
                  className="settings-input"
                />
              </div>
            </details>
          </div>
        </section>
        {/* ---------- Docs search ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-label">Docs Search</h5>

          <div className="settings-card">
            <div className="settings-card-header">
              <h4 className="settings-card-title">Hybrid Retrieval</h4>
              <p className="settings-card-description">
                Saved docs are ranked by combining BM25, keyword and embedding
                scores with these weights. Signals that are unavailable for a
                query are dropped and the remaining weights are re-normalized.
              </p>
            </div>

            <div className="settings-grid-2">
              <div className="settings-field">
                <label className="settings-label">BM25 Weight (0–1)</label>
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={docsBm25Weight}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsBm25Weight(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.weights.bm25,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Keyword Weight (0–1)</label>
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={docsKeywordWeight}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsKeywordWeight(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.weights.keyword,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Embedding Weight (0–1)</label>
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={docsEmbeddingWeight}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsEmbeddingWeight(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.weights.embedding,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Relevance Threshold (0–1)</label>
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={docsRelevanceThreshold}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsRelevanceThreshold(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.relevanceThreshold,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Result Cap (1–50)</label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={docsResultCap}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsResultCap(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.resultCap,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Candidate Depth (1–200)</label>
                <input
                  type="number"
                  min="1"
                  max="200"
                  value={docsCandidateDepth}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsCandidateDepth(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.candidateDepth,
                    );
                  }}
                  className="settings-input"
                />
              </div>
            </div>
          </div>

          <div className="settings-card">
            <div className="settings-card-header">
              <h4 className="settings-card-title">Jev Relevance Refinement</h4>
              <p className="settings-card-description">
                Optional: one bounded Jev call per search evaluates the top candidates using only compact IDs, titles, and descriptions. Its relevance scores gate and refine the hybrid score; if Jev fails, search falls back to the deterministic hybrid score. The relevance threshold filters final scores, while the result cap separately limits the number of returned results.
              </p>
            </div>

            <div className="settings-grid-2">
              <div className="settings-field">
                <label className="settings-label">Enable Jev Refinement</label>
                <select
                  value={docsJevEnabled ? "on" : "off"}
                  disabled={isSaving}
                  onChange={(event) =>
                    setDocsJevEnabled(event.target.value === "on")
                  }
                  className="settings-input"
                >
                  <option value="off">Off (deterministic hybrid only)</option>
                  <option value="on">On (one bounded Jev call per search)</option>
                </select>
              </div>

              <div className="settings-field">
                <label className="settings-label">Jev Candidate Limit (1–20)</label>
                <input type="number"
                  min="1"
                  max="20"
                  value={docsJevCandidateLimit}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsJevCandidateLimit(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.jev.candidateLimit,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Jev Timeout (500–30,000 ms)</label>
                <input
                  type="number"
                  min="500"
                  max="30000"
                  step="100"
                  value={docsJevTimeoutMs}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsJevTimeoutMs(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.jev.timeoutMs,
                    );
                  }}
                  className="settings-input"
                />
              </div>

              <div className="settings-field">
                <label className="settings-label">Jev Weight (0–1)</label>
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={docsJevWeight}
                  disabled={isSaving}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    setDocsJevWeight(
                      Number.isFinite(nextValue)
                        ? nextValue
                        : DOCS_RETRIEVAL_DEFAULTS.jev.weight,
                    );
                  }}
                  className="settings-input"
                />
              </div>
            </div>
          </div>
        </section>

        {/* ---------- App updates ---------- */}
        <section className="settings-section">
          <h5 className="settings-section-label" data-settings-section="server" tabIndex={-1}>Personal Server</h5>
          <div className="settings-card"><h4 className="settings-card-title">Server &amp; workers</h4><p className="settings-card-description">Manage your VPS connection, live worker status and execution activity in the Server tab.</p>
            {onOpenServer&&<button type="button" className="settings-button-secondary" onClick={onOpenServer}>Open Server</button>}
          </div>
        </section>
        <section className="settings-section">
          <h5 className="settings-section-label" data-settings-section="cli" tabIndex={-1}>Command Line &amp; Integrations</h5>
          <div className="settings-card">
            <p className="settings-card-description">Use the CLI from a terminal on this computer while Mocu is running.</p>
            {cliCommand && <div className="settings-field">
              <label className="settings-label" htmlFor="desktop-cli-example">List available commands</label>
              <input id="desktop-cli-example" className="settings-input" value={cliCommand} readOnly onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="settings-button-secondary" onClick={() => {
                void navigator.clipboard.writeText(cliCommand).then(
                  () => setCliStatus("Command copied."),
                  () => setCliStatus("Select the command above to copy it."),
                );
              }}>Copy command</button>
              {cliStatus && <p role="status">{cliStatus}</p>}
            </div>}
          </div>
          <div className="settings-card">
            <h4 className="settings-card-title">Connect another app (MCP)</h4>
            <p className="settings-card-description">Add Mocu as a local MCP server. Keep Mocu open and make sure the client can run Node.js 22 or later.</p>
            {mcpLaunch && <div className="settings-field">
              <label className="settings-label" htmlFor="desktop-mcp-format">Client configuration format</label>
              <select id="desktop-mcp-format" className="settings-input" value={mcpFormat} onChange={(event) => {
                setMcpFormat(event.target.value);
                setMcpStatus("");
              }}>
                <option value="mcpServers">Claude Desktop and other clients (mcpServers)</option>
                <option value="servers">VS Code (servers)</option>
              </select>
              <textarea aria-label="Mocu MCP configuration" className="settings-input" rows={10} value={mcpConfig} readOnly onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="settings-button-secondary" onClick={() => {
                void navigator.clipboard.writeText(mcpConfig).then(
                  () => setMcpStatus("Configuration copied."),
                  () => setMcpStatus("Select the configuration above to copy it."),
                );
              }}>Copy configuration</button>
            </div>}
            {mcpStatus && <p role="status">{mcpStatus}</p>}
          </div>
        </section>
        <section className="settings-section">
          <h5 className="settings-section-label" data-settings-section="updates" tabIndex={-1}>Software Updates</h5>
          <div className="settings-card">
            <div className="settings-card-header">
              <h4 className="settings-card-title">Keep Mocu up to date</h4>
              <p className="settings-card-description">
                Check GitHub for a newer version. If one is available, you can download and install it here.
              </p>
            </div>

            {updateStatus && <p className="settings-update-status" role="status" aria-live="polite">{updateStatus}</p>}
            {updateProgress !== null && <div className="settings-update-progress" aria-label="Update download progress">
              <progress value={updateProgress} max={100} />
              <span>{updateProgress}%</span>
            </div>}

            <div className="settings-update-actions">
              <button
                type="button"
                onClick={handleCheckForUpdates}
                disabled={isCheckingForUpdates || isInstallingUpdate}
                className="settings-button-secondary"
              >
                {isCheckingForUpdates ? "Checking..." : "Check for Updates"}
              </button>
              {availableUpdate && <button
                type="button"
                onClick={handleInstallUpdate}
                disabled={isCheckingForUpdates || isInstallingUpdate}
                className="settings-button-primary"
              >
                {isInstallingUpdate ? "Installing..." : `Install ${availableUpdate.version}`}
              </button>}
            </div>
          </div>
        </section>
      </div>

      <footer className="settings-footer">
        <button
          type="button"
          onClick={handleCancel}
          disabled={isSaving}
          className="settings-button-secondary"
        >
          Cancel
        </button>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="settings-button-primary"
        >
          {isSaving ? "Saving..." : "Save Changes"}
        </button>
      </footer>
    </div>
  );
};

import { useEffect, useState } from "react";
import { DESKTOP_RESOURCES_CHANGED } from "../../automation/desktop-events";
import { Check, FolderPlus, LoaderCircle, PackagePlus, RefreshCw } from "lucide-react";
import { isNewerExtensionVersion } from "../services/extension-version";
import { IntegrationEmpty, IntegrationSearch } from "../../components/IntegrationControls";
import { ResourceDeleteDialog } from "../../components/ResourceDeleteDialog";
import { open } from "@tauri-apps/plugin-dialog";
import { ExtensionCard } from "./ExtensionCard";
import { useExtensions } from "../hooks/useExtensions";
import "./extensions.css";

type ExtensionsView = "browse" | "installed";

export function ExtensionsPage() {
  const {
    extensions,
    catalog,
    loading,
    error,
    refresh,
    install,
    installBundled,
    updateBundled,
    uninstall,
  } = useExtensions();
  useEffect(() => {
    const reload = () => { void refresh(); };
    window.addEventListener(DESKTOP_RESOURCES_CHANGED, reload);
    return () => window.removeEventListener(DESKTOP_RESOURCES_CHANGED, reload);
  }, [refresh]);

  const [query, setQuery] = useState("");
  const [view, setView] = useState<ExtensionsView>("browse");
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [busyMessages, setBusyMessages] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState<string | null>(null);
  const [extensionToDelete, setExtensionToDelete] = useState<{ id: string; name: string } | null>(null);

  const installedIds = new Set(extensions.map((extension) => extension.manifest.id));
  const search = query.trim().toLocaleLowerCase();
  const catalogMatches = catalog.filter((entry) =>
    [entry.name, entry.description, entry.id, ...entry.tags].some((value) => value.toLocaleLowerCase().includes(search)),
  );
  const installedMatches = extensions.filter(({ manifest }) =>
    [manifest.name, manifest.description, manifest.id].some((value) => value.toLocaleLowerCase().includes(search)),
  );
  const resultCount = view === "browse" ? catalogMatches.length : installedMatches.length;


  const withBusy = async (
    id: string,
    action: () => Promise<unknown>,
    message: string,
    rethrow = false,
  ): Promise<void> => {
    setBusyIds((current) => new Set(current).add(id));
    setBusyMessages((current) => ({ ...current, [id]: message }));
    setPageError(null);

    try {
      await action();
    } catch (reason) {
      if (rethrow) throw reason;
      setPageError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setBusyMessages((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  };

  const handleInstallCatalog = (entryId: string): void => {
    const entry = catalog.find((candidate) => candidate.id === entryId);
    if (!entry) {
      setPageError(`Unknown bundled extension: ${entryId}`);
      return;
    }
    void withBusy(entryId, () => installBundled(entry), "Installing extension…");
  };

  const handleUninstall = (extensionId: string, extensionName: string): void => {
    setExtensionToDelete({ id: extensionId, name: extensionName });
  };

  const confirmUninstall = async (): Promise<void> => {
    if (!extensionToDelete) return;
    await withBusy(
      extensionToDelete.id,
      () => uninstall(extensionToDelete.id),
      "Uninstalling extension…",
      true,
    );
    setExtensionToDelete(null);
  };

  const handleInstallZip = async (): Promise<void> => {
    const selected = await open({
      filters: [{ name: "Extension archive", extensions: ["zip"] }],
      multiple: false,
      title: "Choose an extension ZIP file",
    });
    if (selected === null) return;
    const filePath = Array.isArray(selected) ? selected[0] : selected;
    if (filePath) {
      void withBusy("__zip__", () => install(filePath, false), "Installing extension from ZIP…");
    }
  };

  const handleInstallFolder = async (): Promise<void> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose an extension folder",
    });
    if (selected === null) return;
    const folderPath = Array.isArray(selected) ? selected[0] : selected;
    if (typeof folderPath === "string") {
      void withBusy("__folder__", () => install(folderPath, true), "Installing extension from folder…");
    }
  };

  return (
    <section className="extensions-page integration-page">
      <header className="extensions-header">
        <div className="extensions-heading">
          <h1>Extensions</h1>
          <p>Find extensions for your chats, install packages and manage their settings.</p>
        </div>
        <div className="extensions-header-actions">
          <button type="button" className="extensions-button" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
          <button type="button" className="extensions-button" disabled={loading} onClick={() => void handleInstallFolder()}>
            <FolderPlus size={16} aria-hidden="true" /> Install folder
          </button>
          <button type="button" className="extensions-button is-primary" disabled={loading} onClick={() => void handleInstallZip()}>
            <PackagePlus size={16} aria-hidden="true" /> Install ZIP
          </button>
        </div>
      </header>

      <div className="integration-toolbar">
      <nav className="extensions-tabs" aria-label="Extension views">
        <button
          type="button"
          className={`extensions-tab ${view === "browse" ? "is-active" : ""}`}
          aria-pressed={view === "browse"}
          onClick={() => setView("browse")}
        >
          Browse
        </button>
        <button
          type="button"
          className={`extensions-tab ${view === "installed" ? "is-active" : ""}`}
          aria-pressed={view === "installed"}
          onClick={() => setView("installed")}
        >
          Installed
          <span className="extensions-tab-count">{installedIds.size}</span>
        </button>
      </nav>
      <IntegrationSearch label="Search extensions" query={query} onChange={setQuery} resultLabel={loading ? undefined : `${resultCount} found`} />
      </div>

      {loading && <p className="extensions-status">Loading extensions…</p>}
      {error && <pre className="extensions-error">{error}</pre>}
      {pageError && <pre className="extensions-error">{pageError}</pre>}
      {Object.keys(busyMessages).length > 0 && (
        <div className="extensions-operation-status" role="status" aria-live="polite">
          <LoaderCircle size={16} />{Object.values(busyMessages)[0]}
        </div>
      )}

      {!loading && view === "browse" && (
        <section className="extensions-grid">
          {catalogMatches.length === 0 && (
            <IntegrationEmpty title={search ? "No matching extensions" : "No bundled extensions available"} />
          )}
          {catalogMatches.map((entry) => {
            const isInstalled = installedIds.has(entry.id);
            const isBusy = busyIds.has(entry.id);
            return (
              <article key={entry.id} className="extensions-card">
                <header className="extensions-card-header">
                  <h3>{entry.name}</h3>
                  <span className="extensions-card-badge">{entry.runtime}</span>
                </header>
                <p className="extensions-card-description">{entry.description}</p>
                <div className="extensions-card-meta">
                  <span>{entry.version}</span>
                  <span>by {entry.author}</span>
                </div>
                <div className="extensions-card-tags">
                  {entry.tags.map((tag) => <span key={tag} className="extensions-tag">{tag}</span>)}
                </div>
                <div className="extensions-card-actions">
                  {isInstalled ? (
                    <button type="button" className="extensions-button" onClick={() => { setQuery(entry.id); setView("installed"); }}>
                      <Check size={15} aria-hidden="true" /> Manage installed
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="extensions-button is-primary"
                      disabled={isBusy || loading}
                      onClick={() => handleInstallCatalog(entry.id)}
                    >
                      {isBusy ? "Installing…" : "Install"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {!loading && view === "installed" && (
        <section className="extensions-grid">
          {installedMatches.length === 0 && (
            <IntegrationEmpty title={search ? "No matching installed extensions" : "No extensions installed"}>
              {!search && <button type="button" className="extensions-button is-primary" onClick={() => setView("browse")}>Browse extensions</button>}
            </IntegrationEmpty>
          )}
          {installedMatches.map((extension) => {
            const bundledUpdate = catalog.find((candidate) =>
              candidate.id === extension.manifest.id &&
              isNewerExtensionVersion(candidate.version, extension.manifest.version),
            );
            return (
              <ExtensionCard
                key={extension.manifest.id}
                extension={extension}
                updateAvailable={Boolean(bundledUpdate)}
                updateVersion={bundledUpdate?.version}
                updateBusy={busyIds.has(extension.manifest.id)}
                onUpdate={() => {
                  if (bundledUpdate) void withBusy(
                    extension.manifest.id,
                    () => updateBundled(bundledUpdate),
                    `Updating to ${bundledUpdate.version}…`,
                  );
                }}
                onUninstall={(id) => handleUninstall(id, extension.manifest.name)}
              />
            );
          })}
        </section>
      )}

      {extensionToDelete ? (
        <ResourceDeleteDialog
          resourceType="Extension"
          resourceName={extensionToDelete.name}
          description="The installed extension and its files will be permanently removed."
          onCancel={() => setExtensionToDelete(null)}
          onConfirm={confirmUninstall}
        />
      ) : null}
    </section>
  );
}

import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import * as api from "../lib/api";
import { t } from "../lib/i18n";
import { errorMessage } from "../lib/rpc";
import { confirm } from "../shell/dialogs";
import { useLocale } from "../state/language";
import type { DictionaryMeta } from "../lib/types";

interface DownloadProgress {
  phase: "downloading" | "verifying" | "parsing" | "done" | string;
  received: number;
  total: number | null;
}

function kindLabel(kind: DictionaryMeta["kind"]): string {
  return kind === "wordnet" ? t("Open English WordNet") : t("StarDict pack");
}

function progressText(progress: DownloadProgress): string {
  if (progress.phase === "downloading") {
    if (progress.total && progress.total > 0) {
      const percent = Math.min(100, Math.round((progress.received / progress.total) * 100));
      return t("Downloading… {percent}%", { percent });
    }
    return t("Downloading…");
  }
  if (progress.phase === "verifying") return t("Checking the download…");
  if (progress.phase === "parsing") return t("Reading Open English WordNet…");
  return "";
}

export function DictionariesSettings() {
  useLocale();
  const [list, setList] = useState<DictionaryMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"import" | "archive" | "download" | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const found = await api.dictionaries.list();
      setList(found);
    } catch (e) {
      setError(t("Could not read the dictionary list: {reason}", { reason: errorMessage(e) }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    void listen<DownloadProgress>("dictionaries://progress", (event) => {
      setProgress(event.payload);
    })
      .then((unlisten) => {
        if (live) stop = unlisten;
        else unlisten();
      })
      .catch(() => {});
    return () => {
      live = false;
      stop?.();
    };
  }, []);

  const importPack = async (archive: boolean) => {
    setError(null);
    setNotice(null);
    try {
      const paths = await api.files.pickOpen({
        title: archive ? t("Choose a StarDict archive") : t("Choose a StarDict pack"),
        filters: [
          archive
            ? { name: t("StarDict archive"), extensions: ["tar.gz", "tgz", "tar.bz2", "tbz2"] }
            : { name: t("StarDict pack"), extensions: ["ifo"] },
        ],
      });
      if (paths.length === 0) return;
      setBusy(archive ? "archive" : "import");
      const meta = await api.dictionaries.importStarDict(paths[0]!);
      setNotice(t("Added {name}.", { name: meta.name }));
      await refresh();
    } catch (e) {
      setError(
        archive
          ? t("Could not add the StarDict archive: {reason}", { reason: errorMessage(e) })
          : t("Could not add the StarDict pack: {reason}", { reason: errorMessage(e) }),
      );
    } finally {
      setBusy(null);
    }
  };

  const downloadWordNet = async () => {
    setError(null);
    setNotice(null);
    setBusy("download");
    setProgress({ phase: "downloading", received: 0, total: null });
    try {
      const meta = await api.dictionaries.downloadWordNet();
      setNotice(t("Installed {name}.", { name: meta.name }));
      await refresh();
    } catch (e) {
      setError(t("Could not download Open English WordNet: {reason}", { reason: errorMessage(e) }));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const toggleDictionary = async (meta: DictionaryMeta, enabled: boolean) => {
    setError(null);
    setNotice(null);
    setPending((prev) => new Set(prev).add(meta.id));
    setList((prev) => prev.map((item) => (item.id === meta.id ? { ...item, enabled } : item)));
    try {
      const updated = await api.dictionaries.setEnabled(meta.id, enabled);
      setList((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (e) {
      setList((prev) =>
        prev.map((item) => (item.id === meta.id ? { ...item, enabled: meta.enabled } : item)),
      );
      setError(
        t("Could not change {name}: {reason}", { name: meta.name, reason: errorMessage(e) }),
      );
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        next.delete(meta.id);
        return next;
      });
    }
  };

  const removeDictionary = async (meta: DictionaryMeta) => {
    setError(null);
    setNotice(null);
    const yes = await confirm({
      title: t("Remove {name}?", { name: meta.name }),
      message: t("Lookups will no longer use this dictionary. You can add it again later."),
      confirmLabel: t("Remove"),
      danger: true,
    });
    if (!yes) return;
    try {
      await api.dictionaries.remove(meta.id);
      setNotice(t("Removed {name}.", { name: meta.name }));
      await refresh();
    } catch (e) {
      setError(
        t("Could not remove {name}: {reason}", { name: meta.name, reason: errorMessage(e) }),
      );
    }
  };

  const line = progress ? progressText(progress) : "";

  return (
    <section className="dictionaries-settings">
      <fieldset className="settings-group">
        <legend className="settings-legend">{t("Dictionaries")}</legend>
        <p className="muted settings-hint">
          {t(
            "Dictionaries and thesauri work offline in Yunus. Nothing is included with the app: add a StarDict pack from your computer, or download Open English WordNet.",
          )}
        </p>
        <div className="dictionary-actions-row">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => void importPack(false)}
          >
            {busy === "import" ? t("Adding…") : t("Add StarDict pack…")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => void importPack(true)}
          >
            {busy === "archive" ? t("Adding…") : t("Add StarDict archive…")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void downloadWordNet()}
          >
            {busy === "download" ? t("Downloading…") : t("Download Open English WordNet")}
          </button>
        </div>
        {line && (
          <div className="dictionary-progress" role="status">
            <span>{line}</span>
            {progress?.phase === "downloading" && progress.total ? (
              <progress max={progress.total} value={Math.min(progress.received, progress.total)} />
            ) : null}
          </div>
        )}
        <div className="dictionary-attribution">
          <p className="field-hint">
            {t(
              "Open English WordNet is released under CC BY 4.0. It is made by the Open English WordNet Community and derived from Princeton WordNet.",
            )}
          </p>
          <div className="dictionary-attribution-links">
            <button
              type="button"
              className="link-button"
              onClick={() => void api.app.openExternal("https://en-word.net/")}
            >
              {t("Open English WordNet website")}
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() =>
                void api.app.openExternal("https://creativecommons.org/licenses/by/4.0/")
              }
            >
              {t("CC BY 4.0 license")}
            </button>
          </div>
        </div>
        {error && (
          <p className="field-error dictionary-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="dictionary-notice" role="status">
            {notice}
          </p>
        )}
      </fieldset>

      <fieldset className="settings-group">
        <legend className="settings-legend">{t("Installed dictionaries")}</legend>
        {loading ? (
          <p className="muted">{t("Loading…")}</p>
        ) : list.length === 0 ? (
          <p className="muted">
            {t(
              "No dictionaries are installed. Add a StarDict pack or download Open English WordNet above.",
            )}
          </p>
        ) : (
          <ul className="dictionary-installed-list">
            {list.map((meta) => (
              <li key={meta.id} className="dictionary-installed-item">
                <div className="dictionary-installed-head">
                  <div className="dictionary-installed-title">
                    <strong>{meta.name}</strong>
                    <span className="badge">{kindLabel(meta.kind)}</span>
                  </div>
                  <label className="dictionary-enable-toggle">
                    <input
                      type="checkbox"
                      checked={meta.enabled}
                      disabled={pending.has(meta.id)}
                      aria-label={t("Use {name} in lookups", { name: meta.name })}
                      onChange={(e) => void toggleDictionary(meta, e.target.checked)}
                    />
                    <span>{t("Enabled")}</span>
                  </label>
                </div>
                <div className="dictionary-installed-meta">
                  {t("Source: {source}", { source: meta.source })}
                </div>
                {meta.description && (
                  <div className="dictionary-installed-desc">{meta.description}</div>
                )}
                <div className="dictionary-installed-license">
                  {t("License: {license}", { license: meta.license })}
                </div>
                <div className="dictionary-installed-actions">
                  <span className="faint">{t("{count} words", { count: meta.entryCount })}</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => void removeDictionary(meta)}
                  >
                    {t("Remove")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset className="settings-group">
        <legend className="settings-legend">{t("Credits")}</legend>
        {list.length === 0 ? (
          <p className="muted">{t("Dictionary credits appear here after you add a dictionary.")}</p>
        ) : (
          <ul className="dictionary-credits">
            {list.map((meta) => (
              <li key={meta.id} className="dictionary-credit">
                <strong>{meta.name}</strong>
                <div>{t("Source: {source}", { source: meta.source })}</div>
                <div className="dictionary-installed-license">
                  {t("License: {license}", { license: meta.license })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </section>
  );
}

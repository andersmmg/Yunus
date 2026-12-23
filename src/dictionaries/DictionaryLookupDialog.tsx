import {
  Fragment,
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import * as api from "../lib/api";
import type { DictionaryLookup, DictionaryMeta, LookupSense } from "../lib/types";
import { observeTheme } from "../extras/common/theme";
import { errorMessage } from "../lib/rpc";
import { t } from "../lib/i18n";
import { showDialog } from "../shell/dialogs";
import { useNav } from "../state/nav";
import { useLocale } from "../state/language";

function cleanQuery(text: string): string {
  return text
    .trim()
    .replace(/^[^\p{L}\p{N}+#]+|[^\p{L}\p{N}+#]+$/gu, "")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

const SAFE_HTML_TAGS = new Set([
  "i",
  "em",
  "b",
  "strong",
  "ol",
  "ul",
  "li",
  "br",
  "p",
  "sub",
  "sup",
  "blockquote",
]);

import { currentPanelBackground, readableColor } from "./color";

function renderSafeHtmlNode(
  node: Node,
  key: string,
  background: string,
  onLookup: (word: string) => void,
): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "script" || tag === "style") return null;
  if (tag === "kref") {
    const word = (element.textContent ?? "").trim();
    if (!word) return null;
    const first = element.firstChild;
    if (first?.nodeType === Node.TEXT_NODE) {
      first.textContent = (first.textContent ?? "").replace(/^\s+/, "");
    }
    const last = element.lastChild;
    if (last?.nodeType === Node.TEXT_NODE) {
      last.textContent = (last.textContent ?? "").replace(/\s+$/, "");
    }
    const children = Array.from(element.childNodes).map((child, index) =>
      renderSafeHtmlNode(child, `${key}:${index}`, background, onLookup),
    );
    return (
      <button key={key} type="button" className="dictionary-kref" onClick={() => onLookup(word)}>
        {children}
      </button>
    );
  }
  const children = Array.from(element.childNodes).map((child, index) =>
    renderSafeHtmlNode(child, `${key}:${index}`, background, onLookup),
  );
  if (tag === "k") return <Fragment key={key}>{children}</Fragment>;
  if (tag === "c") {
    const color = readableColor(element.getAttribute("c"), background);
    if (!color) return <Fragment key={key}>{children}</Fragment>;
    return (
      <span key={key} style={{ color }}>
        {children}
      </span>
    );
  }
  if (!SAFE_HTML_TAGS.has(tag)) return <Fragment key={key}>{children}</Fragment>;
  if (tag === "br") return <br key={key} />;
  return createElement(tag, { key }, ...children);
}

function SafeDefinition({
  text,
  html,
  background,
  onLookup,
}: {
  text: string;
  html?: string;
  background: string;
  onLookup: (word: string) => void;
}) {
  if (!html) return <>{text}</>;
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (
    <>
      {Array.from(doc.body.childNodes).map((node, index) =>
        renderSafeHtmlNode(node, `node:${index}`, background, onLookup),
      )}
    </>
  );
}

function normalizeSense(raw: unknown): LookupSense {
  const sense = asRecord(raw);
  const partOfSpeech = asText(sense.partOfSpeech);
  const definitionHtml = asText(sense.definitionHtml);
  const listKind =
    sense.listKind === "ordered" || sense.listKind === "unordered" ? sense.listKind : undefined;
  return {
    dictionaryId: asText(sense.dictionaryId),
    dictionaryName: asText(sense.dictionaryName),
    ...(partOfSpeech ? { partOfSpeech } : {}),
    definition: asText(sense.definition),
    ...(definitionHtml ? { definitionHtml } : {}),
    ...(sense.fromBlockquote === true ? { fromBlockquote: true } : {}),
    ...(listKind ? { listKind } : {}),
    examples: asStrings(sense.examples),
    synonyms: asStrings(sense.synonyms),
    antonyms: asStrings(sense.antonyms),
  };
}

function hasOwnSenseMarker(definition: string): boolean {
  return /^\s*(?:\d{1,3}\s*(?:[.)\]:》>]|\s|$)|[■•·*\-–—]|↘|↗|→)/.test(definition);
}

function SenseDetails({
  sense,
  background,
  onLookup,
}: {
  sense: LookupSense;
  background: string;
  onLookup: (word: string) => void;
}) {
  return (
    <>
      <div className="dictionary-definition">
        <SafeDefinition
          text={sense.definition}
          html={sense.definitionHtml}
          background={background}
          onLookup={onLookup}
        />
      </div>
      {sense.examples.length > 0 && (
        <ul className="dictionary-examples">
          {sense.examples.map((example) => (
            <li key={example}>{example}</li>
          ))}
        </ul>
      )}
      {sense.synonyms.length > 0 && (
        <div className="dictionary-relations">
          <span className="dictionary-relations-label">{t("Synonyms")}</span>
          {sense.synonyms.map((word) => (
            <button
              key={word}
              type="button"
              className="dictionary-word"
              onClick={() => onLookup(word)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      {sense.antonyms.length > 0 && (
        <div className="dictionary-relations">
          <span className="dictionary-relations-label">{t("Antonyms")}</span>
          {sense.antonyms.map((word) => (
            <button
              key={word}
              type="button"
              className="dictionary-word"
              onClick={() => onLookup(word)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      <div className="dictionary-source">
        {t("Source: {dictionary}", { dictionary: sense.dictionaryName })}
      </div>
    </>
  );
}

function normalizeLookup(raw: unknown, fallback: string): DictionaryLookup {
  const data = asRecord(raw);
  const senses = Array.isArray(data.senses) ? data.senses.map(normalizeSense) : [];
  const failed = Array.isArray(data.failed)
    ? data.failed.flatMap((item) => {
        const record = asRecord(item);
        const dictionary = asText(record.dictionary);
        const reason = asText(record.reason);
        return dictionary && reason ? [{ dictionary, reason }] : [];
      })
    : [];
  return {
    word: asText(data.word) || fallback,
    found: typeof data.found === "boolean" ? data.found : senses.length > 0,
    senses,
    preparing: asStrings(data.preparing),
    failed,
  };
}

interface SenseGroup {
  partOfSpeech?: string;
  senses: LookupSense[];
}

function groupSenses(senses: LookupSense[]): SenseGroup[] {
  const groups: SenseGroup[] = [];
  for (const sense of senses) {
    const last = groups.at(-1);
    if (last && last.partOfSpeech === sense.partOfSpeech) {
      last.senses.push(sense);
    } else {
      groups.push({
        ...(sense.partOfSpeech ? { partOfSpeech: sense.partOfSpeech } : {}),
        senses: [sense],
      });
    }
  }
  return groups;
}

interface LookupDialogProps {
  initial: string;
  close: () => void;
}

function DictionaryLookupDialog({ initial, close }: LookupDialogProps) {
  useLocale();
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState<DictionaryLookup | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<DictionaryMeta[] | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const [, setThemeRevision] = useState(0);
  const request = useRef(0);
  const queryRef = useRef(query);
  queryRef.current = query;
  const scopeRef = useRef<HTMLDivElement>(null);
  const scopeMenuRef = useRef<HTMLDivElement>(null);
  const enabledCount = sources?.filter((meta) => meta.enabled).length ?? 0;
  const totalCount = sources?.length ?? 0;
  const installedEmpty = sources !== null && totalCount === 0;
  const noEnabled = sources !== null && totalCount > 0 && enabledCount === 0;

  useEffect(() => observeTheme(() => setThemeRevision((revision) => revision + 1)), []);

  useEffect(() => {
    let live = true;
    void api.dictionaries
      .list()
      .then((list) => {
        if (live) setSources(list);
      })
      .catch(() => {
        if (live) setSources(null);
      });
    return () => {
      live = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (!scopeOpen || totalCount === 0) {
      setMenuPosition(null);
      return;
    }
    const update = () => {
      const anchor = scopeRef.current;
      if (!anchor) return;
      const buttonRect = anchor.getBoundingClientRect();
      const dialog = anchor.closest<HTMLElement>(".dialog");
      const dialogRect = dialog?.getBoundingClientRect();
      const dialogStyle = dialog ? getComputedStyle(dialog) : null;
      const paddingLeft = parseFloat(dialogStyle?.paddingLeft ?? "") || 0;
      const paddingRight = parseFloat(dialogStyle?.paddingRight ?? "") || 0;
      const paddingBottom = parseFloat(dialogStyle?.paddingBottom ?? "") || 0;
      const boundsLeft = (dialogRect?.left ?? 0) + paddingLeft;
      const boundsRight = (dialogRect?.right ?? window.innerWidth) - paddingRight;
      const boundsBottom = (dialogRect?.bottom ?? window.innerHeight) - paddingBottom;
      const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const width = Math.min(22 * rootFont, Math.max(0, boundsRight - boundsLeft));
      const top = Math.min(buttonRect.bottom + 4, boundsBottom);
      const right = Math.min(Math.max(buttonRect.right, boundsLeft + width), boundsRight);
      const left = Math.max(boundsLeft, right - width);
      const maxHeight = Math.max(0, boundsBottom - top);
      setMenuPosition({ top, left, width, maxHeight });
    };
    update();
    window.addEventListener("resize", update);
    const dialog = scopeRef.current?.closest<HTMLElement>(".dialog");
    dialog?.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (dialog && observer) observer.observe(dialog);
    return () => {
      window.removeEventListener("resize", update);
      dialog?.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [scopeOpen, totalCount]);

  useEffect(() => {
    if (!scopeOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideControl = scopeRef.current?.contains(target) ?? false;
      const insideMenu = scopeMenuRef.current?.contains(target) ?? false;
      if (!insideControl && !insideMenu) setScopeOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setScopeOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [scopeOpen]);

  const search = useCallback(async (raw: string) => {
    const term = cleanQuery(raw);
    if (!term) return;
    const id = request.current + 1;
    request.current = id;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const found = normalizeLookup(await api.dictionaries.lookup(term), term);
      if (request.current === id) setResult(found);
    } catch (e) {
      if (request.current === id) setError(errorMessage(e));
    } finally {
      if (request.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const term = cleanQuery(initial);
    if (term) void search(term);
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const preparing = result?.preparing ?? [];
  useEffect(() => {
    if (!result || (result.preparing?.length ?? 0) === 0) return;
    const timer = window.setTimeout(() => {
      void search(queryRef.current);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [result, search]);

  const openSettings = () => {
    close();
    useNav.getState().go({ view: "settings", tab: "dictionaries" });
  };

  const toggleSource = async (meta: DictionaryMeta, enabled: boolean) => {
    setScopeError(null);
    setSources(
      (prev) => prev?.map((item) => (item.id === meta.id ? { ...item, enabled } : item)) ?? prev,
    );
    setTogglingId(meta.id);
    try {
      const updated = await api.dictionaries.setEnabled(meta.id, enabled);
      setSources((prev) => prev?.map((item) => (item.id === updated.id ? updated : item)) ?? prev);
      if (cleanQuery(query)) void search(query);
    } catch (e) {
      setSources(
        (prev) =>
          prev?.map((item) => (item.id === meta.id ? { ...item, enabled: meta.enabled } : item)) ??
          prev,
      );
      setScopeError(
        t("Could not change {name}: {reason}", { name: meta.name, reason: errorMessage(e) }),
      );
    } finally {
      setTogglingId((current) => (current === meta.id ? null : current));
    }
  };

  const lookupWord = (word: string) => {
    setQuery(word);
    void search(word);
  };
  const panelBackground = currentPanelBackground();

  return (
    <div className="dictionary-lookup">
      <div className="dictionary-lookup-head">
        <h2 id="dialog-title" className="dialog-title">
          {t("Look up a word")}
        </h2>
        {totalCount > 0 && (
          <div className="dictionary-scope" ref={scopeRef}>
            <button
              type="button"
              className="btn btn-sm dictionary-scope-button"
              aria-expanded={scopeOpen}
              aria-haspopup="true"
              onClick={() => setScopeOpen((open) => !open)}
            >
              {t("{enabled} of {total} enabled", { enabled: enabledCount, total: totalCount })}
            </button>
            {scopeOpen && menuPosition && (
              <div
                ref={scopeMenuRef}
                className="dictionary-scope-menu"
                role="group"
                aria-label={t("Dictionaries used for lookups")}
                data-dialog-popup
                style={{
                  position: "fixed",
                  top: menuPosition.top,
                  left: menuPosition.left,
                  width: menuPosition.width,
                  maxHeight: menuPosition.maxHeight,
                }}
              >
                {sources!.map((meta) => (
                  <label key={meta.id} className="dictionary-scope-item">
                    <input
                      type="checkbox"
                      checked={meta.enabled}
                      disabled={togglingId === meta.id}
                      onChange={(e) => void toggleSource(meta, e.target.checked)}
                    />
                    <span title={meta.name}>{meta.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {installedEmpty && (
        <div className="dictionary-no-sources" role="note">
          <p>
            {t(
              "No dictionaries are installed. Add a StarDict pack or download Open English WordNet in Settings.",
            )}
          </p>
          <button type="button" className="btn btn-sm" onClick={openSettings}>
            {t("Open dictionary settings")}
          </button>
        </div>
      )}
      <form
        className="dictionary-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
      >
        <input
          className="input dictionary-search-input"
          type="search"
          autoFocus
          spellCheck={false}
          aria-label={t("Look up a word")}
          placeholder={t("Type a word…")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={!cleanQuery(query)}>
          {t("Look up")}
        </button>
      </form>
      {scopeError && (
        <p className="field-error" role="alert">
          {scopeError}
        </p>
      )}
      {noEnabled && (
        <div className="dictionary-no-sources" role="note">
          <p>{t("No dictionaries are enabled. Turn one on in the list above.")}</p>
        </div>
      )}
      {!noEnabled && loading && (
        <p className="dictionary-status" role="status">
          {t("Looking up “{word}”…", { word: cleanQuery(query) })}
        </p>
      )}
      {!noEnabled && error && (
        <p className="field-error" role="alert">
          {t("Lookup failed: {reason}", { reason: error })}
        </p>
      )}
      {!noEnabled && result && !loading && (
        <div className="dictionary-results" aria-live="polite">
          {(result.failed ?? []).map((failure) => (
            <p key={`${failure.dictionary}:${failure.reason}`} className="field-error" role="alert">
              {t("Could not prepare {name}: {reason}", {
                name: failure.dictionary,
                reason: failure.reason,
              })}
            </p>
          ))}
          {preparing.length > 0 && (
            <p className="dictionary-status" role="status">
              {t("Preparing dictionaries…")}
            </p>
          )}
          {result.found ? (
            <>
              <p className="dictionary-results-title">
                {t("Definitions for “{word}”", { word: result.word })}
              </p>
              <ul className="dictionary-senses">
                {groupSenses(result.senses).map((group, groupIndex) => {
                  const plainBlocks = group.senses.some(
                    (sense) =>
                      sense.fromBlockquote === true ||
                      /^\s*<blockquote[\s>]/i.test(sense.definitionHtml ?? "") ||
                      hasOwnSenseMarker(sense.definition),
                  );
                  const unordered =
                    !plainBlocks &&
                    group.senses.some((sense) => sense.listKind === "unordered") &&
                    !group.senses.some((sense) => sense.listKind === "ordered");
                  const SenseList = unordered ? "ul" : "ol";
                  const items = group.senses.map((sense, senseIndex) => {
                    const key = `${sense.dictionaryId}:${groupIndex}:${senseIndex}`;
                    const body = (
                      <SenseDetails
                        sense={sense}
                        background={panelBackground}
                        onLookup={lookupWord}
                      />
                    );
                    return plainBlocks ? (
                      <div key={key} className="dictionary-sense" data-testid="dictionary-sense">
                        {body}
                      </div>
                    ) : (
                      <li key={key} className="dictionary-sense" data-testid="dictionary-sense">
                        {body}
                      </li>
                    );
                  });
                  return (
                    <li
                      key={`${groupIndex}:${group.partOfSpeech ?? ""}`}
                      className="dictionary-sense-group"
                      data-testid="dictionary-sense-group"
                    >
                      {group.partOfSpeech && (
                        <h3 className="dictionary-pos">
                          <em>{group.partOfSpeech}</em>
                        </h3>
                      )}
                      {plainBlocks ? (
                        <div className="dictionary-sense-list dictionary-sense-list-blocks">
                          {items}
                        </div>
                      ) : (
                        <SenseList className="dictionary-sense-list">{items}</SenseList>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : preparing.length === 0 ? (
            <p className="dictionary-empty" role="status">
              {t("No definitions found for “{word}”.", { word: result.word })}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Opens the lookup panel, with a word ready to search when one is given. */
export async function openDictionaryLookup(word = ""): Promise<void> {
  await showDialog<null>(
    (close) => <DictionaryLookupDialog initial={word} close={() => close(null)} />,
    null,
    { wide: true },
  );
}

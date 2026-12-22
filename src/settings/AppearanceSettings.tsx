import { useEffect, useState, type ReactNode } from "react";

import * as api from "../lib/api";
import { MAX_SCALE, MIN_SCALE, useSettings } from "../state/settings";
import { useThemes } from "../state/themes";
import { findTheme, resolveActiveTheme } from "../lib/themes";
import { registerCoreCommands } from "../shell/coreCommands";
import {
  DEFAULT_THEME_OVERRIDES,
  LINE_SPACING,
  PAGE_WIDTH,
  ROUNDING,
  THEMES,
  resolveThemeOverrides,
  type ParagraphStyle,
  type ThemeMode,
  type ThemeOverrides,
} from "../lib/settings";
import { t } from "../lib/i18n";
import { useLocale } from "../state/language";
import { ColorPicker } from "../shell/ColorPicker";
import { RangeInput } from "../shell/RangeInput";
import { ToggleGroup } from "../shell/ToggleGroup";
import { confirm } from "../shell/dialogs";
import { toast } from "../shell/toasts";
import { trackModifierKeys } from "../write/nameHighlight";
import { FontSelect } from "./FontSelect";
import { RangeRow } from "./RangeRow";

function themeText(id: string): { name: string; description: string } | null {
  const text: Record<string, { name: string; description: string }> = {
    encyclopedia: {
      name: t("Encyclopedia"),
      description: t("Clean reference-book styling, the default"),
    },
    parchment: { name: t("Parchment"), description: t("Warm paper and old-style serif type") },
    typewriter: { name: t("Typewriter"), description: t("Stark contrast and monospaced type") },
    midnight: { name: t("Midnight Ink"), description: t("Deep blue tones and a modern serif") },
    lorekeeper: { name: t("Lorekeeper"), description: t("Sepia ink, parchment and terracotta") },
    verdant: {
      name: t("Verdant"),
      description: t("Fresh greens and clean, modern type"),
    },
    contrast: {
      name: t("High contrast"),
      description: t("The strongest text contrast, and clear borders"),
    },
  };
  return text[id] ?? null;
}

function ScaleRow(props: {
  label: string;
  hint: string;
  value: number;
  onChange: (v: number) => void;
}) {
  useLocale();
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => {
    if (draft !== props.value) props.onChange(draft);
  };
  return (
    <label className="field">
      <span className="field-label">
        {t("{setting}: {percent}%", {
          setting: props.label,
          percent: Math.round(draft * 100),
        })}
      </span>
      <RangeInput
        min={MIN_SCALE}
        max={MAX_SCALE}
        step={0.05}
        value={draft}
        defaultValue={DEFAULT_SCALE}
        aria-label={props.label}
        style={{
          width: "20rem",
          maxWidth: "100%",
          accentColor: "var(--accent-control, var(--accent))",
        }}
        onChange={setDraft}
        onContextMenu={() => {
          setDraft(DEFAULT_SCALE);
          if (props.value !== DEFAULT_SCALE) props.onChange(DEFAULT_SCALE);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="field-hint">{props.hint}</span>
    </label>
  );
}

function RoundingRow(props: {
  label: string;
  hint: string;
  value: number;
  themeValue: number;
  overridden: boolean;
  onChange: (v: number) => void;
  onReset: () => void;
}) {
  useLocale();
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => {
    if (draft !== props.value) props.onChange(draft);
  };
  const reset = () => {
    setDraft(props.themeValue);
    if (props.overridden) props.onReset();
  };
  return (
    <label className="field">
      <span className="field-label">
        {t("{setting}: {percent}%", {
          setting: props.label,
          percent: Math.round(draft * 100),
        })}
      </span>
      <RangeInput
        min={ROUNDING.min}
        max={ROUNDING.max}
        step={ROUNDING.step}
        value={draft}
        defaultValue={draft}
        aria-label={props.label}
        style={{
          width: "20rem",
          maxWidth: "100%",
          accentColor: "var(--accent-control, var(--accent))",
        }}
        onChange={setDraft}
        onContextMenu={reset}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="field-hint">{props.hint}</span>
    </label>
  );
}

const paragraphStyles = (): { value: ParagraphStyle; label: string }[] => [
  { value: "spaced", label: t("Spaced paragraphs") },
  { value: "indented", label: t("First-line indents") },
  { value: "both", label: t("Both") },
];

const DEFAULT_SCALE = 1;

const SAMPLE_NAME = "Charles";

function markedName(sentence: string): ReactNode {
  const at = sentence.indexOf(SAMPLE_NAME);
  if (at < 0) return sentence;
  return (
    <>
      {sentence.slice(0, at)}
      <span className="name-mention">{SAMPLE_NAME}</span>
      {sentence.slice(at + SAMPLE_NAME.length)}
    </>
  );
}

function ManuscriptPage() {
  useLocale();
  const editor = useSettings((s) => s.settings.editor);
  const update = useSettings((s) => s.update);
  useEffect(() => {
    trackModifierKeys();
    document.documentElement.classList.toggle("names-quiet", !editor.highlightNames);
  }, [editor.highlightNames]);

  const resetPage = async () => {
    const accepted = await confirm({
      title: t("Reset page?"),
      message: t(
        "This resets the accent color, surface color, corner rounding, font overrides, line spacing, paragraph style and writing page width.",
      ),
      confirmLabel: t("Reset page"),
    });
    if (!accepted) return;
    await update({
      appearance: { overrides: { ...DEFAULT_THEME_OVERRIDES } },
      editor: {
        writingFont: "",
        writingFontInWiki: false,
        lineSpacing: LINE_SPACING.standard,
        paragraphStyle: "spaced",
        pageWidth: PAGE_WIDTH.standard,
      },
    });
  };

  const preview = (
    <div
      className="prose prose-manuscript writing-preview"
      role="group"
      aria-labelledby="writing-preview-label"
      data-testid="writing-preview"
    >
      <h1>{t("The Last Light")}</h1>
      <p>
        {t(
          "The lamps along the causeway had burned out one by one, and nobody had come to fill them.",
        )}
      </p>
      <p>
        {t(
          "She counted eleven dark posts between the gate and the water. The twelfth still held a little light, low and blue, like something trying not to be noticed.",
        )}
      </p>
      <p>{t('"Leave it," said the ferryman. She went on walking.')}</p>
      <p>{markedName(t("Charles was already waiting at the water."))}</p>
    </div>
  );

  return (
    <div className="settings-group" data-testid="page-settings">
      <div className="field-label writing-preview-label" id="writing-preview-label">
        {t("Preview")}
      </div>
      <div className="writing-preview-layout">
        {preview}
        <div className="writing-page-controls">
          <div className="field writing-paragraphs">
            <span className="field-label">{t("Paragraphs")}</span>
            <ToggleGroup
              label={t("Paragraphs")}
              value={editor.paragraphStyle}
              options={paragraphStyles()}
              onChange={(paragraphStyle) => void update({ editor: { paragraphStyle } })}
            />
          </div>
          <RangeRow
            label={t("Line spacing")}
            shown={Number(editor.lineSpacing).toFixed(2)}
            hint={t("The space from one line to the next, as a multiple of the text size.")}
            value={editor.lineSpacing}
            range={LINE_SPACING}
            defaultValue={LINE_SPACING.standard}
            onChange={(lineSpacing) => void update({ editor: { lineSpacing } })}
          />
          <button type="button" className="btn writing-reset" onClick={() => void resetPage()}>
            {t("Reset page")}
          </button>
        </div>
      </div>
    </div>
  );
}

function ThemeOverridesSection() {
  useLocale();
  const appearance = useSettings((s) => s.settings.appearance);
  const editor = useSettings((s) => s.settings.editor);
  const update = useSettings((s) => s.update);
  const overrides = appearance.overrides ?? DEFAULT_THEME_OVERRIDES;
  const wikiFont = overrides.wikiFont || (editor.writingFontInWiki ? editor.writingFont : "");
  const hasOverrides = Boolean(
    wikiFont ||
    overrides.headingFont ||
    overrides.accentColor ||
    overrides.surfaceColor ||
    typeof overrides.rounding === "number" ||
    overrides.uiFont,
  );
  const setOverride = (patch: Partial<ThemeOverrides>) =>
    void update({ appearance: { overrides: patch } });

  return (
    <fieldset className="settings-group" data-testid="theme-overrides">
      <legend className="settings-legend">{t("Theme overrides")}</legend>
      <p className="field-hint settings-hint">
        {t("Change parts of the theme. Leave a font on the theme's own to follow it.")}
      </p>
      <div className="settings-grid">
        <div className="field">
          <span className="field-label">{t("Wiki font")}</span>
          <FontSelect
            label={t("Wiki font")}
            category="wiki"
            value={wikiFont}
            onChange={(next) =>
              void update({
                appearance: { overrides: { wikiFont: next } },
                editor: { writingFontInWiki: false },
              })
            }
          />
        </div>
        <div className="field">
          <span className="field-label">{t("Heading font")}</span>
          <FontSelect
            label={t("Heading font")}
            category="heading"
            value={overrides.headingFont}
            onChange={(headingFont) => setOverride({ headingFont })}
          />
        </div>
        <div className="field">
          <span className="field-label">{t("Writing font")}</span>
          <FontSelect
            label={t("Writing font")}
            category="writing"
            value={editor.writingFont}
            onChange={(writingFont) => void update({ editor: { writingFont } })}
          />
        </div>
        <div className="field">
          <span className="field-label">{t("UI font")}</span>
          <FontSelect
            label={t("UI font")}
            category="ui"
            value={overrides.uiFont}
            onChange={(uiFont) => setOverride({ uiFont })}
          />
        </div>
      </div>
      {hasOverrides && (
        <button
          type="button"
          className="btn btn-sm settings-reset"
          onClick={() =>
            void update({
              appearance: { overrides: { ...DEFAULT_THEME_OVERRIDES } },
              editor: { writingFontInWiki: false },
            })
          }
        >
          {t("Reset theme overrides")}
        </button>
      )}
    </fieldset>
  );
}

export function AppearanceSettings() {
  useLocale();
  const appearance = useSettings((s) => s.settings.appearance);
  const editor = useSettings((s) => s.settings.editor);
  const update = useSettings((s) => s.update);
  const customThemes = useThemes((s) => s.custom);
  const [reloading, setReloading] = useState(false);
  const overrides = appearance.overrides ?? DEFAULT_THEME_OVERRIDES;
  const activeTheme = resolveActiveTheme(appearance.theme, customThemes);
  const surfaceFallback = activeTheme.tokens[appearance.mode]["--surface"];
  const rounding = resolveThemeOverrides(appearance, editor).rounding ?? activeTheme.rounding;
  const modes: { value: ThemeMode; label: string }[] = [
    { value: "dark", label: t("Dark") },
    { value: "light", label: t("Light") },
  ];
  const reloadThemes = async () => {
    setReloading(true);
    try {
      await useThemes.getState().load();
      registerCoreCommands();
      useSettings.getState().reapply();
      const active = findTheme(
        useSettings.getState().settings.appearance.theme,
        useThemes.getState().custom,
      );
      if (!active || !active.valid) {
        toast(t("The selected custom theme is no longer available. Using Encyclopedia."), "error");
      }
    } catch {
      toast(t("Could not read the themes folder."), "error");
    } finally {
      setReloading(false);
    }
  };
  const openThemesFolder = async () => {
    try {
      await api.themes.openFolder();
    } catch {
      toast(t("Could not open the themes folder."), "error");
    }
  };
  return (
    <section data-testid="appearance-settings">
      <fieldset className="settings-group">
        <legend className="settings-legend settings-legend-row">
          <span>{t("Theme")}</span>
          <div className="settings-legend-actions">
            <button
              type="button"
              className="btn btn-sm theme-reload"
              disabled={reloading}
              onClick={() => void reloadThemes()}
            >
              {t("Reload themes")}
            </button>
            <button
              type="button"
              className="btn btn-sm theme-open-folder"
              title={t("Open themes folder")}
              onClick={() => void openThemesFolder()}
            >
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M1.8 4.2A1.2 1.2 0 0 1 3 3h3l1.2 1.5H13a1.2 1.2 0 0 1 1.2 1.2v6.1A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2Z" />
              </svg>
              {t("Open themes folder")}
            </button>
          </div>
        </legend>
        <div className="theme-grid">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={`theme-card${appearance.theme === theme.id ? " is-active" : ""}`}
              aria-pressed={appearance.theme === theme.id}
              onClick={() => void update({ appearance: { theme: theme.id } })}
            >
              <strong>{themeText(theme.id)?.name ?? theme.name}</strong>
              <span className="muted small">
                {themeText(theme.id)?.description ?? theme.description}
              </span>
            </button>
          ))}
        </div>
        {customThemes.length > 0 && (
          <>
            <div className="theme-group-title">{t("Custom")}</div>
            <div className="theme-grid">
              {customThemes.map((theme) =>
                theme.valid ? (
                  <button
                    key={theme.id}
                    type="button"
                    className={`theme-card${appearance.theme === theme.id ? " is-active" : ""}`}
                    aria-pressed={appearance.theme === theme.id}
                    onClick={() => void update({ appearance: { theme: theme.id } })}
                  >
                    <strong>{theme.name}</strong>
                    <span className="muted small">{theme.description}</span>
                  </button>
                ) : (
                  <button
                    key={theme.id}
                    type="button"
                    className="theme-card is-disabled"
                    disabled
                    aria-disabled="true"
                  >
                    <strong>{theme.name}</strong>
                    <span className="muted small">{theme.description}</span>
                    <span className="theme-card-reason">{theme.reason}</span>
                  </button>
                ),
              )}
            </div>
          </>
        )}
        <div className="theme-mode-row">
          <div className="field">
            <span className="field-label">{t("Mode")}</span>
            <ToggleGroup
              label={t("Mode")}
              value={appearance.mode}
              options={modes}
              onChange={(mode) => void update({ appearance: { mode } })}
            />
          </div>
          <div className="field">
            <span className="field-label">{t("Accent color")}</span>
            <ColorPicker
              value={overrides.accentColor}
              choices={[]}
              onChange={(accentColor) =>
                void update({ appearance: { overrides: { accentColor } } })
              }
              label={t("Accent color")}
              testId="theme-accent-color"
            />
            <button
              type="button"
              className="btn btn-sm settings-reset-button"
              disabled={!overrides.accentColor}
              onClick={() => void update({ appearance: { overrides: { accentColor: "" } } })}
            >
              {t("Use theme")}
            </button>
          </div>
          <div className="field">
            <span className="field-label">{t("Surface color")}</span>
            <ColorPicker
              value={overrides.surfaceColor}
              choices={[]}
              onChange={(surfaceColor) =>
                void update({ appearance: { overrides: { surfaceColor } } })
              }
              label={t("Surface color")}
              testId="theme-surface-color"
              fallback={surfaceFallback}
            />
            <button
              type="button"
              className="btn btn-sm settings-reset-button"
              disabled={!overrides.surfaceColor}
              onClick={() => void update({ appearance: { overrides: { surfaceColor: "" } } })}
            >
              {t("Use theme")}
            </button>
          </div>
        </div>
      </fieldset>
      <fieldset className="settings-group">
        <legend className="settings-legend">{t("Layout")}</legend>
        <div className="settings-grid settings-layout-grid">
          <ScaleRow
            label={t("Writing text size")}
            hint={t("Articles and your manuscript. {bigger} and {smaller} also change it.", {
              bigger: "Ctrl+=",
              smaller: "Ctrl+-",
            })}
            value={appearance.contentScale}
            onChange={(contentScale) => void update({ appearance: { contentScale } })}
          />
          <ScaleRow
            label={t("Interface size")}
            hint={t("Menus, panels and buttons. {bigger} and {smaller} also change it.", {
              bigger: "Ctrl+Shift+=",
              smaller: "Ctrl+Shift+-",
            })}
            value={appearance.uiScale}
            onChange={(uiScale) => void update({ appearance: { uiScale } })}
          />
          <RangeRow
            label={t("Writing page width")}
            shown={t("{width} em", { width: editor.pageWidth })}
            hint={t(
              "In ems, a unit that grows with the text, so the page keeps its shape at any text size.",
            )}
            value={editor.pageWidth}
            range={PAGE_WIDTH}
            defaultValue={PAGE_WIDTH.standard}
            onChange={(pageWidth) => void update({ editor: { pageWidth } })}
          />
          <RoundingRow
            label={t("Corner rounding")}
            hint={t("0% gives square corners, and 200% doubles the normal rounding.")}
            value={rounding}
            themeValue={activeTheme.rounding}
            overridden={typeof overrides.rounding === "number"}
            onChange={(rounding) => void update({ appearance: { overrides: { rounding } } })}
            onReset={() => void update({ appearance: { overrides: { rounding: "" } } })}
          />
        </div>
      </fieldset>
      <ThemeOverridesSection />
      <ManuscriptPage />
    </section>
  );
}

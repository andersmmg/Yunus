/** Book settings' point of view and tense. Each saves as soon as it is chosen, like the style. */

import { useEffect, useState } from "react";

import { useAiEnabled } from "../ai/enabled";
import { t } from "../lib/i18n";
import { errorMessage } from "../lib/rpc";
import { toast } from "../shell/toasts";
import { useLocale } from "../state/language";
import { choiceLabel } from "../writingStyles/choices";
import { loadGuideAfterSaves } from "../writingStyles/store";
import type { StyleGuide } from "../writingStyles/types";
import {
  loadBookVoice,
  POV_OPTIONS,
  povLabel,
  saveBookVoice,
  TENSE_OPTIONS,
  tenseLabel,
  type BookPov,
  type BookTense,
  type BookVoice,
} from "./bookVoice";

function projectChoice(value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  const label = choiceLabel(text);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function BookVoiceField({ bookId }: { bookId: string }) {
  useLocale();
  const aiOn = useAiEnabled();
  const [voice, setVoice] = useState<BookVoice>({});
  const [projectGuide, setProjectGuide] = useState<StyleGuide>({});
  useEffect(() => {
    let live = true;
    void loadBookVoice(bookId).then(
      (stored) => {
        if (live) setVoice(stored);
      },
      () => {},
    );
    void loadGuideAfterSaves().then(
      (stored) => {
        if (live) setProjectGuide(stored.project ?? {});
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bookId]);
  const projectPov = projectChoice(projectGuide.pov);
  const projectTense = projectChoice(projectGuide.tense);

  const change = (next: BookVoice) => {
    setVoice(next);
    void saveBookVoice(bookId, next).catch((e) =>
      toast(t("Could not save the book settings: {reason}", { reason: errorMessage(e) }), "error"),
    );
  };

  return (
    <div className="book-voice">
      <label className="field">
        <span className="field-label">{t("Point of view")}</span>
        <select
          className="select"
          value={voice.pov ?? ""}
          onChange={(e) =>
            change({ ...voice, pov: (e.target.value || undefined) as BookPov | undefined })
          }
        >
          <option value="">
            {projectPov ? t("From project ({value})", { value: projectPov }) : t("Not set")}
          </option>
          {POV_OPTIONS.map((pov) => (
            <option key={pov} value={pov}>
              {povLabel(pov)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">{t("Tense")}</span>
        <select
          className="select"
          value={voice.tense ?? ""}
          onChange={(e) =>
            change({ ...voice, tense: (e.target.value || undefined) as BookTense | undefined })
          }
        >
          <option value="">
            {projectTense ? t("From project ({value})", { value: projectTense }) : t("Not set")}
          </option>
          {TENSE_OPTIONS.map((tense) => (
            <option key={tense} value={tense}>
              {tenseLabel(tense)}
            </option>
          ))}
        </select>
      </label>
      {aiOn && (
        <span className="field-hint book-voice-hint">
          {t("The AI writes this book in them. A scene’s point-of-view character still applies.")}
        </span>
      )}
    </div>
  );
}

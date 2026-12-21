import { useEffect, useState } from "react";

import {
  loadBookFormat,
  loadDefaultBookFormat,
  saveBookFormat,
  saveDefaultBookFormat,
  type BookFormat,
} from "./bookFormat";
import { t } from "../lib/i18n";
import { errorMessage } from "../lib/rpc";
import { toast } from "../shell/toasts";
import { useDataVersion } from "../state/events";
import { useLocale } from "../state/language";

export function BookFormatField({
  bookId,
  onFormatChange,
}: {
  bookId: string;
  onFormatChange?: (format: BookFormat) => void;
}) {
  useLocale();
  const [format, setFormat] = useState<BookFormat>("prose");
  useEffect(() => {
    let live = true;
    void loadBookFormat(bookId).then(
      (stored) => {
        if (!live) return;
        setFormat(stored);
        onFormatChange?.(stored);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bookId, onFormatChange]);

  const change = (next: BookFormat) => {
    setFormat(next);
    onFormatChange?.(next);
    void saveBookFormat(bookId, next).catch((e) =>
      toast(t("Could not save the book settings: {reason}", { reason: errorMessage(e) }), "error"),
    );
  };

  return (
    <div className="book-format">
      <label className="field">
        <span className="field-label">{t("Format")}</span>
        <select
          className="select"
          aria-label={t("Format")}
          value={format}
          onChange={(e) => change(e.target.value === "screenplay" ? "screenplay" : "prose")}
        >
          <option value="prose">{t("Prose")}</option>
          <option value="screenplay">{t("Screenplay")}</option>
        </select>
      </label>
    </div>
  );
}

export function ProjectFormatField() {
  useLocale();
  const version = useDataVersion("meta", "all");
  const [format, setFormat] = useState<BookFormat>("prose");
  useEffect(() => {
    let live = true;
    void loadDefaultBookFormat().then(
      (stored) => {
        if (live) setFormat(stored);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [version]);

  const change = (next: BookFormat) => {
    setFormat(next);
    void saveDefaultBookFormat(next).catch((e) => {
      toast(t("Could not save that change: {reason}", { reason: errorMessage(e) }), "error");
      void loadDefaultBookFormat().then(setFormat);
    });
  };

  return (
    <label className="field language-field">
      <span className="field-label">{t("Default format for new books")}</span>
      <select
        className="select"
        value={format}
        onChange={(e) => change(e.target.value === "screenplay" ? "screenplay" : "prose")}
      >
        <option value="prose">{t("Prose")}</option>
        <option value="screenplay">{t("Screenplay")}</option>
      </select>
      <span className="field-hint">
        {t("New books use this format unless you choose another one.")}
      </span>
    </label>
  );
}

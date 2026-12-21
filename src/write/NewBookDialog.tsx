import { useState } from "react";

import { loadDefaultBookFormat, type BookFormat } from "./bookFormat";
import { t } from "../lib/i18n";
import { showDialog } from "../shell/dialogs";
import { useLocale } from "../state/language";

export interface NewBookChoice {
  title: string;
  action: "create" | "plan";
  format: BookFormat;
}

function NewBookForm({
  close,
  initialFormat,
}: {
  close: (choice: NewBookChoice | null) => void;
  initialFormat: BookFormat;
}) {
  useLocale();
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<BookFormat>(initialFormat);
  const clean = title.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (clean) close({ title: clean, action: "create", format });
      }}
    >
      <h2 id="dialog-title" className="dialog-title">
        {t("New book")}
      </h2>
      <label className="field">
        <span className="field-label">{t("Title")}</span>
        <input
          className="input"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="field-label">{t("Format")}</span>
        <select
          className="select"
          value={format}
          onChange={(e) => setFormat(e.target.value === "screenplay" ? "screenplay" : "prose")}
        >
          <option value="prose">{t("Prose")}</option>
          <option value="screenplay">{t("Screenplay")}</option>
        </select>
      </label>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={() => close(null)}>
          {t("Cancel")}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => close({ title: clean, action: "plan", format })}
        >
          {t("Plan a story…")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={!clean}>
          {t("Create")}
        </button>
      </div>
    </form>
  );
}

export async function promptNewBook(
  options: { format?: BookFormat } = {},
): Promise<NewBookChoice | null> {
  const initialFormat = options.format ?? (await loadDefaultBookFormat());
  return showDialog<NewBookChoice | null>(
    (close) => <NewBookForm close={close} initialFormat={initialFormat} />,
    null,
    { wide: false },
  );
}

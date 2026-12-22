import { useState } from "react";

import { t } from "../lib/i18n";
import type { FountainTitlePageField } from "../lib/types";
import { formatFountainMetadata, parseFountainMetadata } from "../screenplay/fountain";
import { showDialog } from "../shell/dialogs";
import { useLocale } from "../state/language";

function FountainMetadataEditor({
  initial,
  close,
}: {
  initial: FountainTitlePageField[];
  close: (value: FountainTitlePageField[] | null) => void;
}) {
  useLocale();
  const [text, setText] = useState(() => formatFountainMetadata(initial));
  return (
    <form
      className="fountain-metadata"
      onSubmit={(e) => {
        e.preventDefault();
        close(parseFountainMetadata(text));
      }}
    >
      <h2 id="dialog-title" className="dialog-title">
        {t("Fountain metadata")}
      </h2>
      <p className="dialog-message">
        {t(
          "These lines go on the title page of Fountain exports. Title, author and copyright come from the fields in Book settings.",
        )}
      </p>
      <label className="field">
        <span className="field-label">{t("Title page lines")}</span>
        <textarea
          className="textarea"
          rows={10}
          value={text}
          spellCheck={false}
          autoFocus
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="field-hint">
        {t("Use one Key: value line for each item. Indent extra lines with four spaces.")}
      </p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={() => close(null)}>
          {t("Cancel")}
        </button>
        <button type="submit" className="btn btn-primary">
          {t("Done")}
        </button>
      </div>
    </form>
  );
}

export function editFountainMetadata(
  initial: FountainTitlePageField[],
): Promise<FountainTitlePageField[] | null> {
  return showDialog<FountainTitlePageField[] | null>(
    (close) => <FountainMetadataEditor initial={initial} close={close} />,
    null,
    { wide: false },
  );
}

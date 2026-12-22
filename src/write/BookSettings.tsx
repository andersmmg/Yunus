/** Title, subtitle, author and word target for a book. */

import { useMemo, useState } from "react";

import * as api from "./api";
import { deleteBook, useWrite } from "./store";
import { coverColorValue, coverPalette } from "../lib/colors";
import { t } from "../lib/i18n";
import { coverCropValue } from "../media/coverCrop";
import { errorMessage } from "../lib/rpc";
import type { Book, FountainTitlePageField } from "../lib/types";
import { ColorPicker } from "../shell/ColorPicker";
import { confirm, showDialog } from "../shell/dialogs";
import { useLocale } from "../state/language";
import { useNav } from "../state/nav";
import { toast } from "../shell/toasts";
import { BookStyleField } from "../writingStyles/BookStyleField";
import type { BookFormat } from "./bookFormat";
import { BookFormatField } from "./BookFormatField";
import { BookVoiceField } from "./BookVoiceField";
import { CoverPreview, editCover } from "./CoverEditor";
import { editFountainMetadata } from "./FountainMetadataDialog";

function BookForm({
  book,
  close,
  stayOnDelete,
}: {
  book: Book;
  close: (changed: boolean) => void;
  stayOnDelete?: boolean;
}) {
  useLocale();
  const [title, setTitle] = useState(book.title);
  const [subtitle, setSubtitle] = useState(book.subtitle);
  const [author, setAuthor] = useState(book.author);
  const [copyright, setCopyright] = useState(book.copyright ?? "");
  const [target, setTarget] = useState(String(book.targetWords || ""));
  const [format, setFormat] = useState<BookFormat | null>(null);
  const palette = useMemo(() => coverPalette(), []);
  const [color, setColor] = useState(() => coverColorValue(book.coverColor) ?? palette[0]!);
  const [coverAssetId, setCoverAssetId] = useState<string | null>(
    book.publishing?.coverAssetId ?? null,
  );
  const [coverCrop, setCoverCrop] = useState(book.publishing?.coverCrop ?? null);
  const [fountainTitlePage, setFountainTitlePage] = useState<FountainTitlePageField[]>(
    book.publishing?.fountainTitlePage ?? [],
  );
  const clean = title.trim();

  const openCover = () => {
    void editCover({ assetId: coverAssetId, crop: coverCrop }).then((choice) => {
      if (!choice) return;
      setCoverAssetId(choice.assetId);
      setCoverCrop(choice.crop);
    });
  };

  const openFountainMetadata = () => {
    void editFountainMetadata(fountainTitlePage).then((fields) => {
      if (fields) setFountainTitlePage(fields);
    });
  };

  return (
    <form
      className="book-settings"
      // The target's step only sets how far its arrows move. Any number is a fine target.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!clean) return;
        const publishing = {
          ...book.publishing,
          coverAssetId,
          coverCrop: coverAssetId ? coverCropValue(coverCrop) : null,
        };
        if (fountainTitlePage.length) publishing.fountainTitlePage = fountainTitlePage;
        else delete publishing.fountainTitlePage;
        void api.books
          .update(book.id, {
            title: clean,
            subtitle: subtitle.trim(),
            author: author.trim(),
            copyright: copyright.trim(),
            targetWords: Math.max(0, Math.round(Number(target) || 0)),
            coverColor: color,
            publishing,
          })
          .then(
            () => close(true),
            (err) =>
              toast(
                t("Could not save the book settings: {reason}", {
                  reason: errorMessage(err),
                }),
                "error",
              ),
          );
      }}
    >
      <h2 id="dialog-title" className="dialog-title">
        {t("Book settings")}
      </h2>
      <div className="book-settings-layout">
        <div className="book-settings-cover">
          <fieldset className="settings-group">
            <legend className="field-label">{t("Cover picture")}</legend>
            <CoverPreview
              assetId={coverAssetId}
              crop={coverCrop}
              testId="book-cover-preview"
              onClick={openCover}
            />
          </fieldset>
          <fieldset className="settings-group">
            <legend className="field-label">{t("Cover color")}</legend>
            <ColorPicker
              value={color}
              choices={palette.map((hex, index) => ({
                value: hex,
                color: hex,
                label: t("Color {number}", { number: index + 1 }),
              }))}
              onChange={setColor}
              label={t("Cover color")}
              testId="book-cover-color"
            />
          </fieldset>
        </div>
        <div className="book-settings-fields">
          <label className="field">
            <span className="field-label">{t("Title")}</span>
            <input
              className="input"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {!clean && <div className="field-error">{t("A book needs a title.")}</div>}
          <label className="field">
            <span className="field-label">{t("Subtitle")}</span>
            <input
              className="input"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">{t("Author")}</span>
            <input className="input" value={author} onChange={(e) => setAuthor(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t("Copyright")}</span>
            <input
              className="input"
              value={copyright}
              onChange={(e) => setCopyright(e.target.value)}
            />
          </label>
          <div className="book-format-row">
            <label className="field">
              <span className="field-label">{t("Target words")}</span>
              <input
                className="input"
                type="number"
                min={0}
                step={1000}
                value={target}
                placeholder={t("None")}
                onChange={(e) => setTarget(e.target.value)}
              />
            </label>
            <BookFormatField bookId={book.id} onFormatChange={setFormat} />
          </div>
          {format === "screenplay" && (
            <div className="book-format-meta-row">
              <button
                type="button"
                className="btn book-format-metadata"
                onClick={openFountainMetadata}
              >
                {t("Fountain metadata…")}
              </button>
            </div>
          )}
          <BookStyleField bookId={book.id} />
          {format === "prose" && <BookVoiceField bookId={book.id} />}
        </div>
      </div>
      <div className="dialog-actions book-settings-actions">
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            void confirm({
              title: t("Delete “{title}”?", { title: book.title }),
              message: t("You can bring it back from the Trash."),
              confirmLabel: t("Delete book"),
              danger: true,
            }).then(async (yes) => {
              if (!yes) return;
              await deleteBook(book, { stay: stayOnDelete });
              close(true);
            });
          }}
        >
          {t("Delete book")}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            close(false);
            useNav.getState().go({ view: "publishing", bookId: book.id });
          }}
        >
          {t("Publishing details…")}
        </button>
        <span className="binder-spacer" />
        <button type="button" className="btn" onClick={() => close(false)}>
          {t("Cancel")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={!clean}>
          {t("Save")}
        </button>
      </div>
    </form>
  );
}

export async function openBookSettings(
  book?: Book,
  options: { onChanged?: () => void; stayOnDelete?: boolean } = {},
): Promise<void> {
  const { books, bookId } = useWrite.getState();
  const target = book ?? books.find((b) => b.id === bookId);
  if (!target) return;
  const changed = await showDialog<boolean>(
    (close) => <BookForm book={target} close={close} stayOnDelete={options.stayOnDelete} />,
    false,
  );
  if (changed) options.onChanged?.();
}

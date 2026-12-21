import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { ICONS } from "../editor/figure/icons";
import * as api from "../lib/api";
import { assetUrlNow } from "../lib/assets";
import { coverColorValue } from "../lib/colors";
import { errorMessage } from "../lib/rpc";
import { t } from "../lib/i18n";
import { formatNumber } from "../lib/text";
import type { Book } from "../lib/types";
import { startOver } from "../plan/store";
import { openBackups } from "../shell/BackupsDialog";
import { saveProject, saveProjectAs } from "../shell/fileActions";
import { toast } from "../shell/toasts";
import { coverCropStyle } from "../media/coverCrop";
import { openBookSettings } from "../write/BookSettings";
import { ProjectFormatField } from "../write/BookFormatField";
import { createBook } from "../write/bookFormat";
import { promptNewBook } from "../write/NewBookDialog";
import { useLocale } from "../state/language";
import { useNav } from "../state/nav";
import { useProject } from "../state/project";
import { ProjectLanguageField } from "./LanguageSettings";

interface ShelfBook {
  book: Book;
  words: number;
}

function useShelf(open: boolean) {
  const [shelf, setShelf] = useState<ShelfBook[] | null>(null);
  const refresh = useCallback(async () => {
    if (!open) return;
    try {
      const books = await api.books.list();
      const words = await Promise.all(
        books.map((book) =>
          api.nodes.stats(book.id).then(
            (stats) => stats.words,
            () => 0,
          ),
        ),
      );
      setShelf(books.map((book, index) => ({ book, words: words[index] ?? 0 })));
    } catch (error) {
      setShelf([]);
      toast(t("Could not read the books: {reason}", { reason: errorMessage(error) }), "error");
    }
  }, [open]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const move = useCallback((from: number, to: number) => {
    setShelf((current) => (current ? arrayMove(current, from, to) : current));
  }, []);
  return { shelf, refresh, move };
}

async function addBook(refresh: () => Promise<void>) {
  const choice = await promptNewBook();
  if (!choice) return;
  if (choice.action === "plan") {
    await startOver(choice.title, choice.format);
    useNav.getState().go({ view: "plan" });
    return;
  }
  try {
    await createBook(choice.title, choice.format);
    await startOver();
    await refresh();
    toast(t("Added “{title}”.", { title: choice.title }));
  } catch (error) {
    toast(t("Could not add the book: {reason}", { reason: errorMessage(error) }), "error");
  }
}

function Shelf({
  shelf,
  refresh,
  onReorder,
  children,
}: {
  shelf: ShelfBook[];
  refresh: () => Promise<void>;
  onReorder: (from: number, to: number) => void;
  children?: ReactNode;
}) {
  useLocale();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const ids = shelf.map((entry) => entry.book.id);
  const dragged = useRef(false);
  const settle = () => window.requestAnimationFrame(() => (dragged.current = false));
  const onDragEnd = (event: DragEndEvent) => {
    settle();
    if (!event.over || event.active.id === event.over.id) return;
    const from = ids.indexOf(String(event.active.id));
    const to = ids.indexOf(String(event.over.id));
    if (from >= 0 && to >= 0) onReorder(from, to);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={() => {
        dragged.current = true;
      }}
      onDragCancel={settle}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="book-shelf" data-testid="book-shelf">
          {shelf.map((entry) => (
            <BookCard key={entry.book.id} entry={entry} refresh={refresh} dragged={dragged} />
          ))}
          {children}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function BookCard({
  entry,
  refresh,
  dragged,
}: {
  entry: ShelfBook;
  refresh: () => Promise<void>;
  dragged: { current: boolean };
}) {
  useLocale();
  const { book, words } = entry;
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: book.id });
  const spine = coverColorValue(book.coverColor);
  const cover = book.publishing?.coverAssetId;
  const [coverBroken, setCoverBroken] = useState(false);
  useEffect(() => setCoverBroken(false), [cover]);
  const picture = cover && !coverBroken ? cover : null;
  return (
    <article
      ref={setNodeRef}
      className={`book-card${isDragging ? " dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid="shelf-book"
      data-book={book.title}
    >
      <button
        type="button"
        className={`book-cover${picture ? " has-image" : ""}`}
        style={spine ? ({ "--cover-spine": spine } as CSSProperties) : undefined}
        title={t("Write in “{title}”", { title: book.title })}
        aria-label={picture ? t("Write in “{title}”", { title: book.title }) : undefined}
        onPointerDown={(event) => listeners?.onPointerDown?.(event)}
        onClick={() => {
          if (dragged.current) return;
          useNav.getState().go({ view: "write", bookId: book.id });
        }}
      >
        {picture ? (
          <img
            className="book-cover-image"
            src={assetUrlNow(picture)}
            alt=""
            draggable={false}
            style={coverCropStyle(book.publishing?.coverCrop)}
            onError={() => setCoverBroken(true)}
          />
        ) : (
          <>
            <span className="book-cover-band" aria-hidden="true" />
            <span className="book-cover-title">{book.title}</span>
            {book.subtitle && <span className="book-cover-subtitle">{book.subtitle}</span>}
            <span className="book-cover-rule" aria-hidden="true" />
            {book.author && <span className="book-cover-author">{book.author}</span>}
          </>
        )}
      </button>
      <span className="book-ledge" aria-hidden="true" />
      <div className="book-facts">
        <span className="book-name">{book.title}</span>
        <span className="book-words">
          {book.targetWords > 0
            ? t("{words} of {target} words", {
                words: formatNumber(words),
                target: formatNumber(book.targetWords),
              })
            : words === 0
              ? t("No words yet")
              : t("{count} words", { count: formatNumber(words) })}
        </span>
      </div>
      <div className="book-actions">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void openBookSettings(book, { onChanged: refresh, stayOnDelete: true })}
        >
          {t("Book settings…")}
        </button>
      </div>
    </article>
  );
}

export function ManageProjectView() {
  useLocale();
  const status = useProject((s) => s.status);
  const [name, setName] = useState(status.name);
  const [renaming, setRenaming] = useState(false);
  const { shelf, refresh, move } = useShelf(status.open);
  const clean = name.trim();
  const changed = clean.length > 0 && clean !== status.name;

  useEffect(() => setName(status.name), [status.name]);

  const renameProject = async () => {
    if (!changed) return;
    setRenaming(true);
    try {
      await api.project.rename(clean);
      toast(t("Renamed the project to “{name}”.", { name: clean }));
    } catch (error) {
      toast(t("Could not rename the project: {reason}", { reason: errorMessage(error) }), "error");
    } finally {
      setRenaming(false);
    }
  };

  const reorderShelf = async (from: number, to: number) => {
    if (!shelf) return;
    const ids = arrayMove(
      shelf.map((entry) => entry.book.id),
      from,
      to,
    );
    move(from, to);
    try {
      await api.books.reorder(ids);
    } catch (error) {
      toast(t("Could not reorder the books: {reason}", { reason: errorMessage(error) }), "error");
      await refresh();
    }
  };

  if (!status.open) {
    return (
      <div className="view-pad manage-project">
        <h1 className="view-title">{t("Manage project")}</h1>
        <p className="empty-state">{t("No project is open.")}</p>
      </div>
    );
  }

  return (
    <div className="view-pad manage-project">
      <h1 className="view-title">{t("Manage project")}</h1>

      <div className="project-panels">
        <section className="project-panel">
          <h2 className="project-panel-title">{t("Project")}</h2>
          <form
            className="field"
            onSubmit={(event) => {
              event.preventDefault();
              void renameProject();
            }}
          >
            <label className="field-label" htmlFor="project-name-input">
              {t("Name")}
            </label>
            <div className="project-name-row">
              <input
                id="project-name-input"
                className="input"
                value={name}
                maxLength={120}
                data-testid="project-settings-name"
                onChange={(event) => setName(event.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={!changed || renaming}>
                {t("Rename")}
              </button>
            </div>
            <span className="field-hint">
              {t("Saved with the project. The file keeps its own name.")}
            </span>
          </form>
          <div className="field">
            <span className="field-label">{t("File")}</span>
            <div className="project-file" data-testid="project-settings-path">
              {status.path ?? t("Not saved to a file yet")}
            </div>
            <div className="project-settings-actions">
              <button type="button" className="btn btn-primary" onClick={() => void saveProject()}>
                {t("Save")}
              </button>
              <button type="button" className="btn" onClick={() => void saveProjectAs()}>
                {t("Save as…")}
              </button>
              <button type="button" className="btn" onClick={() => void openBackups()}>
                {t("Backups…")}
              </button>
            </div>
          </div>
        </section>

        <section className="project-panel">
          <h2 className="project-panel-title">{t("Writing")}</h2>
          <ProjectLanguageField />
          <ProjectFormatField />
        </section>
      </div>

      <section className="project-shelf">
        <div className="shelf-head">
          <h2 className="shelf-title">{t("Books")}</h2>
          {shelf && shelf.length > 0 && (
            <span className="muted small">
              {shelf.length === 1
                ? t("1 book")
                : t("{count} books", { count: formatNumber(shelf.length) })}
            </span>
          )}
        </div>
        {shelf === null ? (
          <div className="shelf-loading" />
        ) : (
          <Shelf shelf={shelf} refresh={refresh} onReorder={reorderShelf}>
            <button type="button" className="shelf-add" onClick={() => void addBook(refresh)}>
              <span
                className="shelf-add-plus"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: ICONS.plus }}
              />
              {t("Add book")}
            </button>
          </Shelf>
        )}
        {shelf && shelf.length > 1 && (
          <p className="shelf-hint">{t("Drag a book by its cover to change the order.")}</p>
        )}
      </section>
    </div>
  );
}

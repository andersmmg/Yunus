/**
 * Character questionnaire: one short question at a time about a character, then an editable
 * Review that makes a Character page. Progress is saved in the project.
 */

import { useEffect, useRef, useState } from "react";

import { AiError } from "../ai/client";
import { useAiEnabled } from "../ai/enabled";
import { PageAutocomplete } from "../extras/common/PageAutocomplete";
import { t } from "../lib/i18n";
import { errorMessage } from "../lib/rpc";
import { openNameGenerator } from "../names";
import { confirm } from "../shell/dialogs";
import { toast } from "../shell/toasts";
import { useLocale } from "../state/language";
import { useNav } from "../state/nav";
import { useTitles } from "../state/project";
import { askExpansion } from "./ai";
import { createCharacterPage } from "./create";
import { applyReviewEdits, buildCharacterPage, findTitleConflict, type ReviewEdits } from "./page";
import {
  QUESTIONS,
  REVIEW_STEP,
  SECTION_IDS,
  STEP_IDS,
  answerValues,
  questionForStep,
  questionOptions,
  questionText,
  type Answers,
  type Question,
  type QuestionTarget,
  type SectionId,
  type StepId,
} from "./questions";
import {
  loadQuestionnaire,
  saveQuestionnaireNow,
  startOverQuestionnaire,
  updateQuestionnaire,
  useQuestionnaire,
} from "./store";

// ---------------------------------------------------------------------------
// Answer fields
// ---------------------------------------------------------------------------

function TextQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const current = answers[question.id]?.[0] ?? "";
  const input = (
    <input
      className="input"
      aria-label={questionText(question.prompt)}
      placeholder={question.placeholder ? questionText(question.placeholder) : undefined}
      value={current}
      onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
    />
  );
  if (question.id !== "name") return input;
  return (
    <div className="questionnaire-name-row">
      {input}
      <button
        type="button"
        className="btn"
        onClick={() => {
          void openNameGenerator().then((pick) => {
            if (pick) onChange([pick.full]);
          });
        }}
      >
        {t("Suggest a name")}
      </button>
    </div>
  );
}

function TextareaQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const current = answers[question.id]?.[0] ?? "";
  return (
    <textarea
      className="textarea questionnaire-textarea"
      rows={6}
      aria-label={questionText(question.prompt)}
      placeholder={question.placeholder ? questionText(question.placeholder) : undefined}
      value={current}
      onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
    />
  );
}

function ChoiceQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const entries = useTitles((s) => s.entries);
  const current = answerValues(answers, question.id)[0] ?? "";
  const options = questionOptions(question, entries);
  const selected = options.find((option) => option.value === current || option.label === current);
  return (
    <>
      <div
        className="questionnaire-options"
        role="radiogroup"
        aria-label={questionText(question.prompt)}
      >
        {options.map((option) => (
          <label key={option.value} className="questionnaire-option">
            <input
              type="radio"
              name={`question-${question.id}`}
              checked={selected?.value === option.value}
              onChange={() => onChange([option.label])}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {question.allowOther && (
        <label className="field questionnaire-own">
          <span className="field-label">{t("Your own answer")}</span>
          <input
            className="input"
            aria-label={t("Your own answer")}
            placeholder={t("Type your own answer")}
            value={selected ? "" : current}
            onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
          />
        </label>
      )}
    </>
  );
}

function MultiQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const current = answerValues(answers, question.id);
  const options = question.options ?? [];
  const isOn = (option: string) =>
    current.some((value) => value === option || value === questionText(option));
  const toggle = (option: string, on: boolean) => {
    const label = questionText(option);
    const rest = current.filter((value) => value !== option && value !== label);
    onChange(on ? [...rest, label] : rest);
  };
  const custom = current.filter(
    (value) => !options.some((option) => value === option || value === questionText(option)),
  );
  const add = () => {
    const value = draft.trim().replace(/\s+/g, " ");
    setDraft("");
    if (!value) return;
    if (current.some((item) => item.toLowerCase() === value.toLowerCase())) return;
    onChange([...current, value]);
  };
  return (
    <>
      <div
        className="questionnaire-options"
        role="group"
        aria-label={questionText(question.prompt)}
      >
        {options.map((option) => {
          const label = questionText(option);
          return (
            <label key={option} className="questionnaire-option">
              <input
                type="checkbox"
                checked={isOn(option)}
                onChange={(e) => toggle(option, e.target.checked)}
              />
              <span>{label}</span>
            </label>
          );
        })}
        {custom.map((value) => (
          <label key={value} className="questionnaire-option">
            <input
              type="checkbox"
              checked
              onChange={() => onChange(current.filter((item) => item !== value))}
            />
            <span>{value}</span>
          </label>
        ))}
      </div>
      {question.allowOther && (
        <div className="questionnaire-own questionnaire-own-add">
          <span className="field-label">{t("Add your own answer")}</span>
          <div className="questionnaire-own-row">
            <input
              className="input"
              aria-label={t("Add your own answer")}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <button type="button" className="btn" onClick={add}>
              {t("Add")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function PageQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const current = answers[question.id]?.[0] ?? "";
  const set = (value: string) => onChange(value ? [value] : []);
  return (
    <PageAutocomplete
      value={current}
      onChange={set}
      onPick={(entry) => set(entry.title)}
      label={questionText(question.prompt)}
      placeholder={question.placeholder ? questionText(question.placeholder) : t("Page name")}
      types={question.pageTypes}
    />
  );
}

function PairQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const values = answers[question.id] ?? [];
  const first = values[0] ?? "";
  const second = values[1] ?? "";
  const update = (nextFirst: string, nextSecond: string) => {
    onChange(nextFirst.trim() || nextSecond.trim() ? [nextFirst, nextSecond] : []);
  };
  return (
    <div className="questionnaire-pair">
      <div className="field">
        <span className="field-label">{t("First parent")}</span>
        <PageAutocomplete
          value={first}
          onChange={(text) => update(text, second)}
          onPick={(entry) => update(entry.title, second)}
          label={t("First parent")}
          placeholder={t("Page name")}
          types={question.pageTypes}
        />
      </div>
      <div className="field">
        <span className="field-label">{t("Second parent")}</span>
        <PageAutocomplete
          value={second}
          onChange={(text) => update(first, text)}
          onPick={(entry) => update(first, entry.title)}
          label={t("Second parent")}
          placeholder={t("Page name")}
          types={question.pageTypes}
        />
      </div>
    </div>
  );
}

function ListQuestion({
  question,
  answers,
  onChange,
}: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const current = answerValues(answers, question.id);
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const value = raw.trim().replace(/\s+/g, " ");
    setDraft("");
    if (!value) return;
    if (current.some((item) => item.toLowerCase() === value.toLowerCase())) return;
    onChange([...current, value]);
  };
  return (
    <div className="questionnaire-list">
      <div className="questionnaire-list-add">
        <PageAutocomplete
          value={draft}
          onChange={setDraft}
          onPick={(entry) => add(entry.title)}
          onEnter={(text) => add(text)}
          label={questionText(question.prompt)}
          placeholder={t("Page name")}
          types={question.pageTypes}
        />
        <button type="button" className="btn" onClick={() => add(draft)}>
          {t("Add")}
        </button>
      </div>
      {current.length > 0 && (
        <ul className="questionnaire-list-items">
          {current.map((value) => (
            <li key={value}>
              <span className="truncate">{value}</span>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={t("Remove {name}", { name: value })}
                onClick={() => onChange(current.filter((item) => item !== value))}
              >
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function QuestionInput(props: {
  question: Question;
  answers: Answers;
  onChange: (values: string[]) => void;
}) {
  const { question } = props;
  if (question.type === "textarea") return <TextareaQuestion {...props} />;
  if (question.type === "choice") return <ChoiceQuestion {...props} />;
  if (question.type === "multi") return <MultiQuestion {...props} />;
  if (question.type === "page") return <PageQuestion {...props} />;
  if (question.type === "pair") return <PairQuestion {...props} />;
  if (question.type === "list") return <ListQuestion {...props} />;
  return <TextQuestion {...props} />;
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

function sectionLabel(id: SectionId): string {
  switch (id) {
    case "appearance":
      return t("Appearance");
    case "personality":
      return t("Personality");
    case "biography":
      return t("Biography");
    case "relationships":
      return t("Relationships");
  }
}

function clearEditForTarget(edits: ReviewEdits, target: QuestionTarget): ReviewEdits {
  if (target.kind === "title") {
    if (edits.title === undefined) return edits;
    const next = { ...edits };
    delete next.title;
    return next;
  }
  if (target.kind === "summary") {
    if (edits.summary === undefined) return edits;
    const next = { ...edits };
    delete next.summary;
    return next;
  }
  if (target.kind === "infobox") {
    if (!edits.infobox || !(target.key in edits.infobox)) return edits;
    const infobox = { ...edits.infobox };
    delete infobox[target.key];
    return { ...edits, infobox };
  }
  if (!edits.sections || edits.sections[target.section] === undefined) return edits;
  const sections = { ...edits.sections };
  delete sections[target.section];
  return { ...edits, sections };
}

function ReviewStep() {
  const state = useQuestionnaire((s) => s.state);
  const entries = useTitles((s) => s.entries);
  const aiOn = useAiEnabled();
  const [aiBusy, setAiBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState("");
  const stopper = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      stopper.current?.abort();
    },
    [],
  );

  const base = buildCharacterPage(state.answers);
  const draft = applyReviewEdits(base, state.edits);
  const conflict = findTitleConflict(draft.title, entries);
  const canExpand = SECTION_IDS.some((id) => draft.sections[id].trim() !== "");

  const editTitle = (value: string) =>
    updateQuestionnaire((s) => ({ edits: { ...s.edits, title: value } }));
  const editSummary = (value: string) =>
    updateQuestionnaire((s) => ({ edits: { ...s.edits, summary: value } }));
  const editField = (key: string, value: string) =>
    updateQuestionnaire((s) => ({
      edits: { ...s.edits, infobox: { ...s.edits.infobox, [key]: value } },
    }));
  const editSection = (id: SectionId, value: string) =>
    updateQuestionnaire((s) => ({
      edits: { ...s.edits, sections: { ...s.edits.sections, [id]: value } },
    }));

  const askAi = async () => {
    if (!aiOn) return;
    stopper.current?.abort();
    const controller = new AbortController();
    stopper.current = controller;
    setAiBusy(true);
    setProblem("");
    try {
      const expanded = await askExpansion(draft, controller.signal);
      if (!controller.signal.aborted) {
        updateQuestionnaire((s) => ({
          edits: {
            ...s.edits,
            sections: { ...s.edits.sections, ...expanded },
          },
        }));
      }
    } catch (e) {
      if (controller.signal.aborted || (e instanceof AiError && e.code === "CANCELLED")) return;
      setProblem(
        t("The AI could not expand this: {reason} You can write it yourself.", {
          reason: errorMessage(e),
        }),
      );
    } finally {
      if (stopper.current === controller) {
        stopper.current = null;
        setAiBusy(false);
      }
    }
  };

  const runCreate = async () => {
    if (creating || aiBusy || conflict || !draft.title.trim()) return;
    setCreating(true);
    setProblem("");
    try {
      const outcome = await createCharacterPage(draft, entries);
      if (outcome.kind === "created") {
        await useTitles.getState().refresh();
        await startOverQuestionnaire();
        toast(t("Created “{title}”.", { title: outcome.page.title }), "success");
        useNav.getState().go({ view: "page", id: outcome.page.id });
      } else if (outcome.kind === "exists") {
        await useTitles.getState().refresh();
        setProblem(
          outcome.viaAlias
            ? t("“{name}” is another name for {title}.", {
                name: draft.title.trim(),
                title: outcome.title,
              })
            : t("A page called “{title}” already exists.", { title: outcome.title }),
        );
      }
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="questionnaire-review">
      <div className="questionnaire-review-head">
        <label className="field">
          <span className="field-label">{t("Title")}</span>
          <input
            className="input"
            aria-label={t("Title")}
            value={draft.title}
            onChange={(e) => editTitle(e.target.value)}
          />
        </label>
        <dl className="questionnaire-meta">
          <dt>{t("Type")}</dt>
          <dd>{t("Character")}</dd>
        </dl>
        <label className="field">
          <span className="field-label">{t("Summary")}</span>
          <input
            className="input"
            aria-label={t("Summary")}
            value={draft.summary}
            onChange={(e) => editSummary(e.target.value)}
          />
        </label>
      </div>
      {conflict && (
        <div className="questionnaire-conflict" role="status">
          <p>
            {conflict.viaAlias
              ? t("“{name}” is another name for {title}.", {
                  name: draft.title.trim(),
                  title: conflict.title,
                })
              : t("A page called “{title}” already exists.", { title: conflict.title })}
          </p>
          <p className="muted small">
            {t("Change the title to make a new page, or open the page that is already there.")}
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => useNav.getState().go({ view: "page", id: conflict.id })}
          >
            {t("Open page")}
          </button>
        </div>
      )}
      <section aria-label={t("Infobox")}>
        <h3>{t("Infobox")}</h3>
        <div className="questionnaire-grid">
          {draft.infobox.fields.map((field) => (
            <label key={field.key} className="field">
              <span className="field-label">{field.label}</span>
              <input
                className="input"
                aria-label={field.label}
                value={field.value}
                onChange={(e) => editField(field.key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>
      <section aria-label={t("Page body")}>
        <h3>{t("Page body")}</h3>
        <div className="questionnaire-sections">
          {SECTION_IDS.map((id) => (
            <label key={id} className="field">
              <span className="field-label">{sectionLabel(id)}</span>
              <textarea
                className="textarea questionnaire-section"
                rows={4}
                aria-label={sectionLabel(id)}
                value={draft.sections[id]}
                onChange={(e) => editSection(id, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>
      {aiOn && (
        <div className="questionnaire-ai">
          <button
            type="button"
            className="btn btn-ai"
            disabled={aiBusy || creating || !canExpand}
            onClick={() => void askAi()}
          >
            {t("Expand with AI")}
          </button>
          <p className="muted small">
            {t("Turn your answers into fuller prose. It adds no facts you did not give.")}
          </p>
        </div>
      )}
      {aiBusy && (
        <p className="questionnaire-busy" role="status">
          {t("Asking the AI…")}{" "}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              stopper.current?.abort();
              setAiBusy(false);
            }}
          >
            {t("Stop")}
          </button>
        </p>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <p className="muted small">
        {t("Nothing is made until you press Create. The page is made as a draft.")}
      </p>
      <div className="questionnaire-create">
        {!draft.title.trim() && (
          <p className="questionnaire-warning" role="status">
            {t("Add a name to create the page.")}
          </p>
        )}
        <div className="questionnaire-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={creating || aiBusy || !draft.title.trim() || !!conflict}
            onClick={() => void runCreate()}
          >
            {creating ? t("Creating…") : t("Create page")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The wizard
// ---------------------------------------------------------------------------

export function QuestionnaireView() {
  useLocale();
  const loaded = useQuestionnaire((s) => s.loaded);
  const state = useQuestionnaire((s) => s.state);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    void loadQuestionnaire();
    void useTitles
      .getState()
      .refresh()
      .catch(() => {});
    return () => {
      void saveQuestionnaireNow();
    };
  }, []);

  if (!loaded) return <div className="view-pad" />;

  const index = STEP_IDS.indexOf(state.step);
  const current = questionForStep(state.step);
  const name = current ? questionText(current.title) : t("Review");

  const goTo = (next: StepId) => {
    updateQuestionnaire({ step: next });
    headingRef.current?.focus();
  };

  const setAnswer = (id: string, values: string[]) => {
    const question = QUESTIONS.find((item) => item.id === id);
    updateQuestionnaire((s) => ({
      answers: { ...s.answers, [id]: values },
      edits: question ? clearEditForTarget(s.edits, question.target) : s.edits,
    }));
  };

  const restart = async () => {
    const yes = await confirm({
      title: t("Start over?"),
      message: t("This clears the questionnaire. Nothing already made in the project is touched."),
      confirmLabel: t("Start over"),
      danger: true,
    });
    if (!yes) return;
    await startOverQuestionnaire();
    headingRef.current?.focus();
  };

  return (
    <div className="view-pad questionnaire-view" data-testid="questionnaire-view">
      <header className="questionnaire-head">
        <h1 className="view-title">{t("Character questionnaire")}</h1>
        <div className="questionnaire-head-actions">
          <button type="button" className="btn btn-sm" onClick={() => void restart()}>
            {t("Start over")}
          </button>
        </div>
      </header>

      <nav aria-label={t("Steps")}>
        <ol className="questionnaire-steps">
          {STEP_IDS.map((id, i) => {
            const stepName =
              id === REVIEW_STEP ? t("Review") : questionText(questionForStep(id)!.title);
            return (
              <li key={id}>
                <button
                  type="button"
                  className={`questionnaire-step${id === state.step ? " is-current" : ""}${i < index ? " is-done" : ""}`}
                  aria-current={id === state.step ? "step" : undefined}
                  onClick={() => goTo(id)}
                >
                  {i + 1}. {stepName}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section className="questionnaire-body" aria-labelledby="questionnaire-step-title">
        <h2
          id="questionnaire-step-title"
          className="questionnaire-step-title"
          tabIndex={-1}
          ref={headingRef}
        >
          {t("Step {number} of {count}: {name}", {
            number: index + 1,
            count: STEP_IDS.length,
            name,
          })}
        </h2>

        {current ? (
          <>
            <p className="questionnaire-prompt">{questionText(current.prompt)}</p>
            {current.hint && <p className="muted small">{questionText(current.hint)}</p>}
            <QuestionInput
              key={current.id}
              question={current}
              answers={state.answers}
              onChange={(values) => setAnswer(current.id, values)}
            />
          </>
        ) : (
          <ReviewStep />
        )}
      </section>

      <footer className="questionnaire-actions">
        <span className="questionnaire-spacer" />
        <span className="questionnaire-hint">
          {t("Any field can be left blank if it is not needed or unknown.")}
        </span>
        <button
          type="button"
          className="btn"
          disabled={index === 0}
          onClick={() => goTo(STEP_IDS[index - 1]!)}
        >
          {t("Back")}
        </button>
        {current && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => goTo(STEP_IDS[index + 1]!)}
          >
            {t("Next")}
          </button>
        )}
      </footer>
    </div>
  );
}

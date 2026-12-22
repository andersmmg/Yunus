import { listen } from "@tauri-apps/api/event";

import { rpc } from "../../lib/rpc";
import { grammarRuleChoices } from "../../lib/settings";
import { useProjectLanguage, writingLanguage } from "../../state/language";
import { useProject } from "../../state/project";
import { useSettings } from "../../state/settings";
import { IGNORED_PHRASES_META_KEY, parseIgnoredPhrases, serializeIgnoredPhrases } from "./ignored";

export interface GrammarLint {
  from: number;
  to: number;
  rule: string;
  message: string;
  kind: string;
  replacements: string[];
  insertions: string[];
  remove: boolean;
}

export interface GrammarRule {
  name: string;
  description: string;
  default: boolean;
}

const ENGLISH = new Set(["en-US", "en-GB"]);
const MAX_CACHED_BLOCKS = 20_000;

export class GrammarClient {
  private cache = new Map<string, GrammarLint[]>();
  private queued = new Set<string>();
  private ignored = new Set<string>();
  private ignoredPhrases = new Set<string>();
  private phrasesLoad = 0;
  private phrasesWrite = 0;
  private listeners = new Set<() => void>();
  private rulesList: GrammarRule[] | null = null;
  private rulesLoad: Promise<GrammarRule[]> | null = null;
  private failed = false;
  private revision = 0;

  constructor() {
    let language = writingLanguage();
    let rules = grammarRuleChoices(useSettings.getState().settings.editor.grammarRules);
    const check = () => {
      const next = writingLanguage();
      const nextRules = grammarRuleChoices(useSettings.getState().settings.editor.grammarRules);
      if (next === language && nextRules === rules) return;
      language = next;
      rules = nextRules;
      this.invalidate();
    };
    useProjectLanguage.subscribe(check);
    useSettings.subscribe(check);
    this.watchProject();
  }

  private watchProject() {
    let open = useProject.getState().status.open;
    if (open) void this.loadIgnoredPhrases();
    useProject.subscribe((state) => {
      if (state.status.open === open) return;
      open = state.status.open;
      if (open) void this.loadIgnoredPhrases();
      else this.resetIgnoredPhrases();
    });
    try {
      void listen<{ entity: string }>("data://changed", (event) => {
        const { entity } = event.payload;
        if (entity === "all") {
          this.resetIgnoredPhrases();
          if (useProject.getState().status.open) void this.loadIgnoredPhrases();
        } else if (entity === "meta" && useProject.getState().status.open) {
          void this.loadIgnoredPhrases();
        }
      }).catch(() => {});
    } catch {
      // Not available outside the app
    }
  }

  private resetIgnoredPhrases() {
    this.phrasesLoad += 1;
    if (this.ignoredPhrases.size === 0) return;
    this.ignoredPhrases = new Set();
    this.revision += 1;
    this.notify();
  }

  async loadIgnoredPhrases(): Promise<void> {
    this.phrasesLoad += 1;
    const request = this.phrasesLoad;
    const writes = this.phrasesWrite;
    let list: string[] = [];
    if (useProject.getState().status.open) {
      try {
        list = parseIgnoredPhrases(
          await rpc<string | null>("project.getMeta", { key: IGNORED_PHRASES_META_KEY }),
        );
      } catch {
        list = [];
      }
    }
    if (request !== this.phrasesLoad || writes !== this.phrasesWrite) return;
    const next = new Set(list);
    if (
      next.size === this.ignoredPhrases.size &&
      [...next].every((p) => this.ignoredPhrases.has(p))
    )
      return;
    this.ignoredPhrases = next;
    this.revision += 1;
    this.notify();
  }

  isPhraseIgnored(phrase: string): boolean {
    return phrase.length > 0 && this.ignoredPhrases.has(phrase);
  }

  hasIgnoredPhrases(): boolean {
    return this.ignoredPhrases.size > 0;
  }

  private async changeIgnoredPhrases(next: Set<string>): Promise<void> {
    const previous = this.ignoredPhrases;
    this.phrasesWrite += 1;
    this.ignoredPhrases = next;
    this.revision += 1;
    this.notify();
    try {
      await rpc<boolean>("project.setMeta", {
        key: IGNORED_PHRASES_META_KEY,
        value: serializeIgnoredPhrases(next),
      });
    } catch (e) {
      if (this.ignoredPhrases === next) {
        this.ignoredPhrases = previous;
        this.revision += 1;
        this.notify();
      }
      throw e;
    }
  }

  async ignorePhraseForProject(phrase: string): Promise<void> {
    if (phrase.length === 0 || this.ignoredPhrases.has(phrase)) return;
    const next = new Set(this.ignoredPhrases);
    next.add(phrase);
    await this.changeIgnoredPhrases(next);
  }

  async stopIgnoringPhraseForProject(phrase: string): Promise<void> {
    if (!this.ignoredPhrases.has(phrase)) return;
    const next = new Set(this.ignoredPhrases);
    next.delete(phrase);
    await this.changeIgnoredPhrases(next);
  }

  async clearIgnoredPhrasesForProject(): Promise<void> {
    if (this.ignoredPhrases.size === 0) return;
    await this.changeIgnoredPhrases(new Set());
  }

  isActive(): boolean {
    return (
      !this.failed &&
      useSettings.getState().settings.editor.grammarCheck &&
      ENGLISH.has(writingLanguage())
    );
  }

  version(): number {
    return this.revision;
  }

  lookup(text: string): GrammarLint[] | undefined {
    return this.cache.get(text);
  }

  isIgnored(message: string): boolean {
    return this.ignored.has(message);
  }

  ignore(message: string) {
    if (!this.ignored.add(message)) return;
    this.revision += 1;
    this.notify();
  }

  async rules(): Promise<GrammarRule[]> {
    if (this.rulesList) return this.rulesList;
    if (!this.rulesLoad) {
      this.rulesLoad = rpc<GrammarRule[]>("grammar.rules").then(
        (list) => {
          this.rulesList = list;
          return list;
        },
        (e) => {
          this.rulesLoad = null;
          throw e;
        },
      );
    }
    return this.rulesLoad;
  }

  async setRuleEnabled(name: string, enabled: boolean): Promise<void> {
    // The dialog has the list already, so the change lands in the store before the click ends
    const known = this.rulesList?.find((rule) => rule.name === name)?.default;
    const usual =
      known ?? (await this.rules()).find((rule) => rule.name === name)?.default ?? false;
    const others = grammarRuleChoices(useSettings.getState().settings.editor.grammarRules).filter(
      (choice) => choice.rule !== name,
    );
    const grammarRules = enabled === usual ? others : [{ rule: name, enabled }, ...others];
    await useSettings.getState().update({ editor: { grammarRules } });
  }

  async check(texts: string[]): Promise<void> {
    if (!this.isActive()) return;
    const fresh = [
      ...new Set(texts.filter((text) => !this.cache.has(text) && !this.queued.has(text))),
    ];
    if (fresh.length === 0) return;
    if (this.cache.size + fresh.length > MAX_CACHED_BLOCKS) this.cache.clear();
    fresh.forEach((text) => this.queued.add(text));
    const language = writingLanguage();
    const version = this.revision;
    try {
      const results = await rpc<GrammarLint[][]>("grammar.check", {
        texts: fresh,
        language,
        rules: Object.fromEntries(
          grammarRuleChoices(useSettings.getState().settings.editor.grammarRules).map((choice) => [
            choice.rule,
            choice.enabled,
          ]),
        ),
      });
      // Answers for rules or a language that have since changed say nothing about these
      if (version !== this.revision) return;
      fresh.forEach((text, index) => {
        this.cache.set(text, results[index] ?? []);
      });
      fresh.forEach((text) => this.queued.delete(text));
      this.notify();
    } catch (e) {
      this.failed = true;
      this.queued.clear();
      console.warn(
        `Grammar checks are off for this session: ${e instanceof Error ? e.message : String(e)}`,
      );
      this.notify();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  private invalidate() {
    this.cache.clear();
    this.queued.clear();
    this.revision += 1;
    this.notify();
  }
}

export const grammarClient = new GrammarClient();

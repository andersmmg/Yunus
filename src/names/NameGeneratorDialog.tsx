/** Picks a character name from the most common names for a chosen place. */

import { useEffect, useRef, useState } from "react";

import { ICONS } from "../editor/figure/icons";
import { t } from "../lib/i18n";
import { showDialog } from "../shell/dialogs";
import { ToggleGroup } from "../shell/ToggleGroup";
import { toast } from "../shell/toasts";
import { useLocale, writingLanguage } from "../state/language";
import { useSettings } from "../state/settings";
import {
  NAME_COUNTRIES,
  NAME_FANTASY,
  NAME_REGIONS,
  defaultCountry,
  hasLocalSpellings,
  namePartTokens,
  pickName,
  pickNamePart,
  resolvePlace,
  searchPlaces,
  type NameGender,
  type NamePick,
} from "./generator";
import { mergeLockedPick, originsFor, type NameLocks, type PartOrigins } from "./locks";

interface NameConfig {
  places: string[];
  gender: NameGender;
  local: boolean;
}

export type NameGeneratorAction = "use" | "copy";

export interface NameGeneratorOptions {
  action?: NameGeneratorAction;
}

function genderOptions(): readonly { value: NameGender; label: string }[] {
  return [
    { value: "any", label: t("Any") },
    { value: "f", label: t("Female") },
    { value: "m", label: t("Male") },
  ];
}

function scriptOptions(): readonly { value: "latin" | "local"; label: string }[] {
  return [
    { value: "latin", label: t("Latin letters") },
    { value: "local", label: t("Local script") },
  ];
}

function regionLabel(region: string): string {
  switch (region) {
    case "Caucasus and Central Asia":
      return t("Caucasus and Central Asia");
    case "Central America and the Caribbean":
      return t("Central America and the Caribbean");
    case "East Asia":
      return t("East Asia");
    case "Eastern Europe":
      return t("Eastern Europe");
    case "Middle East and North Africa":
      return t("Middle East and North Africa");
    case "North America":
      return t("North America");
    case "Northern Europe":
      return t("Northern Europe");
    case "Oceania":
      return t("Oceania");
    case "South America":
      return t("South America");
    case "South Asia":
      return t("South Asia");
    case "Southeast Asia":
      return t("Southeast Asia");
    case "Southern Europe":
      return t("Southern Europe");
    case "Sub-Saharan Africa":
      return t("Sub-Saharan Africa");
    case "Western Europe":
      return t("Western Europe");
    default:
      return region;
  }
}

interface LegacyNameConfig {
  places?: unknown;
  place?: unknown;
  gender?: unknown;
  local?: unknown;
}

function storedConfig(): NameConfig {
  const stored = useSettings.getState().settings.nameGenerator as LegacyNameConfig | undefined;
  const listed = Array.isArray(stored?.places)
    ? stored.places.filter((place): place is string => typeof place === "string")
    : [];
  const rawPlaces =
    listed.length > 0 ? listed : typeof stored?.place === "string" ? [stored.place] : [];
  const places: string[] = [];
  for (const raw of rawPlaces) {
    const place = resolvePlace(raw);
    if (place && !places.includes(place)) places.push(place);
  }
  if (places.length === 0) places.push(defaultCountry(writingLanguage()));
  const gender: NameGender =
    stored?.gender === "f" || stored?.gender === "m" ? stored.gender : "any";
  return { places, gender, local: stored?.local === true };
}

function effectiveLocal(config: NameConfig): boolean {
  return config.local && hasLocalSpellings(config.places, config.gender);
}

interface ScrollEntry {
  element: HTMLElement;
  index: number;
  top: number;
  bottom: number;
  height: number;
}

function bestScrollWindow(entries: readonly ScrollEntry[], viewHeight: number): ScrollEntry[] {
  let bestStart = 0;
  let bestEnd = 1;
  for (let left = 0; left < entries.length; left += 1) {
    let right = left;
    while (
      right < entries.length &&
      (right === left || entries[right]!.bottom - entries[left]!.top <= viewHeight)
    ) {
      right += 1;
    }
    if (right - left > bestEnd - bestStart) {
      bestStart = left;
      bestEnd = right;
    }
  }
  return entries.slice(bestStart, bestEnd);
}

function scrollToWindow(
  list: HTMLDivElement,
  chosen: readonly ScrollEntry[],
  viewHeight: number,
): void {
  const first = chosen[0]!;
  const last = chosen[chosen.length - 1]!;
  const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
  const target = (first.top + last.bottom) / 2 - viewHeight / 2;
  list.scrollTop = Math.max(0, Math.min(maxScroll, target));
}

function bestConsecutiveRun(selected: readonly { element: HTMLElement; index: number }[]) {
  let bestStart = 0;
  let bestLength = 1;
  let start = 0;
  for (let i = 1; i < selected.length; i += 1) {
    if (selected[i]!.index !== selected[i - 1]!.index + 1) start = i;
    const length = i - start + 1;
    if (length > bestLength) {
      bestStart = start;
      bestLength = length;
    }
  }
  return selected.slice(bestStart, bestStart + bestLength);
}

function scrollSelectedPlacesIntoView(list: HTMLDivElement | null): void {
  if (!list) return;
  const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
  const selected = options
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => element.getAttribute("aria-selected") === "true");
  if (selected.length === 0) return;
  const listRect = list.getBoundingClientRect();
  const style = getComputedStyle(list);
  const paddingTop = Number.parseFloat(style.paddingTop) || 0;
  const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
  const contentHeight = Math.max(0, list.clientHeight - paddingTop - paddingBottom);
  const contentTop = listRect.top + list.clientTop + paddingTop;
  const entries = selected.map(({ element, index }) => {
    const rect = element.getBoundingClientRect();
    return {
      element,
      index,
      top: rect.top - contentTop + list.scrollTop,
      bottom: rect.bottom - contentTop + list.scrollTop,
      height: rect.height,
    };
  });
  if (listRect.height > 0 && contentHeight > 0 && entries.every((entry) => entry.height > 0)) {
    scrollToWindow(list, bestScrollWindow(entries, contentHeight), contentHeight);
    return;
  }
  const contentScrollHeight = Math.max(0, list.scrollHeight - paddingTop - paddingBottom);
  const rowHeight = options.length > 0 ? contentScrollHeight / options.length : 0;
  if (contentHeight > 0 && rowHeight > 0) {
    const estimated = selected.map(({ element, index }) => ({
      element,
      index,
      top: index * rowHeight,
      bottom: (index + 1) * rowHeight,
      height: rowHeight,
    }));
    scrollToWindow(list, bestScrollWindow(estimated, contentHeight), contentHeight);
    return;
  }
  const run = bestConsecutiveRun(selected);
  const middle = run[Math.floor((run.length - 1) / 2)]!;
  middle.element.scrollIntoView?.({ block: "center" });
}

function NameGeneratorBody({
  close,
  action,
}: {
  close: (pick: NamePick | null) => void;
  action: NameGeneratorAction;
}) {
  useLocale();
  const [initial] = useState<NameConfig>(storedConfig);
  const [query, setQuery] = useState("");
  const [config, setConfig] = useState<NameConfig>(initial);
  const [pick, setPick] = useState<NamePick>(() =>
    pickName({ ...initial, local: effectiveLocal(initial) }),
  );
  const [origins, setOrigins] = useState<PartOrigins>(() => originsFor(pick));
  const [locked, setLocked] = useState<NameLocks>({ given: false, surname: false });
  const [anchor, setAnchor] = useState<string | null>(initial.places[0] ?? null);
  const listRef = useRef<HTMLDivElement>(null);
  const wasSearching = useRef(false);

  const localAvailable = hasLocalSpellings(config.places, config.gender);
  const local = config.local && localAvailable;
  const needle = query.trim();

  useEffect(() => {
    const searching = needle.length > 0;
    if (wasSearching.current && !searching) {
      scrollSelectedPlacesIntoView(listRef.current);
    }
    wasSearching.current = searching;
  }, [needle]);
  const results = needle ? searchPlaces(needle, regionLabel) : [];
  const groups = NAME_REGIONS.map((region) => ({
    region,
    countries: NAME_COUNTRIES.filter((country) => country.region === region),
  })).filter((group) => group.countries.length > 0);
  const visibleOrder = needle
    ? results.map((result) => result.value)
    : [
        ...NAME_FANTASY.map((style) => style.value),
        ...groups.flatMap((group) => [
          group.region,
          ...group.countries.map((country) => country.code),
        ]),
      ];

  const avoidLockedParts = (): string[] => {
    const parts: string[] = [];
    if (locked.given && pick.given && origins.given) {
      parts.push(...namePartTokens(origins.given, pick.given));
    }
    if (locked.surname && pick.surname && origins.surname) {
      parts.push(...namePartTokens(origins.surname, pick.surname));
    }
    return parts;
  };

  const mergedPick = (candidate: NamePick) => mergeLockedPick(pick, origins, candidate, locked);

  const showCandidate = (candidate: NamePick) => {
    const merged = mergedPick(candidate);
    setPick(merged.pick);
    setOrigins(merged.origins);
  };

  const change = (patch: Partial<NameConfig>) => {
    const raw = { ...config, ...patch };
    const places = raw.places.length > 0 ? raw.places : config.places;
    const next = {
      ...raw,
      places,
      local: raw.local && hasLocalSpellings(places, raw.gender),
    };
    const avoidParts = avoidLockedParts();
    const nextPick =
      locked.given && locked.surname
        ? pick
        : pickName({
            ...next,
            avoid: pick.full,
            ...(avoidParts.length > 0 ? { avoidParts } : {}),
          });
    setConfig(next);
    showCandidate(nextPick);
    void useSettings.getState().update({ nameGenerator: next });
  };

  const selectPlace = (
    value: string,
    event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {},
  ) => {
    let next: string[];
    if (event.shiftKey) {
      const to = visibleOrder.indexOf(value);
      const from = anchor ? visibleOrder.indexOf(anchor) : -1;
      if (to >= 0 && from >= 0) {
        const start = Math.min(from, to);
        const end = Math.max(from, to);
        next = visibleOrder.slice(start, end + 1);
      } else {
        next = [value];
        setAnchor(value);
      }
    } else if (event.ctrlKey || event.metaKey) {
      if (config.places.includes(value)) {
        if (config.places.length === 1) return;
        next = config.places.filter((place) => place !== value);
      } else {
        next = [...config.places, value];
      }
      setAnchor(value);
    } else {
      next = [value];
      setAnchor(value);
    }
    change({ places: next });
  };

  const regenerate = () => {
    if (locked.given && locked.surname) return;
    const avoidParts = avoidLockedParts();
    const generate = (avoid: string) =>
      pickName({
        places: config.places,
        gender: config.gender,
        local,
        avoid,
        ...(avoidParts.length > 0 ? { avoidParts } : {}),
      });
    let candidate = generate(pick.full);
    for (let i = 0; i < 5; i += 1) {
      const merged = mergedPick(candidate);
      const unchanged =
        (!locked.given && merged.pick.given === pick.given) ||
        (!locked.surname && merged.pick.surname === pick.surname);
      if (!unchanged) break;
      candidate = generate(candidate.full);
    }
    showCandidate(candidate);
  };

  const anotherFirst = () => {
    if (locked.given) return;
    const keptParts =
      pick.surname && origins.surname ? namePartTokens(origins.surname, pick.surname) : [];
    const next = pickNamePart({
      places: config.places,
      part: "given",
      country: origins.given ?? pick.country,
      gender: config.gender,
      local,
      avoid: pick.given,
      ...(keptParts.length > 0 ? { avoidParts: keptParts } : {}),
    });
    if (!next) {
      toast(t("No first names for this place."));
      return;
    }
    const candidate: NamePick = {
      ...pick,
      given: next.name,
      full: [next.name, pick.surname].filter(Boolean).join(" "),
      country: next.country,
      ...(pick.givenCountry ? { givenCountry: next.country } : {}),
    };
    const merged = mergeLockedPick(pick, origins, candidate, { given: false, surname: true });
    setPick(merged.pick);
    setOrigins(merged.origins);
  };

  const anotherLast = () => {
    if (locked.surname) return;
    const keptParts = pick.given && origins.given ? namePartTokens(origins.given, pick.given) : [];
    const next = pickNamePart({
      places: config.places,
      part: "surname",
      country: origins.surname ?? pick.country,
      gender: config.gender,
      local,
      avoid: pick.surname,
      ...(keptParts.length > 0 ? { avoidParts: keptParts } : {}),
    });
    if (!next) {
      toast(t("No last names for this place."));
      return;
    }
    const candidate: NamePick = {
      ...pick,
      surname: next.name,
      full: [pick.given, next.name].filter(Boolean).join(" "),
      country: next.country,
      ...(pick.surnameCountry ? { surnameCountry: next.country } : {}),
    };
    const merged = mergeLockedPick(pick, origins, candidate, { given: true, surname: false });
    setPick(merged.pick);
    setOrigins(merged.origins);
  };

  const toggleLock = (part: "given" | "surname") => {
    setLocked((current) => ({ ...current, [part]: !current[part] }));
  };

  const lockButton = (part: "given" | "surname", kind: "first" | "last") => {
    const isLocked = locked[part];
    const label = isLocked
      ? kind === "first"
        ? t("Unlock first name")
        : t("Unlock last name")
      : kind === "first"
        ? t("Lock first name")
        : t("Lock last name");
    return (
      <button
        type="button"
        className={`name-preview-lock name-preview-lock-${part}${isLocked ? " is-locked" : ""}`}
        data-lock={part}
        aria-label={label}
        aria-pressed={isLocked}
        title={label}
        onClick={() => toggleLock(part)}
      >
        <span
          className="name-preview-lock-icon"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: isLocked ? ICONS.lock : ICONS.unlock }}
        />
      </button>
    );
  };

  return (
    <>
      <h2 id="dialog-title" className="dialog-title">
        {t("Name generator")}
      </h2>
      <div className="name-generator">
        <div className="name-generator-grid">
          <div className="name-generator-places">
            <div className="field">
              <input
                className="input"
                type="search"
                aria-label={t("Search places")}
                placeholder={t("Search places")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div
              ref={listRef}
              className={`name-places${needle ? " is-searching" : ""}`}
              role="listbox"
              aria-label={t("Place")}
              aria-multiselectable="true"
            >
              {needle ? (
                results.length === 0 ? (
                  <p className="name-places-empty muted small">{t("No places match.")}</p>
                ) : (
                  results.map((result) => {
                    const selected = config.places.includes(result.value);
                    if (result.kind === "region") {
                      return (
                        <button
                          key={`region:${result.value}`}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`name-places-region-title name-places-region-option${selected ? " is-selected" : ""}`}
                          onClick={(event) => selectPlace(result.value, event)}
                        >
                          {result.name}
                        </button>
                      );
                    }
                    return (
                      <button
                        key={`${result.kind}:${result.value}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`name-places-item${selected ? " is-selected" : ""}`}
                        onClick={(event) => selectPlace(result.value, event)}
                      >
                        {result.name}
                      </button>
                    );
                  })
                )
              ) : (
                <>
                  <div className="name-places-fantasy" role="group" aria-label={t("Fantasy")}>
                    <div className="name-places-fantasy-title" aria-hidden="true">
                      {t("Fantasy")}
                    </div>
                    {NAME_FANTASY.map((style) => {
                      const selected = config.places.includes(style.value);
                      return (
                        <button
                          key={style.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`name-places-item${selected ? " is-selected" : ""}`}
                          onClick={(event) => selectPlace(style.value, event)}
                        >
                          {style.name}
                        </button>
                      );
                    })}
                  </div>
                  {groups.map((group) => {
                    const regionSelected = config.places.includes(group.region);
                    return (
                      <div
                        key={group.region}
                        className="name-places-region"
                        role="group"
                        aria-label={regionLabel(group.region)}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={regionSelected}
                          className={`name-places-region-title${regionSelected ? " is-selected" : ""}`}
                          onClick={(event) => selectPlace(group.region, event)}
                        >
                          {regionLabel(group.region)}
                        </button>
                        {group.countries.map((country) => {
                          const selected = config.places.includes(country.code);
                          return (
                            <button
                              key={country.code}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className={`name-places-item${selected ? " is-selected" : ""}`}
                              onClick={(event) => selectPlace(country.code, event)}
                            >
                              {country.name}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
          <div className="name-generator-side">
            <div className="name-preview">
              <input
                id="name-preview-given"
                className="input name-preview-input name-preview-given"
                data-part="given"
                aria-label={t("First name")}
                readOnly
                value={pick.given ?? ""}
              />
              {lockButton("given", "first")}
              <button
                type="button"
                className="btn name-preview-button name-preview-given-button"
                disabled={locked.given}
                onClick={anotherFirst}
              >
                {t("New first name")}
              </button>
              <input
                id="name-preview-surname"
                className="input name-preview-input name-preview-surname"
                data-part="surname"
                aria-label={t("Last name")}
                readOnly
                value={pick.surname ?? ""}
              />
              {lockButton("surname", "last")}
              <button
                type="button"
                className="btn name-preview-button name-preview-surname-button"
                disabled={locked.surname}
                onClick={anotherLast}
              >
                {t("New last name")}
              </button>
            </div>
            <div className="name-generator-field">
              <span className="field-label">{t("Gender")}</span>
              <ToggleGroup
                label={t("Gender")}
                value={config.gender}
                options={genderOptions()}
                onChange={(gender) => change({ gender })}
              />
            </div>
            {localAvailable && (
              <div className="name-generator-field">
                <span className="field-label">{t("Script")}</span>
                <ToggleGroup
                  label={t("Script")}
                  value={local ? "local" : "latin"}
                  options={scriptOptions()}
                  onChange={(script) => change({ local: script === "local" })}
                />
              </div>
            )}
            <div className="dialog-actions name-generator-actions">
              <button
                type="button"
                className="btn"
                disabled={locked.given && locked.surname}
                onClick={regenerate}
              >
                {t("Regenerate")}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => close(pick)}>
                {action === "copy" ? t("Copy name") : t("Use name")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** Opens the name generator. Resolves with the chosen name, or null if closed. */
export function openNameGenerator(options: NameGeneratorOptions = {}): Promise<NamePick | null> {
  const action = options.action ?? "use";
  return showDialog<NamePick | null>(
    (close) => <NameGeneratorBody close={close} action={action} />,
    null,
  );
}

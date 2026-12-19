/** Picks a character name from the most common names for a chosen place. */

import { useState } from "react";

import { t } from "../lib/i18n";
import { showDialog } from "../shell/dialogs";
import { ToggleGroup } from "../shell/ToggleGroup";
import { toast } from "../shell/toasts";
import { useLocale, writingLanguage } from "../state/language";
import { useSettings } from "../state/settings";
import {
  NAME_COUNTRIES,
  NAME_REGIONS,
  defaultCountry,
  hasLocalSpellings,
  pickName,
  pickNamePart,
  resolvePlace,
  searchPlaces,
  type NameGender,
  type NamePick,
} from "./generator";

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

interface PartOrigins {
  given?: string;
  surname?: string;
}

function originsFor(pick: NamePick): PartOrigins {
  return {
    given: pick.given ? (pick.givenCountry ?? pick.country) : undefined,
    surname: pick.surname ? (pick.surnameCountry ?? pick.country) : undefined,
  };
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
  const [anchor, setAnchor] = useState<string | null>(initial.places[0] ?? null);

  const localAvailable = hasLocalSpellings(config.places, config.gender);
  const local = config.local && localAvailable;
  const needle = query.trim();
  const results = needle ? searchPlaces(needle, regionLabel) : [];
  const groups = NAME_REGIONS.map((region) => ({
    region,
    countries: NAME_COUNTRIES.filter((country) => country.region === region),
  })).filter((group) => group.countries.length > 0);
  const visibleOrder = needle
    ? results.map((result) => result.value)
    : groups.flatMap((group) => [group.region, ...group.countries.map((country) => country.code)]);

  const change = (patch: Partial<NameConfig>) => {
    const raw = { ...config, ...patch };
    const places = raw.places.length > 0 ? raw.places : config.places;
    const next = {
      ...raw,
      places,
      local: raw.local && hasLocalSpellings(places, raw.gender),
    };
    const nextPick = pickName({ ...next, avoid: pick.full });
    setConfig(next);
    setPick(nextPick);
    setOrigins(originsFor(nextPick));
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
    const nextPick = pickName({
      places: config.places,
      gender: config.gender,
      local,
      avoid: pick.full,
    });
    setPick(nextPick);
    setOrigins(originsFor(nextPick));
  };

  const anotherFirst = () => {
    const next = pickNamePart({
      places: config.places,
      part: "given",
      country: origins.given ?? pick.country,
      gender: config.gender,
      local,
      avoid: pick.given,
    });
    if (!next) {
      toast(t("No first names for this place."));
      return;
    }
    setOrigins((current) => ({ ...current, given: next.country }));
    setPick((current) => ({
      ...current,
      given: next.name,
      full: [next.name, current.surname].filter(Boolean).join(" "),
      country: next.country,
      ...(current.givenCountry ? { givenCountry: next.country } : {}),
    }));
  };

  const anotherLast = () => {
    const next = pickNamePart({
      places: config.places,
      part: "surname",
      country: origins.surname ?? pick.country,
      gender: config.gender,
      local,
      avoid: pick.surname,
    });
    if (!next) {
      toast(t("No last names for this place."));
      return;
    }
    setOrigins((current) => ({ ...current, surname: next.country }));
    setPick((current) => ({
      ...current,
      surname: next.name,
      full: [current.given, next.name].filter(Boolean).join(" "),
      country: next.country,
      ...(current.surnameCountry ? { surnameCountry: next.country } : {}),
    }));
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
                        key={`country:${result.value}`}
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
                groups.map((group) => {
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
                })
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
              <button
                type="button"
                className="btn name-preview-button name-preview-given-button"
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
              <button
                type="button"
                className="btn name-preview-button name-preview-surname-button"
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
              <button type="button" className="btn" onClick={regenerate}>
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

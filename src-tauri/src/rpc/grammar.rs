use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use harper_core::linting::{FlatConfig, Lint, LintGroup, Suggestion};
use harper_core::spell::FstDictionary;
use harper_core::{Dialect, Document, Lrc};
use serde::Deserialize;
use serde_json::{json, Value};

use super::{ok, parse, unknown};
use crate::engine::Engine;
use crate::error::{AppError, AppResult};

/// One dictionary for the app, since it loads fast
static DICTIONARY: LazyLock<Lrc<FstDictionary>> = LazyLock::new(FstDictionary::curated);
static AMERICAN: LazyLock<Mutex<LintGroup>> =
    LazyLock::new(|| Mutex::new(linter(Dialect::American)));
static BRITISH: LazyLock<Mutex<LintGroup>> = LazyLock::new(|| Mutex::new(linter(Dialect::British)));

fn curated_config() -> FlatConfig {
    let mut config = FlatConfig::new_curated();
    // Handled by hunspell (for now?)
    config.set_rule_enabled("SpellCheck", false);
    // The prose checks' "Repeated close together" is the same thing
    config.set_rule_enabled("RepeatedWords", false);
    config
}

fn linter(dialect: Dialect) -> LintGroup {
    LintGroup::new_curated(Lrc::clone(&DICTIONARY), dialect).with_lint_config(curated_config())
}

fn group(language: Option<&str>) -> AppResult<&'static Mutex<LintGroup>> {
    match language.unwrap_or("en-US") {
        "en-US" => Ok(&AMERICAN),
        "en-GB" => Ok(&BRITISH),
        other => Err(AppError::invalid(format!(
            "Grammar checks are English only, not {other}."
        ))),
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct CheckParams {
    texts: Vec<String>,
    language: Option<String>,
    rules: HashMap<String, bool>,
}

fn check_text(linter: &mut LintGroup, text: &str) -> Vec<Value> {
    let masked: String = text
        .chars()
        .map(|c| if c == '\u{FFFC}' { ' ' } else { c })
        .collect();
    let document = Document::new_plain_english(&masked, &**DICTIONARY);
    let mut lints: Vec<(String, Lint)> = linter
        .organized_lints(&document)
        .into_iter()
        .flat_map(|(rule, found)| found.into_iter().map(move |lint| (rule.clone(), lint)))
        .collect();

    // Cede to more importnat underline
    lints.sort_by_key(|(_, lint)| (lint.priority, lint.span.start));
    let mut kept: Vec<(String, Lint)> = Vec::new();
    for (rule, lint) in lints {
        if lint.span.start >= lint.span.end {
            continue;
        }
        let overlaps = kept
            .iter()
            .any(|(_, other)| lint.span.start < other.span.end && other.span.start < lint.span.end);
        if !overlaps {
            kept.push((rule, lint));
        }
    }
    kept.sort_by_key(|(_, lint)| lint.span.start);

    // Harper counts characters; the editor counts UTF-16 units like JavaScript
    let mut offsets = Vec::with_capacity(text.chars().count() + 1);
    let mut at = 0;
    offsets.push(at);
    for c in text.chars() {
        at += c.len_utf16();
        offsets.push(at);
    }

    kept.iter()
        .filter_map(|(rule, lint)| {
            let from = *offsets.get(lint.span.start)?;
            let to = *offsets.get(lint.span.end)?;
            Some(lint_json(rule, lint, from, to))
        })
        .collect()
}

fn lint_json(rule: &str, lint: &Lint, from: usize, to: usize) -> Value {
    let mut replacements: Vec<String> = Vec::new();
    let mut insertions: Vec<String> = Vec::new();
    let mut remove = false;
    for suggestion in &lint.suggestions {
        match suggestion {
            Suggestion::ReplaceWith(chars) => {
                let text: String = chars.iter().collect();
                if !replacements.contains(&text) {
                    replacements.push(text);
                }
            }
            Suggestion::InsertAfter(chars) => insertions.push(chars.iter().collect()),
            Suggestion::Remove => remove = true,
        }
    }
    json!({
        "from": from,
        "to": to,
        "rule": rule,
        "message": lint.message,
        "kind": format!("{:?}", lint.lint_kind),
        "replacements": replacements,
        "insertions": insertions,
        "remove": remove,
    })
}

pub fn handle(_engine: &Engine, action: &str, params: Value) -> AppResult<Value> {
    match action {
        "check" => {
            let input: CheckParams = parse(params)?;
            let mut linter = group(input.language.as_deref())?
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let mut config = curated_config();
            for (rule, enabled) in &input.rules {
                config.set_rule_enabled(rule, *enabled);
            }
            linter.config = config;
            let results: Vec<Vec<Value>> = input
                .texts
                .iter()
                .map(|text| check_text(&mut linter, text))
                .collect();
            ok(results)
        }
        "rules" => {
            let linter = group(None)?.lock().unwrap_or_else(|e| e.into_inner());
            let descriptions = linter.all_descriptions();
            let defaults = curated_config();
            let mut rules: Vec<Value> = linter
                .iter_keys()
                .filter(|name| *name != "SpellCheck")
                .map(|name| {
                    let description = descriptions
                        .get(name)
                        .map(|text| text.replace('`', ""))
                        .unwrap_or_default();
                    json!({
                        "name": name,
                        "description": description,
                        "default": defaults.is_rule_enabled(name),
                    })
                })
                .collect();
            rules.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            ok(rules)
        }
        _ => Err(unknown(&format!("grammar.{action}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::curated_config;
    use crate::engine::Engine;
    use crate::rpc::{call, dispatch};
    use serde_json::json;

    fn lints(engine: &Engine, text: &str) -> Vec<serde_json::Value> {
        call(engine, "grammar.check", json!({ "texts": [text] }))[0]
            .as_array()
            .cloned()
            .unwrap_or_default()
    }

    #[test]
    fn finds_grammar_mistakes_and_leaves_spelling_to_hunspell() {
        let (engine, _host, _dir) = Engine::for_test();
        let found = lints(&engine, "This is an test. Aragorn waited.");
        let article = found
            .iter()
            .find(|lint| lint["from"] == 8 && lint["to"] == 10)
            .expect("the article in front of test");
        assert!(article["replacements"]
            .as_array()
            .unwrap()
            .iter()
            .any(|replacement| replacement == "a"));
        assert!(!found.iter().any(|lint| lint["message"]
            .as_str()
            .unwrap_or_default()
            .contains("Aragorn")));
    }

    #[test]
    fn names_the_rule_and_can_turn_it_off() {
        let (engine, _host, _dir) = Engine::for_test();
        let article = lints(&engine, "This is an test.")
            .into_iter()
            .find(|lint| lint["from"] == 8)
            .expect("the article in front of test");
        assert_eq!(article["rule"], "AnA");

        let off = call(
            &engine,
            "grammar.check",
            json!({ "texts": ["This is an test."], "rules": { "AnA": false } }),
        )[0]
        .as_array()
        .cloned()
        .unwrap_or_default();
        assert!(off.is_empty(), "nothing once the rule is off: {off:?}");
    }

    #[test]
    fn lists_every_rule_with_its_description_and_usual_state() {
        let (engine, _host, _dir) = Engine::for_test();
        let rules = call(&engine, "grammar.rules", json!({}))
            .as_array()
            .cloned()
            .unwrap_or_default();
        assert!(rules.len() > 100, "only {} rules", rules.len());
        let article = rules
            .iter()
            .find(|rule| rule["name"] == "AnA")
            .expect("the article rule");
        assert!(!article["description"]
            .as_str()
            .unwrap_or_default()
            .is_empty());
        assert!(rules.iter().all(|rule| rule["default"].is_boolean()));
        assert!(rules.iter().any(|rule| rule["default"] == false));
        assert!(!rules.iter().any(|rule| rule["name"] == "SpellCheck"));
    }

    #[test]
    fn a_run_of_spaces_is_fixed_with_a_single_one() {
        let (engine, _host, _dir) = Engine::for_test();
        let found = lints(&engine, "Hello  world.");
        let spaces = found
            .iter()
            .find(|lint| lint["rule"] == "Spaces")
            .expect("the spaces rule");
        assert_eq!(spaces["replacements"], json!([" "]));
    }

    #[test]
    fn french_spaces_are_fixed_with_a_single_one() {
        let (engine, _host, _dir) = Engine::for_test();
        let found = lints(&engine, "Hello.  World.");
        let spaces = found
            .iter()
            .find(|lint| lint["rule"] == "NoFrenchSpaces")
            .expect("the French spaces rule");
        assert_eq!(spaces["replacements"], json!([" "]));
    }

    #[test]
    fn repeated_words_are_left_to_the_prose_checks() {
        let (engine, _host, _dir) = Engine::for_test();
        assert!(curated_config().has_rule("RepeatedWords"));
        let found = lints(&engine, "He went to the the door.");
        assert!(
            !found.iter().any(|lint| lint["rule"] == "RepeatedWords"),
            "the prose checks report this instead: {found:?}"
        );
    }

    #[test]
    fn offsets_count_utf16_units() {
        let (engine, _host, _dir) = Engine::for_test();
        let found = lints(&engine, "😀 This is an test.");
        assert!(
            found
                .iter()
                .any(|lint| lint["from"] == 11 && lint["to"] == 13),
            "the article sits one unit further along: {found:?}"
        );
    }

    #[test]
    fn only_english_is_accepted() {
        let (engine, _host, _dir) = Engine::for_test();
        assert!(dispatch(
            &engine,
            "grammar.check",
            json!({ "texts": ["Bonjour."], "language": "fr" })
        )
        .is_err());
        assert!(call(
            &engine,
            "grammar.check",
            json!({ "texts": ["The colour was grey."], "language": "en-GB" })
        )
        .is_array());
    }
}

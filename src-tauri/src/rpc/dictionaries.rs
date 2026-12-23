//! Offline dictionaries and thesauri. The writer adds a StarDict pack from their computer or
//! downloads Open English WordNet. Nothing is bundled with the app.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufWriter, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use flate2::read::GzDecoder;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{ok, parse, unknown};
use crate::engine::Engine;
use crate::error::{AppError, AppResult};

pub const WORDNET_NAME: &str = "Open English WordNet 2026";
pub const WORDNET_SOURCE: &str = "Open English WordNet (en-word.net)";
pub const WORDNET_LICENSE: &str = "Open English WordNet by the Open English WordNet Community, derived from Princeton WordNet, is licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Source: https://en-word.net/";
const WORDNET_URL: &str = "https://en-word.net/static/english-wordnet-2026.zip";
const WORDNET_ZIP_SHA256: &str = "8a53511788bc8c93192bb4abb27a9a0bc257cebe09bfece2a1f6b364d350fb20";
const WORDNET_ZIP_FILE: &str = "wordnet.zip";
const WORDNET_ID: &str = "open-english-wordnet";
const USER_AGENT: &str = "Yunus";
const MAX_PACK_BYTES: usize = 512 * 1024 * 1024;
const MAX_ARCHIVE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_EXTRACTED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 4000;
const MAX_DOWNLOAD_BYTES: usize = 256 * 1024 * 1024;
const MAX_WORDNET_EXTRACTED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_ENTRIES_JSON_BYTES: usize = 1024 * 1024 * 1024;
/// Bump when the parsing, formatting, or stored index format changes
const PARSER_VERSION: u32 = 6;
const INDEX_RECORD_SIZE: u64 = 24;

type SenseMap = BTreeMap<String, Vec<Sense>>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryMeta {
    pub id: String,
    pub name: String,
    /// `stardict` or `wordnet`.
    pub kind: String,
    pub source: String,
    pub license: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub website: String,
    #[serde(default)]
    pub author: String,
    pub entry_count: usize,
    pub installed_at: String,
    #[serde(default)]
    pub parser_version: u32,
    #[serde(default = "enabled_default")]
    pub enabled: bool,
}

fn enabled_default() -> bool {
    true
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sense {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    part_of_speech: Option<String>,
    #[serde(default)]
    definition: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    definition_html: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    from_blockquote: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    list_kind: Option<String>,
    #[serde(default)]
    examples: Vec<String>,
    #[serde(default)]
    synonyms: Vec<String>,
    #[serde(default)]
    antonyms: Vec<String>,
}

#[derive(Clone)]
enum PrepareState {
    Running { generation: u64 },
    Failed { reason: String },
}

#[derive(Debug, Clone, Serialize)]
struct PrepareFailure {
    dictionary: String,
    reason: String,
}

static PREPARE_STATES: LazyLock<Mutex<HashMap<PathBuf, PrepareState>>> =
    LazyLock::new(Default::default);
static NEXT_PREPARE_GENERATION: AtomicU64 = AtomicU64::new(1);
static WORDNET_DOWNLOADS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

#[cfg(test)]
thread_local! {
    static DEFS_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static KEY_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

pub fn handle(engine: &Engine, action: &str, params: Value) -> AppResult<Value> {
    match action {
        "list" => ok(installed(engine)),
        "lookup" => {
            #[derive(Deserialize)]
            struct P {
                word: String,
            }
            let p: P = parse(params)?;
            lookup(engine, &p.word)
        }
        "importStarDict" => {
            #[derive(Deserialize)]
            struct P {
                path: PathBuf,
            }
            let p: P = parse(params)?;
            engine.check_allowed(&p.path)?;
            let meta = import_stardict(engine, &p.path)?;
            engine.notify("dictionaries");
            ok(meta)
        }
        "downloadWordNet" => {
            let meta = download_wordnet_from(engine, &wordnet_url())?;
            engine.notify("dictionaries");
            ok(meta)
        }
        "remove" => {
            #[derive(Deserialize)]
            struct P {
                id: String,
            }
            let p: P = parse(params)?;
            remove(engine, &p.id)?;
            engine.notify("dictionaries");
            ok(true)
        }
        "setEnabled" => {
            #[derive(Deserialize)]
            struct P {
                id: String,
                enabled: bool,
            }
            let p: P = parse(params)?;
            let meta = set_enabled(engine, &p.id, p.enabled)?;
            engine.notify("dictionaries");
            ok(meta)
        }
        _ => Err(unknown(&format!("dictionaries.{action}"))),
    }
}

fn wordnet_url() -> String {
    if crate::paths::is_e2e() {
        if let Ok(url) = std::env::var("YUNUS_WORDNET_URL") {
            return url;
        }
    }
    WORDNET_URL.to_string()
}

pub fn dictionaries_dir(root: &Path) -> PathBuf {
    root.join("dictionaries")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn read_file(path: &Path, max: usize) -> AppResult<Vec<u8>> {
    let file = std::fs::File::open(path)?;
    if file.metadata()?.len() > max as u64 {
        return Err(AppError::new(
            "TOO_LARGE",
            format!("{} is too large to use as a dictionary.", path.display()),
        ));
    }
    let mut bytes = Vec::new();
    file.take(max as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > max {
        return Err(AppError::new(
            "TOO_LARGE",
            format!("{} is too large to use as a dictionary.", path.display()),
        ));
    }
    Ok(bytes)
}

fn gunzip(bytes: &[u8], max: usize) -> AppResult<Vec<u8>> {
    let mut out = Vec::new();
    GzDecoder::new(Cursor::new(bytes))
        .take(max as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|e| {
            AppError::new(
                "CORRUPT",
                format!("The compressed dictionary file is damaged: {e}"),
            )
        })?;
    if out.len() > max {
        return Err(AppError::new(
            "TOO_LARGE",
            "The dictionary is larger than Yunus can hold in memory.",
        ));
    }
    Ok(out)
}

fn installed(engine: &Engine) -> Vec<DictionaryMeta> {
    let dir = dictionaries_dir(&engine.paths.root);
    let _ = std::fs::create_dir_all(&dir);
    let mut list = Vec::new();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return list;
    };
    for entry in entries.filter_map(Result::ok) {
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || !valid_id(&name) {
            continue;
        }
        let Ok(bytes) = std::fs::read(entry.path().join("meta.json")) else {
            continue;
        };
        let Ok(meta) = serde_json::from_slice::<DictionaryMeta>(&bytes) else {
            continue;
        };
        if meta.id == name && valid_id(&meta.id) {
            list.push(meta);
        }
    }
    list.sort_by_key(|a| a.name.to_lowercase());
    list
}

fn remove(engine: &Engine, id: &str) -> AppResult<()> {
    if !valid_id(id) {
        return Err(AppError::invalid("That is not a dictionary id."));
    }
    let folder = dictionaries_dir(&engine.paths.root).join(id);
    let mut states = PREPARE_STATES.lock().unwrap_or_else(|e| e.into_inner());
    if !folder.is_dir() {
        return Err(AppError::not_found("That dictionary"));
    }
    std::fs::remove_dir_all(&folder)?;
    states.remove(&folder);
    Ok(())
}

fn clear_prepare_state(engine: &Engine, id: &str) {
    let folder = dictionaries_dir(&engine.paths.root).join(id);
    PREPARE_STATES
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&folder);
}

fn set_enabled(engine: &Engine, id: &str, enabled: bool) -> AppResult<DictionaryMeta> {
    if !valid_id(id) {
        return Err(AppError::invalid("That is not a dictionary id."));
    }
    let folder = dictionaries_dir(&engine.paths.root).join(id);
    if !folder.is_dir() {
        return Err(AppError::not_found("That dictionary"));
    }
    let path = folder.join("meta.json");
    let bytes = std::fs::read(&path).map_err(|_| AppError::not_found("That dictionary"))?;
    let mut meta: DictionaryMeta = serde_json::from_slice(&bytes).map_err(|e| {
        AppError::new(
            "CORRUPT",
            format!("The stored dictionary could not be read: {e}"),
        )
    })?;
    if meta.id != id {
        return Err(AppError::new(
            "CORRUPT",
            "The stored dictionary is damaged.",
        ));
    }
    if meta.enabled != enabled {
        meta.enabled = enabled;
        crate::session::write_atomic(&path, &serde_json::to_vec_pretty(&meta)?)?;
    }
    Ok(meta)
}

fn copy_pack_sources(base: &Path, dest: &Path) -> AppResult<()> {
    let Some(file_name) = base
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
    else {
        return Ok(());
    };
    let mut copied = false;
    for suffix in [
        ".ifo", ".idx", ".idx.gz", ".dict", ".dict.dz", ".syn", ".syn.gz",
    ] {
        let Some(source) = find_sibling(base, suffix) else {
            continue;
        };
        if !copied {
            std::fs::create_dir_all(dest)?;
            copied = true;
        }
        std::fs::copy(&source, dest.join(format!("{file_name}{suffix}")))?;
    }
    Ok(())
}

fn index_files_exist(folder: &Path) -> bool {
    ["index.records", "index.keys", "index.defs"]
        .iter()
        .all(|name| folder.join(name).is_file())
}

fn write_index(dir: &Path, entries: &SenseMap) -> AppResult<()> {
    let mut records = BufWriter::new(std::fs::File::create(dir.join("index.records"))?);
    let mut keys = BufWriter::new(std::fs::File::create(dir.join("index.keys"))?);
    let mut defs = BufWriter::new(std::fs::File::create(dir.join("index.defs"))?);
    let mut key_offset: u64 = 0;
    let mut def_offset: u64 = 0;
    for (key, senses) in entries {
        let key_bytes = key.as_bytes();
        let def_bytes = serde_json::to_vec(senses)?;
        if key_bytes.len() > u32::MAX as usize || def_bytes.len() > u32::MAX as usize {
            return Err(AppError::new(
                "TOO_LARGE",
                "A dictionary entry is too large for Yunus to store.",
            ));
        }
        keys.write_all(key_bytes)?;
        defs.write_all(&def_bytes)?;
        let mut record = [0u8; INDEX_RECORD_SIZE as usize];
        record[0..8].copy_from_slice(&key_offset.to_le_bytes());
        record[8..12].copy_from_slice(&(key_bytes.len() as u32).to_le_bytes());
        record[12..20].copy_from_slice(&def_offset.to_le_bytes());
        record[20..24].copy_from_slice(&(def_bytes.len() as u32).to_le_bytes());
        records.write_all(&record)?;
        key_offset += key_bytes.len() as u64;
        def_offset += def_bytes.len() as u64;
    }
    keys.flush()?;
    defs.flush()?;
    records.flush()?;
    Ok(())
}

fn install_at(
    base: &Path,
    meta: &DictionaryMeta,
    entries: &SenseMap,
    pack_base: Option<&Path>,
    wordnet_zip: Option<&[u8]>,
) -> AppResult<()> {
    if !valid_id(&meta.id) {
        return Err(AppError::invalid("That is not a valid dictionary id."));
    }
    std::fs::create_dir_all(base)?;
    let tmp = base.join(format!(".{}-tmp-{}", meta.id, crate::db::new_id()));
    std::fs::create_dir_all(&tmp)?;
    let result = (|| -> AppResult<()> {
        crate::session::write_atomic(&tmp.join("meta.json"), &serde_json::to_vec_pretty(meta)?)?;
        write_index(&tmp, entries)?;
        if let Some(pack_base) = pack_base {
            copy_pack_sources(pack_base, &tmp.join("pack"))?;
        }
        if let Some(bytes) = wordnet_zip {
            let source = tmp.join("source");
            std::fs::create_dir_all(&source)?;
            std::fs::write(source.join(WORDNET_ZIP_FILE), bytes)?;
        }
        let target = base.join(&meta.id);
        if target.exists() {
            std::fs::remove_dir_all(&target)?;
        }
        std::fs::rename(&tmp, &target)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

fn install(
    engine: &Engine,
    meta: &DictionaryMeta,
    entries: &SenseMap,
    pack_base: Option<&Path>,
) -> AppResult<()> {
    install_at(
        &dictionaries_dir(&engine.paths.root),
        meta,
        entries,
        pack_base,
        None,
    )
}

struct IndexRecord {
    key_offset: u64,
    key_len: u32,
    def_offset: u64,
    def_len: u32,
}

fn parse_index_record(bytes: &[u8; INDEX_RECORD_SIZE as usize]) -> IndexRecord {
    IndexRecord {
        key_offset: u64::from_le_bytes(bytes[0..8].try_into().unwrap()),
        key_len: u32::from_le_bytes(bytes[8..12].try_into().unwrap()),
        def_offset: u64::from_le_bytes(bytes[12..20].try_into().unwrap()),
        def_len: u32::from_le_bytes(bytes[20..24].try_into().unwrap()),
    }
}

fn read_index_record(records: &mut std::fs::File, index: u64) -> AppResult<IndexRecord> {
    let mut bytes = [0u8; INDEX_RECORD_SIZE as usize];
    records.seek(SeekFrom::Start(index * INDEX_RECORD_SIZE))?;
    records.read_exact(&mut bytes)?;
    Ok(parse_index_record(&bytes))
}

fn read_index_key(keys: &mut std::fs::File, record: &IndexRecord) -> AppResult<String> {
    #[cfg(test)]
    KEY_READS.with(|count| count.set(count.get() + 1));
    let mut bytes = vec![0u8; record.key_len as usize];
    keys.seek(SeekFrom::Start(record.key_offset))?;
    keys.read_exact(&mut bytes)?;
    String::from_utf8(bytes)
        .map_err(|_| AppError::new("CORRUPT", "The dictionary index is damaged."))
}

fn read_index_definition(defs: &mut std::fs::File, record: &IndexRecord) -> AppResult<Vec<Sense>> {
    #[cfg(test)]
    DEFS_READS.with(|count| count.set(count.get() + 1));
    let mut bytes = vec![0u8; record.def_len as usize];
    defs.seek(SeekFrom::Start(record.def_offset))?;
    defs.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes)
        .map_err(|_| AppError::new("CORRUPT", "A stored dictionary entry is damaged."))
}

fn lookup_in_folder(folder: &Path, key: &str) -> AppResult<Option<Vec<Sense>>> {
    let mut records = std::fs::File::open(folder.join("index.records"))?;
    let length = records.metadata()?.len();
    if length % INDEX_RECORD_SIZE != 0 {
        return Err(AppError::new("CORRUPT", "The dictionary index is damaged."));
    }
    let count = length / INDEX_RECORD_SIZE;
    let mut keys = std::fs::File::open(folder.join("index.keys"))?;
    let mut low = 0u64;
    let mut high = count;
    let mut match_record = None;
    while low < high {
        let mid = low + (high - low) / 2;
        let record = read_index_record(&mut records, mid)?;
        let candidate = read_index_key(&mut keys, &record)?;
        match candidate.as_str().cmp(key) {
            std::cmp::Ordering::Less => low = mid + 1,
            std::cmp::Ordering::Greater => high = mid,
            std::cmp::Ordering::Equal => {
                match_record = Some(record);
                break;
            }
        }
    }
    let Some(record) = match_record else {
        return Ok(None);
    };
    let mut defs = std::fs::File::open(folder.join("index.defs"))?;
    Ok(Some(read_index_definition(&mut defs, &record)?))
}

fn read_legacy_entries(folder: &Path) -> AppResult<SenseMap> {
    let bytes = read_file(&folder.join("entries.json"), MAX_ENTRIES_JSON_BYTES)?;
    serde_json::from_slice(&bytes).map_err(|e| {
        AppError::new(
            "CORRUPT",
            format!("The stored dictionary could not be read: {e}"),
        )
    })
}

struct PreparedDictionary {
    meta: DictionaryMeta,
    entries: SenseMap,
    pack_base: Option<PathBuf>,
    wordnet_zip: Option<Vec<u8>>,
}

fn wordnet_source_path(folder: &Path) -> PathBuf {
    folder.join("source").join(WORDNET_ZIP_FILE)
}

fn has_rebuild_source(folder: &Path, meta: &DictionaryMeta) -> bool {
    match meta.kind.as_str() {
        "stardict" => stored_pack_base(folder).is_some(),
        "wordnet" => wordnet_source_path(folder).is_file(),
        _ => false,
    }
}

fn prepare_dictionary(folder: &Path, meta: &DictionaryMeta) -> AppResult<PreparedDictionary> {
    let enabled = std::fs::read(folder.join("meta.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<DictionaryMeta>(&bytes).ok())
        .map(|current| current.enabled)
        .unwrap_or(meta.enabled);
    if meta.kind == "stardict" {
        if let Some((pack_base, pack_name)) = stored_pack_base(folder) {
            let parsed = parse_stardict_at(&pack_base, &pack_name)?;
            let fresh = DictionaryMeta {
                id: meta.id.clone(),
                name: parsed.book_name,
                kind: meta.kind.clone(),
                source: parsed.source,
                license: parsed.license,
                description: parsed.description,
                website: parsed.website,
                author: parsed.author,
                entry_count: parsed.entries.len(),
                installed_at: meta.installed_at.clone(),
                parser_version: PARSER_VERSION,
                enabled,
            };
            return Ok(PreparedDictionary {
                meta: fresh,
                entries: parsed.entries,
                pack_base: Some(pack_base),
                wordnet_zip: None,
            });
        }
    }
    if meta.kind == "wordnet" {
        let source = wordnet_source_path(folder);
        if source.is_file() {
            let bytes = read_file(&source, MAX_DOWNLOAD_BYTES)?;
            let entries = parse_wordnet_zip(&bytes)?;
            let mut fresh = meta.clone();
            fresh.parser_version = PARSER_VERSION;
            fresh.entry_count = entries.len();
            fresh.enabled = enabled;
            return Ok(PreparedDictionary {
                meta: fresh,
                entries,
                pack_base: None,
                wordnet_zip: Some(bytes),
            });
        }
    }
    let entries = read_legacy_entries(folder)?;
    let mut fresh = meta.clone();
    fresh.parser_version = PARSER_VERSION;
    fresh.entry_count = entries.len();
    fresh.enabled = enabled;
    Ok(PreparedDictionary {
        meta: fresh,
        entries,
        pack_base: None,
        wordnet_zip: None,
    })
}

fn prepare_and_install(folder: &Path, meta: &DictionaryMeta, generation: u64) -> AppResult<bool> {
    let prepared = prepare_dictionary(folder, meta)?;
    install_prepared(folder, prepared, generation)
}

fn install_prepared(
    folder: &Path,
    prepared: PreparedDictionary,
    generation: u64,
) -> AppResult<bool> {
    let mut states = PREPARE_STATES.lock().unwrap_or_else(|e| e.into_inner());
    match states.get(folder) {
        Some(PrepareState::Running {
            generation: current,
        }) if *current == generation => {}
        _ => return Ok(false),
    }
    let Some(base) = folder.parent() else {
        return Err(AppError::new(
            "CORRUPT",
            "The dictionary folder is missing.",
        ));
    };
    let result = install_at(
        base,
        &prepared.meta,
        &prepared.entries,
        prepared.pack_base.as_deref(),
        prepared.wordnet_zip.as_deref(),
    );
    match result {
        Ok(()) => {
            states.remove(folder);
            Ok(true)
        }
        Err(error) => {
            states.insert(
                folder.to_path_buf(),
                PrepareState::Failed {
                    reason: error.message.clone(),
                },
            );
            Err(error)
        }
    }
}

fn prepare_failure(folder: &Path) -> Option<String> {
    let states = PREPARE_STATES.lock().unwrap_or_else(|e| e.into_inner());
    match states.get(folder) {
        Some(PrepareState::Failed { reason }) => Some(reason.clone()),
        _ => None,
    }
}

fn ensure_prepare(engine: &Engine, meta: &DictionaryMeta) -> AppResult<bool> {
    let folder = dictionaries_dir(&engine.paths.root).join(&meta.id);
    let has_source = has_rebuild_source(&folder, meta);
    let legacy = folder.join("entries.json").is_file();
    let can_migrate_legacy = legacy && (meta.kind == "wordnet" || meta.parser_version >= 2);
    if !has_source && !can_migrate_legacy {
        let message = if meta.kind == "wordnet" {
            "This Open English WordNet install has no stored source to rebuild from. Remove it, then download it again."
        } else {
            "This StarDict pack was installed by an older version of Yunus. Remove it, then add the pack again so it can be formatted."
        };
        return Err(AppError::new("PACK_NEEDS_REIMPORT", message));
    }
    let generation = {
        let mut states = PREPARE_STATES.lock().unwrap_or_else(|e| e.into_inner());
        match states.get(&folder) {
            Some(PrepareState::Running { .. }) => return Ok(true),
            Some(PrepareState::Failed { .. }) => return Ok(false),
            None => {
                let generation = NEXT_PREPARE_GENERATION.fetch_add(1, Ordering::Relaxed);
                states.insert(folder.clone(), PrepareState::Running { generation });
                generation
            }
        }
    };
    let host = engine.host.clone();
    let task_meta = meta.clone();
    let task_folder = folder.clone();
    std::thread::spawn(
        move || match prepare_and_install(&task_folder, &task_meta, generation) {
            Ok(true) => {
                host.emit("data://changed", json!({ "entity": "dictionaries" }));
            }
            Ok(false) => {}
            Err(error) => {
                let mut states = PREPARE_STATES.lock().unwrap_or_else(|e| e.into_inner());
                let still_running = matches!(
                    states.get(&task_folder),
                    Some(PrepareState::Running {
                        generation: current,
                    }) if *current == generation
                );
                if still_running {
                    states.insert(
                        task_folder,
                        PrepareState::Failed {
                            reason: error.message,
                        },
                    );
                }
            }
        },
    );
    Ok(true)
}

fn lookup(engine: &Engine, word: &str) -> AppResult<Value> {
    let trimmed = word.trim();
    let key = normalize_key(trimmed);
    if key.is_empty() {
        return Err(AppError::invalid("Type a word to look up."));
    }
    let mut senses = Vec::new();
    let mut preparing = Vec::new();
    let mut failed = Vec::new();
    for meta in installed(engine) {
        if !meta.enabled {
            continue;
        }
        let folder = dictionaries_dir(&engine.paths.root).join(&meta.id);
        if let Some(reason) = prepare_failure(&folder) {
            failed.push(PrepareFailure {
                dictionary: meta.name.clone(),
                reason,
            });
            continue;
        }
        let stale = meta.parser_version != PARSER_VERSION;
        let rebuildable =
            has_rebuild_source(&folder, &meta) || folder.join("entries.json").is_file();
        let needs_prepare =
            !index_files_exist(&folder) || (stale && (meta.kind == "stardict" || rebuildable));
        if needs_prepare {
            if ensure_prepare(engine, &meta)? {
                preparing.push(meta.name.clone());
            } else if let Some(reason) = prepare_failure(&folder) {
                failed.push(PrepareFailure {
                    dictionary: meta.name.clone(),
                    reason,
                });
            }
            continue;
        }
        let Some(found) = lookup_in_folder(&folder, &key)? else {
            continue;
        };
        for sense in found {
            let mut value = serde_json::to_value(sense)?;
            if let Some(obj) = value.as_object_mut() {
                obj.insert("dictionaryId".to_string(), json!(meta.id));
                obj.insert("dictionaryName".to_string(), json!(meta.name));
            }
            senses.push(value);
        }
    }
    Ok(json!({
        "word": trimmed,
        "found": !senses.is_empty(),
        "senses": senses,
        "preparing": preparing,
        "failed": failed,
    }))
}

// ---------------------------------------------------------------------------
// StarDict packs
// ---------------------------------------------------------------------------

fn strip_known_suffix(name: &str) -> Option<&str> {
    let lower = name.to_ascii_lowercase();
    for suffix in [
        ".idx.gz", ".dict.dz", ".syn.gz", ".ifo", ".idx", ".dict", ".syn",
    ] {
        if lower.ends_with(suffix) {
            return Some(&name[..name.len() - suffix.len()]);
        }
    }
    None
}

fn find_sibling(base: &Path, suffix: &str) -> Option<PathBuf> {
    let parent = base.parent()?;
    let stem = base.file_name()?.to_string_lossy().to_ascii_lowercase();
    let wanted = format!("{stem}{}", suffix.to_ascii_lowercase());
    for entry in std::fs::read_dir(parent).ok()? {
        let entry = entry.ok()?;
        if !entry.file_type().ok()?.is_file() {
            continue;
        }
        if entry.file_name().to_string_lossy().to_ascii_lowercase() == wanted {
            return Some(entry.path());
        }
    }
    None
}

fn read_text_encoding(bytes: &[u8], declared: Option<&str>) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return decode_utf16(&bytes[2..], true);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return decode_utf16(&bytes[2..], false);
    }
    let label = declared.unwrap_or("").to_ascii_lowercase();
    if label.contains("8859")
        || label.contains("latin")
        || label.contains("windows-1252")
        || label.contains("cp1252")
    {
        return decode_windows_1252(bytes);
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => decode_windows_1252(bytes),
    }
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> String {
    let units: Vec<u16> = bytes
        .chunks(2)
        .filter_map(|pair| {
            let pair: [u8; 2] = pair.try_into().ok()?;
            Some(if little_endian {
                u16::from_le_bytes(pair)
            } else {
                u16::from_be_bytes(pair)
            })
        })
        .collect();
    String::from_utf16_lossy(&units)
}

fn decode_windows_1252(bytes: &[u8]) -> String {
    // The printable Windows-1252 additions over Latin-1.
    const HIGH: [char; 32] = [
        '\u{20ac}', '\u{0081}', '\u{201a}', '\u{0192}', '\u{201e}', '\u{2026}', '\u{2020}',
        '\u{2021}', '\u{02c6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{008d}',
        '\u{017d}', '\u{008f}', '\u{0090}', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}',
        '\u{2022}', '\u{2013}', '\u{2014}', '\u{02dc}', '\u{2122}', '\u{0161}', '\u{203a}',
        '\u{0153}', '\u{009d}', '\u{017e}', '\u{0178}',
    ];
    bytes
        .iter()
        .map(|&b| {
            if (0x80..=0x9f).contains(&b) {
                HIGH[(b - 0x80) as usize]
            } else {
                b as char
            }
        })
        .collect()
}

fn parse_ifo(text: &str) -> HashMap<String, String> {
    let mut fields = HashMap::new();
    let mut last: Option<String> = None;
    for (index, raw) in text.lines().enumerate() {
        let line = raw.trim_end_matches('\r');
        if index == 0 && line.contains("StarDict") {
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            let key = key.trim().to_ascii_lowercase();
            fields.insert(key.clone(), value.trim().to_string());
            last = Some(key);
        } else if let Some(key) = &last {
            if !line.trim().is_empty() {
                let entry = fields.entry(key.clone()).or_default();
                if !entry.is_empty() {
                    entry.push('\n');
                }
                entry.push_str(line.trim());
            }
        }
    }
    fields
}

fn normalize_key(word: &str) -> String {
    word.replace('\u{00a0}', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

struct IdxEntry {
    word: String,
    offset: u64,
    size: usize,
}

fn parse_idx(bytes: &[u8], offset_bits: u32, declared: Option<&str>) -> AppResult<Vec<IdxEntry>> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < bytes.len() {
        let start = at;
        while at < bytes.len() && bytes[at] != 0 {
            at += 1;
        }
        if at >= bytes.len() {
            break;
        }
        let word = read_text_encoding(&bytes[start..at], declared);
        at += 1;
        let offset_len = if offset_bits == 64 { 8 } else { 4 };
        if at + offset_len + 4 > bytes.len() {
            return Err(AppError::new(
                "CORRUPT",
                "The StarDict index file ends partway through an entry.",
            ));
        }
        let offset = if offset_len == 8 {
            u64::from_be_bytes(bytes[at..at + 8].try_into().unwrap())
        } else {
            u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as u64
        };
        at += offset_len;
        let size = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        at += 4;
        if !word.trim().is_empty() {
            out.push(IdxEntry { word, offset, size });
        }
    }
    Ok(out)
}

fn parse_syn(bytes: &[u8], declared: Option<&str>) -> AppResult<Vec<(String, usize)>> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < bytes.len() {
        let start = at;
        while at < bytes.len() && bytes[at] != 0 {
            at += 1;
        }
        if at >= bytes.len() {
            break;
        }
        let word = read_text_encoding(&bytes[start..at], declared);
        at += 1;
        if at + 4 > bytes.len() {
            return Err(AppError::new(
                "CORRUPT",
                "The StarDict synonym file ends partway through an entry.",
            ));
        }
        let index = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        at += 4;
        if !word.trim().is_empty() {
            out.push((word, index));
        }
    }
    Ok(out)
}

fn stardict_fields(data: &[u8], same_type: &str, declared: Option<&str>) -> Vec<(char, String)> {
    if !same_type.is_empty() {
        let seq: Vec<char> = same_type.chars().collect();
        if seq.len() == 1 {
            let mut text = read_text_encoding(data, declared);
            while text.ends_with('\0') {
                text.pop();
            }
            return vec![(seq[0], text)];
        }
        let mut out = Vec::new();
        let mut rest = data;
        for (i, ch) in seq.iter().enumerate() {
            if i + 1 == seq.len() {
                let mut text = read_text_encoding(rest, declared);
                while text.ends_with('\0') {
                    text.pop();
                }
                out.push((*ch, text));
                break;
            }
            let Some(pos) = rest.iter().position(|&b| b == 0) else {
                out.push((*ch, read_text_encoding(rest, declared)));
                break;
            };
            out.push((*ch, read_text_encoding(&rest[..pos], declared)));
            rest = &rest[pos + 1..];
        }
        return out;
    }
    if data.is_empty() {
        return Vec::new();
    }
    let kind = data[0] as char;
    let mut rest = &data[1..];
    while rest.last() == Some(&0) {
        rest = &rest[..rest.len() - 1];
    }
    vec![(kind, read_text_encoding(rest, declared))]
}

fn decode_entity(name: &str) -> Option<char> {
    let lower = name.to_ascii_lowercase();
    if let Some(hex) = lower.strip_prefix("#x") {
        return u32::from_str_radix(hex, 16).ok().and_then(char::from_u32);
    }
    if let Some(dec) = lower.strip_prefix('#') {
        return dec.parse::<u32>().ok().and_then(char::from_u32);
    }
    Some(match lower.as_str() {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "ndash" => '\u{2013}',
        "mdash" => '\u{2014}',
        "hellip" => '\u{2026}',
        "lsquo" => '\u{2018}',
        "rsquo" => '\u{2019}',
        "ldquo" => '\u{201c}',
        "rdquo" => '\u{201d}',
        "copy" => '\u{00a9}',
        "reg" => '\u{00ae}',
        "deg" => '\u{00b0}',
        "times" => '\u{00d7}',
        _ => return None,
    })
}

fn decode_entities(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '&' {
            let limit = (i + 12).min(chars.len());
            if let Some(end) = (i + 1..limit).find(|&j| chars[j] == ';') {
                let name: String = chars[i + 1..end].iter().collect();
                if let Some(ch) = decode_entity(&name) {
                    out.push(ch);
                    i = end + 1;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

#[derive(Debug, Clone)]
enum HtmlNode {
    Text(String),
    Element {
        tag: String,
        color: Option<String>,
        children: Vec<HtmlNode>,
    },
}

const SAFE_CSS_COLOR_NAMES: &[&str] = &[
    "aliceblue",
    "antiquewhite",
    "aqua",
    "aquamarine",
    "azure",
    "beige",
    "bisque",
    "black",
    "blanchedalmond",
    "blue",
    "blueviolet",
    "brown",
    "burlywood",
    "cadetblue",
    "chartreuse",
    "chocolate",
    "coral",
    "cornflowerblue",
    "cornsilk",
    "crimson",
    "currentcolor",
    "cyan",
    "darkblue",
    "darkcyan",
    "darkgoldenrod",
    "darkgray",
    "darkgreen",
    "darkgrey",
    "darkkhaki",
    "darkmagenta",
    "darkolivegreen",
    "darkorange",
    "darkorchid",
    "darkred",
    "darksalmon",
    "darkseagreen",
    "darkslateblue",
    "darkslategray",
    "darkslategrey",
    "darkturquoise",
    "darkviolet",
    "deeppink",
    "deepskyblue",
    "dimgray",
    "dimgrey",
    "dodgerblue",
    "firebrick",
    "floralwhite",
    "forestgreen",
    "fuchsia",
    "gainsboro",
    "ghostwhite",
    "gold",
    "goldenrod",
    "gray",
    "green",
    "greenyellow",
    "grey",
    "honeydew",
    "hotpink",
    "indianred",
    "indigo",
    "ivory",
    "khaki",
    "lavender",
    "lavenderblush",
    "lawngreen",
    "lemonchiffon",
    "lightblue",
    "lightcoral",
    "lightcyan",
    "lightgoldenrodyellow",
    "lightgray",
    "lightgreen",
    "lightgrey",
    "lightpink",
    "lightsalmon",
    "lightseagreen",
    "lightskyblue",
    "lightslategray",
    "lightslategrey",
    "lightsteelblue",
    "lightyellow",
    "lime",
    "limegreen",
    "linen",
    "magenta",
    "maroon",
    "mediumaquamarine",
    "mediumblue",
    "mediumorchid",
    "mediumpurple",
    "mediumseagreen",
    "mediumslateblue",
    "mediumspringgreen",
    "mediumturquoise",
    "mediumvioletred",
    "midnightblue",
    "mintcream",
    "mistyrose",
    "moccasin",
    "navajowhite",
    "navy",
    "oldlace",
    "olive",
    "olivedrab",
    "orange",
    "orangered",
    "orchid",
    "palegoldenrod",
    "palegreen",
    "paleturquoise",
    "palevioletred",
    "papayawhip",
    "peachpuff",
    "peru",
    "pink",
    "plum",
    "powderblue",
    "purple",
    "rebeccapurple",
    "red",
    "rosybrown",
    "royalblue",
    "saddlebrown",
    "salmon",
    "sandybrown",
    "seagreen",
    "seashell",
    "sienna",
    "silver",
    "skyblue",
    "slateblue",
    "slategray",
    "slategrey",
    "snow",
    "springgreen",
    "steelblue",
    "tan",
    "teal",
    "thistle",
    "tomato",
    "transparent",
    "turquoise",
    "violet",
    "wheat",
    "white",
    "whitesmoke",
    "yellow",
    "yellowgreen",
];

fn safe_css_color(raw: &str) -> Option<String> {
    let value = raw.trim().to_ascii_lowercase();
    if let Some(hex) = value.strip_prefix('#') {
        if matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(value);
        }
        return None;
    }
    if SAFE_CSS_COLOR_NAMES.contains(&value.as_str()) {
        Some(value)
    } else {
        None
    }
}

fn parse_html_color(attrs: &str) -> Option<String> {
    let bytes = attrs.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let name = &attrs[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = "";
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let value_start = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                value = &attrs[value_start..i];
                if i < bytes.len() {
                    i += 1;
                }
            } else {
                let value_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'/' {
                    i += 1;
                }
                value = &attrs[value_start..i];
            }
        }
        if name.eq_ignore_ascii_case("c") {
            return safe_css_color(value);
        }
    }
    None
}

fn allowed_html_tag(tag: &str) -> bool {
    matches!(
        tag,
        "i" | "em"
            | "b"
            | "strong"
            | "ol"
            | "ul"
            | "li"
            | "br"
            | "p"
            | "sub"
            | "sup"
            | "blockquote"
            | "c"
            | "k"
            | "kref"
    )
}

fn find_html_tag_end(input: &str, mut i: usize) -> usize {
    let bytes = input.as_bytes();
    let mut quote = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'>' {
            return i + 1;
        }
        i += 1;
    }
    bytes.len()
}

fn skip_raw_html_element(input: &str, from: usize, tag: &str) -> usize {
    let bytes = input.as_bytes();
    let needle = tag.as_bytes();
    let mut i = from;
    while i + needle.len() + 2 <= bytes.len() {
        if bytes[i] == b'<'
            && bytes[i + 1] == b'/'
            && bytes[i + 2..i + 2 + needle.len()].eq_ignore_ascii_case(needle)
        {
            let mut j = i + 2 + needle.len();
            while j < bytes.len() && bytes[j] != b'>' {
                j += 1;
            }
            return (j + 1).min(bytes.len());
        }
        i += 1;
    }
    bytes.len()
}

type HtmlStackEntry = (String, Option<String>, Vec<HtmlNode>);

fn push_html_node(root: &mut Vec<HtmlNode>, stack: &mut [HtmlStackEntry], node: HtmlNode) {
    if let Some((_, _, children)) = stack.last_mut() {
        children.push(node);
    } else {
        root.push(node);
    }
}

fn parse_html_nodes(input: &str) -> Vec<HtmlNode> {
    let bytes = input.as_bytes();
    let mut root = Vec::new();
    let mut stack: Vec<HtmlStackEntry> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            let start = i;
            while i < bytes.len() && bytes[i] != b'<' {
                i += 1;
            }
            let text = decode_entities(&input[start..i]);
            if !text.is_empty() {
                push_html_node(&mut root, &mut stack, HtmlNode::Text(text));
            }
            continue;
        }
        if input[i..].starts_with("<!--") {
            if let Some(end) = input[i + 4..].find("-->") {
                i = i + 4 + end + 3;
            } else {
                break;
            }
            continue;
        }
        if i + 1 < bytes.len() && (bytes[i + 1] == b'!' || bytes[i + 1] == b'?') {
            if let Some(end) = input[i..].find('>') {
                i += end + 1;
            } else {
                break;
            }
            continue;
        }
        let closing = i + 1 < bytes.len() && bytes[i + 1] == b'/';
        let name_start = if closing { i + 2 } else { i + 1 };
        let mut name_end = name_start;
        while name_end < bytes.len()
            && (bytes[name_end].is_ascii_alphanumeric() || bytes[name_end] == b'-')
        {
            name_end += 1;
        }
        if name_end == name_start {
            push_html_node(&mut root, &mut stack, HtmlNode::Text("<".to_string()));
            i += 1;
            continue;
        }
        let tag = input[name_start..name_end].to_ascii_lowercase();
        let end = find_html_tag_end(input, name_end);
        let attr_end = if end > name_end && bytes[end - 1] == b'>' {
            end - 1
        } else {
            end
        };
        let attrs = &input[name_end..attr_end];
        let self_closing = attrs.trim_end().ends_with('/');
        i = end;
        if closing {
            if let Some(pos) = stack.iter().rposition(|(open, _, _)| *open == tag) {
                while stack.len() > pos {
                    let (open, color, children) = stack.pop().unwrap();
                    push_html_node(
                        &mut root,
                        &mut stack,
                        HtmlNode::Element {
                            tag: open,
                            color,
                            children,
                        },
                    );
                }
            }
            continue;
        }
        if matches!(tag.as_str(), "script" | "style") {
            i = skip_raw_html_element(input, i, &tag);
            continue;
        }
        if !allowed_html_tag(&tag) {
            continue;
        }
        let color = if tag == "c" {
            match parse_html_color(attrs) {
                Some(color) => Some(color),
                None => continue,
            }
        } else {
            None
        };
        if tag == "br" {
            push_html_node(
                &mut root,
                &mut stack,
                HtmlNode::Element {
                    tag,
                    color,
                    children: Vec::new(),
                },
            );
            continue;
        }
        if self_closing {
            push_html_node(
                &mut root,
                &mut stack,
                HtmlNode::Element {
                    tag,
                    color,
                    children: Vec::new(),
                },
            );
            continue;
        }
        stack.push((tag, color, Vec::new()));
    }
    while let Some((tag, color, children)) = stack.pop() {
        push_html_node(
            &mut root,
            &mut stack,
            HtmlNode::Element {
                tag,
                color,
                children,
            },
        );
    }
    root
}

fn escape_html_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

fn write_html_node(node: &HtmlNode, out: &mut String) {
    match node {
        HtmlNode::Text(text) => out.push_str(&escape_html_text(text)),
        HtmlNode::Element {
            tag,
            color,
            children,
        } => {
            if tag == "k" || (tag == "c" && color.is_none()) {
                for child in children {
                    write_html_node(child, out);
                }
                return;
            }
            out.push('<');
            out.push_str(tag);
            if tag == "c" {
                if let Some(color) = color {
                    out.push_str(" c=\"");
                    out.push_str(color);
                    out.push('"');
                }
            }
            out.push('>');
            for child in children {
                write_html_node(child, out);
            }
            if tag != "br" {
                out.push_str("</");
                out.push_str(tag);
                out.push('>');
            }
        }
    }
}

fn serialize_html(nodes: &[HtmlNode]) -> String {
    let mut out = String::new();
    for node in nodes {
        write_html_node(node, &mut out);
    }
    out
}

fn plain_html_into(nodes: &[HtmlNode], out: &mut String) {
    for node in nodes {
        match node {
            HtmlNode::Text(text) => out.push_str(text),
            HtmlNode::Element { tag, children, .. } => match tag.as_str() {
                "br" => out.push('\n'),
                "li" | "p" | "ol" | "ul" | "blockquote" => {
                    plain_html_into(children, out);
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                }
                _ => plain_html_into(children, out),
            },
        }
    }
}

fn html_plain_text(nodes: &[HtmlNode]) -> String {
    let mut out = String::new();
    plain_html_into(nodes, &mut out);
    out
}

fn split_inline_blocks(nodes: &[HtmlNode], out: &mut Vec<Vec<HtmlNode>>) {
    let mut current: Vec<HtmlNode> = Vec::new();
    for node in nodes {
        match node {
            HtmlNode::Element { tag, .. } if tag == "br" => {
                if !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                }
            }
            HtmlNode::Text(text) => {
                let mut parts = text.split('\n');
                if let Some(first) = parts.next() {
                    if !first.is_empty() {
                        current.push(HtmlNode::Text(first.to_string()));
                    }
                }
                for part in parts {
                    if !current.is_empty() {
                        out.push(std::mem::take(&mut current));
                    }
                    if !part.is_empty() {
                        current.push(HtmlNode::Text(part.to_string()));
                    }
                }
            }
            other => current.push(other.clone()),
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
}

fn normalize_text(text: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let mut out: Vec<&str> = Vec::new();
    for line in lines {
        if line.is_empty() && out.last().is_some_and(|last| last.is_empty()) {
            continue;
        }
        out.push(line);
    }
    out.join("\n").trim().to_string()
}

fn split_relations(text: &str) -> (String, Vec<String>, Vec<String>) {
    let mut definition = Vec::new();
    let mut synonyms = Vec::new();
    let mut antonyms = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some((label, rest)) = trimmed.split_once(':') {
            let label = label.trim().to_ascii_lowercase();
            let is_syn = matches!(label.as_str(), "syn" | "synonym" | "synonyms");
            let is_ant = matches!(label.as_str(), "ant" | "antonym" | "antonyms");
            if is_syn || is_ant {
                let target = if is_syn { &mut synonyms } else { &mut antonyms };
                for word in rest.split([',', ';']) {
                    let word = word.trim().trim_end_matches('.').trim();
                    if !word.is_empty() && word.len() <= 80 {
                        target.push(word.to_string());
                    }
                }
                continue;
            }
        }
        definition.push(trimmed);
    }
    (normalize_text(&definition.join("\n")), synonyms, antonyms)
}

fn parse_pos_heading(line: &str) -> Option<String> {
    let trimmed = line.trim().trim_matches('=').trim();
    let trimmed = trimmed.trim_start_matches(|c: char| !c.is_alphanumeric());
    let trimmed = trimmed
        .strip_suffix(':')
        .unwrap_or(trimmed)
        .trim_end_matches('.')
        .trim();
    let lower = trimmed
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    let pos = match lower.as_str() {
        "noun" | "n" => "noun",
        "verb" | "v" => "verb",
        "adjective" | "adj" => "adjective",
        "adverb" | "adv" => "adverb",
        "pronoun" | "pron" => "pronoun",
        "preposition" | "prep" => "preposition",
        "conjunction" | "conj" => "conjunction",
        "interjection" | "interj" => "interjection",
        "determiner" | "det" => "determiner",
        "numeral" | "num" => "numeral",
        "article" => "article",
        "particle" => "particle",
        "symbol" => "symbol",
        "name" | "proper noun" | "proper-noun" => "proper noun",
        "phrase" => "phrase",
        "prefix" => "prefix",
        "suffix" => "suffix",
        "abbreviation" | "abbrev" => "abbreviation",
        "acronym" => "acronym",
        "initialism" => "initialism",
        "contraction" => "contraction",
        "auxiliary verb" | "aux verb" => "auxiliary verb",
        "modal verb" => "modal verb",
        "phrasal verb" => "phrasal verb",
        _ => return None,
    };
    Some(pos.to_string())
}

fn split_pos_heading(line: &str) -> Option<(String, Option<String>)> {
    if let Some((head, rest)) = line.split_once(':') {
        if let Some(pos) = parse_pos_heading(head) {
            let rest = rest.trim();
            return Some((pos, (!rest.is_empty()).then(|| rest.to_string())));
        }
    }
    parse_pos_heading(line).map(|pos| (pos, None))
}

fn strip_sense_marker(line: &str) -> &str {
    let trimmed = line.trim();
    for prefix in ["* ", "- ", "• ", "· "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return rest.trim();
        }
    }
    if let Some(after_open) = trimmed.strip_prefix('(') {
        let digits = after_open
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .count();
        if digits > 0 {
            let tail = &after_open[digits..];
            if let Some(after) = tail.strip_prefix(')') {
                if after.is_empty() || after.starts_with(char::is_whitespace) {
                    return after.trim();
                }
            }
        }
    }
    let digits = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 && digits <= 3 {
        let tail = &trimmed[digits..];
        if let Some(after) = tail.strip_prefix('.').or_else(|| tail.strip_prefix(')')) {
            if after.is_empty() || after.starts_with(char::is_whitespace) {
                return after.trim();
            }
        }
    }
    trimmed
}

struct ParsedStarSense {
    part_of_speech: Option<String>,
    definition: String,
    html: String,
    from_blockquote: bool,
    list_kind: Option<String>,
}

fn push_stardict_item(
    nodes: Vec<HtmlNode>,
    pos: &mut Option<String>,
    senses: &mut Vec<ParsedStarSense>,
    synonyms: &mut Vec<String>,
    antonyms: &mut Vec<String>,
    from_blockquote: bool,
    list_kind: Option<&str>,
) {
    let plain_raw = html_plain_text(&nodes);
    let plain_trimmed = plain_raw.trim();
    if plain_trimmed.is_empty() {
        return;
    }
    let html_raw = serialize_html(&nodes);
    let (definition, syn, ant) = split_relations(plain_trimmed);
    if definition.is_empty() && (!syn.is_empty() || !ant.is_empty()) {
        for word in syn {
            if !synonyms.contains(&word) {
                synonyms.push(word);
            }
        }
        for word in ant {
            if !antonyms.contains(&word) {
                antonyms.push(word);
            }
        }
        return;
    }
    let only_text = nodes.iter().all(|node| matches!(node, HtmlNode::Text(_)));
    if !plain_trimmed.contains('\n') {
        if let Some((heading, rest)) = split_pos_heading(plain_trimmed) {
            *pos = Some(heading);
            if let Some(rest) = rest {
                let text = strip_sense_marker(&rest);
                if !text.is_empty() {
                    let html = if only_text {
                        escape_html_text(text)
                    } else {
                        html_raw
                    };
                    senses.push(ParsedStarSense {
                        part_of_speech: pos.clone(),
                        definition: normalize_text(text),
                        html,
                        from_blockquote,
                        list_kind: list_kind.map(str::to_string),
                    });
                }
            }
            return;
        }
    }
    let mut plain = plain_trimmed.to_string();
    let mut html = html_raw;
    if only_text {
        let stripped = strip_sense_marker(&plain);
        if stripped != plain {
            plain = stripped.to_string();
            html = escape_html_text(&plain);
        }
    }
    if plain.is_empty() {
        return;
    }
    senses.push(ParsedStarSense {
        part_of_speech: pos.clone(),
        definition: normalize_text(&plain),
        html,
        from_blockquote,
        list_kind: list_kind.map(str::to_string),
    });
}

fn process_inline_stardict_nodes(
    nodes: Vec<HtmlNode>,
    pos: &mut Option<String>,
    senses: &mut Vec<ParsedStarSense>,
    synonyms: &mut Vec<String>,
    antonyms: &mut Vec<String>,
) {
    let mut blocks = Vec::new();
    split_inline_blocks(&nodes, &mut blocks);
    for block in blocks {
        push_stardict_item(block, pos, senses, synonyms, antonyms, false, None);
    }
}

fn collect_stardict_senses(
    fields: Vec<String>,
    headword: &str,
) -> (Vec<ParsedStarSense>, Vec<String>, Vec<String>) {
    let mut root = Vec::new();
    for (index, field) in fields.iter().enumerate() {
        if index > 0 {
            root.push(HtmlNode::Element {
                tag: "br".to_string(),
                color: None,
                children: Vec::new(),
            });
        }
        root.extend(parse_html_nodes(field));
    }
    let headword_key = normalize_key(headword.trim());
    let mut pos: Option<String> = None;
    let mut senses = Vec::new();
    let mut synonyms = Vec::new();
    let mut antonyms = Vec::new();
    let mut inline_nodes = Vec::new();
    for node in root {
        if let HtmlNode::Element { tag, children, .. } = &node {
            if tag == "k"
                && !headword_key.is_empty()
                && normalize_key(html_plain_text(children).trim()) == headword_key
            {
                continue;
            }
        }
        let is_list = matches!(&node, HtmlNode::Element { tag, .. } if tag == "ol" || tag == "ul");
        let is_block = matches!(&node, HtmlNode::Element { tag, .. } if tag == "p" || tag == "li" || tag == "blockquote");
        if is_list || is_block {
            if !inline_nodes.is_empty() {
                process_inline_stardict_nodes(
                    std::mem::take(&mut inline_nodes),
                    &mut pos,
                    &mut senses,
                    &mut synonyms,
                    &mut antonyms,
                );
            }
            match node {
                HtmlNode::Element { tag, children, .. } if tag == "ol" || tag == "ul" => {
                    let list_kind = if tag == "ul" { "unordered" } else { "ordered" };
                    for child in children {
                        match child {
                            HtmlNode::Element { tag, children, .. } if tag == "li" => {
                                push_stardict_item(
                                    children,
                                    &mut pos,
                                    &mut senses,
                                    &mut synonyms,
                                    &mut antonyms,
                                    false,
                                    Some(list_kind),
                                )
                            }
                            HtmlNode::Text(text) if text.trim().is_empty() => {}
                            other => push_stardict_item(
                                vec![other],
                                &mut pos,
                                &mut senses,
                                &mut synonyms,
                                &mut antonyms,
                                false,
                                Some(list_kind),
                            ),
                        }
                    }
                }
                HtmlNode::Element { tag, children, .. } => {
                    let from_blockquote = tag == "blockquote";
                    push_stardict_item(
                        children,
                        &mut pos,
                        &mut senses,
                        &mut synonyms,
                        &mut antonyms,
                        from_blockquote,
                        None,
                    )
                }
                HtmlNode::Text(_) => {}
            }
        } else {
            inline_nodes.push(node);
        }
    }
    if !inline_nodes.is_empty() {
        process_inline_stardict_nodes(
            inline_nodes,
            &mut pos,
            &mut senses,
            &mut synonyms,
            &mut antonyms,
        );
    }
    (senses, synonyms, antonyms)
}

fn stardict_senses(
    data: &[u8],
    same_type: &str,
    declared: Option<&str>,
    headword: &str,
) -> Vec<Sense> {
    let fields = stardict_fields(data, same_type, declared);
    let mut texts = Vec::new();
    for (kind, value) in fields {
        if !matches!(kind, 'm' | 'l' | 'g' | 'h' | 'x' | 'y' | 'k') {
            continue;
        }
        if !value.trim().is_empty() {
            texts.push(value);
        }
    }
    if texts.is_empty() {
        return Vec::new();
    }
    let (parsed, synonyms, antonyms) = collect_stardict_senses(texts, headword);
    let mut senses: Vec<Sense> = parsed
        .into_iter()
        .map(|parsed| Sense {
            part_of_speech: parsed.part_of_speech,
            definition: parsed.definition,
            definition_html: Some(parsed.html),
            from_blockquote: parsed.from_blockquote,
            list_kind: parsed.list_kind,
            examples: Vec::new(),
            synonyms: synonyms.clone(),
            antonyms: antonyms.clone(),
        })
        .collect();
    if senses.is_empty() && (!synonyms.is_empty() || !antonyms.is_empty()) {
        senses.push(Sense {
            part_of_speech: None,
            definition: String::new(),
            definition_html: None,
            from_blockquote: false,
            list_kind: None,
            examples: Vec::new(),
            synonyms,
            antonyms,
        });
    }
    senses
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArchiveKind {
    Gzip,
    Bzip2,
}

fn archive_kind_from_extension(path: &Path) -> Option<ArchiveKind> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        Some(ArchiveKind::Gzip)
    } else if name.ends_with(".tar.bz2") || name.ends_with(".tbz2") {
        Some(ArchiveKind::Bzip2)
    } else {
        None
    }
}

fn archive_kind_by_content(path: &Path) -> Option<ArchiveKind> {
    let mut file = std::fs::File::open(path).ok()?;
    let mut magic = [0u8; 3];
    let mut read = 0usize;
    while read < magic.len() {
        let count = file.read(&mut magic[read..]).ok()?;
        if count == 0 {
            break;
        }
        read += count;
    }
    if read >= 2 && magic[0] == 0x1f && magic[1] == 0x8b {
        Some(ArchiveKind::Gzip)
    } else if read >= 3 && &magic == b"BZh" {
        Some(ArchiveKind::Bzip2)
    } else {
        None
    }
}

fn archive_kind(path: &Path) -> Option<ArchiveKind> {
    archive_kind_from_extension(path).or_else(|| archive_kind_by_content(path))
}

fn is_stardict_archive(path: &Path) -> bool {
    archive_kind_from_extension(path).is_some()
        || (path.is_file() && archive_kind_by_content(path).is_some())
}

fn archive_error(message: impl Into<String>) -> AppError {
    AppError::new("CORRUPT", message)
}

fn read_tar_block<R: Read>(reader: &mut R, block: &mut [u8; 512]) -> std::io::Result<bool> {
    let mut filled = 0usize;
    while filled < block.len() {
        let read = reader.read(&mut block[filled..])?;
        if read == 0 {
            if filled == 0 {
                return Ok(false);
            }
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "The archive ends partway through a file header.",
            ));
        }
        filled += read;
    }
    Ok(true)
}

fn tar_field(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

fn parse_tar_size(field: &[u8]) -> AppResult<u64> {
    if field.first().is_some_and(|b| b & 0x80 != 0) {
        let mut size = 0u64;
        for &byte in &field[1..] {
            size = size
                .checked_mul(256)
                .and_then(|value| value.checked_add(byte as u64))
                .ok_or_else(|| {
                    archive_error("The StarDict archive has a file that is too large.")
                })?;
        }
        return Ok(size);
    }
    let text = String::from_utf8_lossy(field);
    let trimmed = text.trim_matches(|c: char| c == '\0' || c == ' ');
    if trimmed.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(trimmed, 8)
        .map_err(|_| archive_error("The StarDict archive is damaged: a file size is not valid."))
}

fn parse_pax_path(bytes: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(bytes);
    for line in text.split('\n') {
        let line = line.trim_end_matches('\r');
        let record = line.split_once(' ').map(|(_, rest)| rest).unwrap_or(line);
        if let Some(path) = record.strip_prefix("path=") {
            return Some(path.to_string());
        }
    }
    None
}

fn skip_tar_padding<R: Read>(reader: &mut R, size: u64) -> AppResult<()> {
    let padding = ((512 - (size % 512)) % 512) as usize;
    if padding == 0 {
        return Ok(());
    }
    let mut rest = [0u8; 512];
    reader
        .read_exact(&mut rest[..padding])
        .map_err(|e| archive_error(format!("The StarDict archive is damaged: {e}")))?;
    Ok(())
}

fn skip_tar_data<R: Read>(reader: &mut R, size: u64) -> AppResult<()> {
    std::io::copy(&mut reader.take(size), &mut std::io::sink())
        .map_err(|e| archive_error(format!("The StarDict archive is damaged: {e}")))?;
    skip_tar_padding(reader, size)
}

fn copy_tar_data<R: Read>(reader: &mut R, size: u64, out: &mut std::fs::File) -> AppResult<()> {
    use std::io::Write;
    let mut rest = size;
    let mut buffer = [0u8; 64 * 1024];
    while rest > 0 {
        let want = rest.min(buffer.len() as u64) as usize;
        reader
            .read_exact(&mut buffer[..want])
            .map_err(|e| archive_error(format!("The StarDict archive is damaged: {e}")))?;
        out.write_all(&buffer[..want])
            .map_err(|e| archive_error(format!("The archive could not be extracted: {e}")))?;
        rest -= want as u64;
    }
    skip_tar_padding(reader, size)
}

fn read_small_tar_entry<R: Read>(reader: &mut R, size: u64) -> AppResult<Vec<u8>> {
    if size > 1024 * 1024 {
        return Err(archive_error(
            "The StarDict archive has an unusually large file header.",
        ));
    }
    let mut data = vec![0u8; size as usize];
    reader
        .read_exact(&mut data)
        .map_err(|e| archive_error(format!("The StarDict archive is damaged: {e}")))?;
    skip_tar_padding(reader, size)?;
    Ok(data)
}

fn sanitize_archive_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return None;
    }
    let mut parts = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part == "__MACOSX" || part.contains(':') || part.len() > 255 {
            return None;
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return None;
    }
    let mut path = PathBuf::new();
    for part in parts {
        path.push(part);
    }
    Some(path)
}

fn open_archive(input: &Path) -> AppResult<std::fs::File> {
    let file = std::fs::File::open(input)
        .map_err(|e| AppError::new("CORRUPT", format!("Could not open the archive: {e}")))?;
    if file.metadata()?.len() > MAX_ARCHIVE_BYTES {
        return Err(AppError::new(
            "TOO_LARGE",
            "The archive is larger than Yunus can read.",
        ));
    }
    Ok(file)
}

fn extract_tar_gz(input: &Path, dest: &Path) -> AppResult<()> {
    let reader = GzDecoder::new(std::io::BufReader::new(open_archive(input)?));
    extract_tar_stream(reader, dest, "gzip")
}

fn extract_tar_bz2(input: &Path, dest: &Path) -> AppResult<()> {
    let reader = bzip2::read::BzDecoder::new(std::io::BufReader::new(open_archive(input)?));
    extract_tar_stream(reader, dest, "bzip2")
}

fn extract_tar_stream<R: Read>(mut reader: R, dest: &Path, kind: &str) -> AppResult<()> {
    let mut header = [0u8; 512];
    let mut long_name: Option<String> = None;
    let mut pax_path: Option<String> = None;
    let mut entries = 0usize;
    let mut total = 0u64;
    loop {
        let has_block = read_tar_block(&mut reader, &mut header).map_err(|e| {
            archive_error(format!(
                "The archive could not be read as a {kind} tar file: {e}"
            ))
        })?;
        if !has_block || header.iter().all(|&b| b == 0) {
            break;
        }
        entries += 1;
        if entries > MAX_ARCHIVE_ENTRIES {
            return Err(AppError::new(
                "TOO_LARGE",
                "The archive has too many files to use as a dictionary pack.",
            ));
        }
        let typeflag = header[156] as char;
        let size = parse_tar_size(&header[124..136])?;
        total = total.saturating_add(size);
        if total > MAX_EXTRACTED_BYTES {
            return Err(AppError::new(
                "TOO_LARGE",
                "The archive expands to more data than Yunus can hold.",
            ));
        }
        if typeflag == 'L' || typeflag == 'x' {
            let data = read_small_tar_entry(&mut reader, size)?;
            if typeflag == 'L' {
                long_name = Some(tar_field(&data));
            } else if let Some(path) = parse_pax_path(&data) {
                pax_path = Some(path);
            }
            continue;
        }
        if typeflag == 'g' {
            skip_tar_data(&mut reader, size)?;
            continue;
        }
        let name = tar_field(&header[0..100]);
        let prefix = if &header[257..262] == b"ustar" {
            tar_field(&header[345..500])
        } else {
            String::new()
        };
        let raw = long_name
            .take()
            .or_else(|| pax_path.take())
            .unwrap_or_else(|| {
                if prefix.is_empty() {
                    name
                } else {
                    format!("{prefix}/{name}")
                }
            });
        let safe = sanitize_archive_path(&raw);
        if let Some(relative) = safe {
            if typeflag == '5' {
                std::fs::create_dir_all(dest.join(&relative)).map_err(|e| {
                    archive_error(format!("The archive could not be extracted: {e}"))
                })?;
            } else if typeflag == '0' || typeflag == '\0' {
                if size > MAX_PACK_BYTES as u64 {
                    return Err(AppError::new(
                        "TOO_LARGE",
                        "The archive contains a dictionary file that is too large for Yunus to read.",
                    ));
                }
                let target = dest.join(&relative);
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        archive_error(format!("The archive could not be extracted: {e}"))
                    })?;
                }
                let mut out = std::fs::File::create(&target).map_err(|e| {
                    archive_error(format!("The archive could not be extracted: {e}"))
                })?;
                copy_tar_data(&mut reader, size, &mut out)?;
                continue;
            }
        }
        skip_tar_data(&mut reader, size)?;
    }
    Ok(())
}

fn collect_ifo_files(dir: &Path, found: &mut Vec<PathBuf>) -> AppResult<()> {
    let entries = std::fs::read_dir(dir)
        .map_err(|e| archive_error(format!("The archive could not be read: {e}")))?;
    for entry in entries {
        let entry =
            entry.map_err(|e| archive_error(format!("The archive could not be read: {e}")))?;
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|e| archive_error(format!("The archive could not be read: {e}")))?;
        if file_type.is_dir() {
            collect_ifo_files(&path, found)?;
        } else if file_type.is_file()
            && path
                .extension()
                .is_some_and(|ext| ext.to_string_lossy().eq_ignore_ascii_case("ifo"))
        {
            found.push(path);
        }
    }
    Ok(())
}

fn has_pack_files(ifo: &Path) -> bool {
    let Some(name) = ifo.file_name().map(|n| n.to_string_lossy().to_string()) else {
        return false;
    };
    let Some(base_name) = strip_known_suffix(&name) else {
        return false;
    };
    if base_name.trim().is_empty() {
        return false;
    }
    let base = ifo
        .parent()
        .map(|parent| parent.join(base_name))
        .unwrap_or_default();
    let has_idx = find_sibling(&base, ".idx").is_some() || find_sibling(&base, ".idx.gz").is_some();
    let has_dict =
        find_sibling(&base, ".dict").is_some() || find_sibling(&base, ".dict.dz").is_some();
    has_idx && has_dict
}

fn find_extracted_pack(root: &Path) -> AppResult<PathBuf> {
    let mut ifos = Vec::new();
    collect_ifo_files(root, &mut ifos)?;
    ifos.sort();
    let mut complete: Vec<PathBuf> = ifos
        .iter()
        .filter(|path| has_pack_files(path))
        .cloned()
        .collect();
    if complete.len() > 1 {
        return Err(archive_error(
            "The archive contains more than one StarDict pack. Remove the extra pack and try again.",
        ));
    }
    if let Some(pack) = complete.pop() {
        return Ok(pack);
    }
    if let Some(first) = ifos.into_iter().next() {
        return Ok(first);
    }
    Err(archive_error(
        "The archive does not contain a StarDict pack. It needs a .ifo file with matching .idx and .dict files.",
    ))
}

fn import_stardict_archive(engine: &Engine, input: &Path) -> AppResult<DictionaryMeta> {
    if !input.is_file() {
        return Err(AppError::invalid(
            "Choose a StarDict .tar.gz, .tgz, .tar.bz2 or .tbz2 archive.",
        ));
    }
    let kind = archive_kind(input).ok_or_else(|| {
        AppError::invalid("Choose a StarDict .tar.gz, .tgz, .tar.bz2 or .tbz2 archive.")
    })?;
    let base = dictionaries_dir(&engine.paths.root);
    std::fs::create_dir_all(&base)?;
    let stage = base.join(format!(".extract-{}", crate::db::new_id()));
    std::fs::create_dir_all(&stage)?;
    let result = (|| -> AppResult<DictionaryMeta> {
        match kind {
            ArchiveKind::Gzip => extract_tar_gz(input, &stage)?,
            ArchiveKind::Bzip2 => extract_tar_bz2(input, &stage)?,
        }
        let ifo = find_extracted_pack(&stage)?;
        import_stardict_files(engine, &ifo)
    })();
    let _ = std::fs::remove_dir_all(&stage);
    result
}

fn pack_license(base: &Path, ifo: &HashMap<String, String>) -> String {
    let mut parts = Vec::new();
    if let Some(text) = ifo.get("license").or_else(|| ifo.get("copyright")) {
        if !text.trim().is_empty() {
            parts.push(text.trim().to_string());
        }
    }
    for suffix in [".license", ".txt", ".license.txt"] {
        let Some(candidate) = find_sibling(base, suffix) else {
            continue;
        };
        if let Ok(bytes) = read_file(&candidate, 128 * 1024) {
            let text = read_text_encoding(&bytes, None);
            if !text.trim().is_empty() {
                parts.push(text.trim().to_string());
                break;
            }
        }
    }
    if parts.is_empty() {
        "No license text was included in this pack.".to_string()
    } else {
        parts.join("\n\n")
    }
}

fn import_stardict(engine: &Engine, input: &Path) -> AppResult<DictionaryMeta> {
    if is_stardict_archive(input) {
        return import_stardict_archive(engine, input);
    }
    import_stardict_files(engine, input)
}

struct ParsedStarDict {
    book_name: String,
    source: String,
    license: String,
    description: String,
    website: String,
    author: String,
    entries: SenseMap,
}

fn import_stardict_files(engine: &Engine, input: &Path) -> AppResult<DictionaryMeta> {
    let name = input
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid("Choose a StarDict pack file."))?;
    let base_name = strip_known_suffix(&name)
        .ok_or_else(|| AppError::invalid("Choose a StarDict .ifo file from the pack."))?;
    if base_name.trim().is_empty() {
        return Err(AppError::invalid(
            "Choose a StarDict .ifo file from the pack.",
        ));
    }
    let parent = input
        .parent()
        .ok_or_else(|| AppError::invalid("Choose a StarDict pack file."))?;
    let base = parent.join(base_name);
    let parsed = parse_stardict_at(&base, base_name)?;
    let existing = installed(engine)
        .into_iter()
        .find(|m| m.kind == "stardict" && m.name == parsed.book_name);
    let enabled = existing.as_ref().map(|m| m.enabled).unwrap_or(true);
    let id = existing
        .map(|m| m.id)
        .unwrap_or_else(|| format!("stardict-{}", crate::db::new_id()));
    let meta = DictionaryMeta {
        id,
        name: parsed.book_name,
        kind: "stardict".to_string(),
        source: parsed.source,
        license: parsed.license,
        description: parsed.description,
        website: parsed.website,
        author: parsed.author,
        entry_count: parsed.entries.len(),
        installed_at: crate::db::now(),
        parser_version: PARSER_VERSION,
        enabled,
    };
    install(engine, &meta, &parsed.entries, Some(&base))?;
    clear_prepare_state(engine, &meta.id);
    Ok(meta)
}

fn parse_stardict_at(base: &Path, base_name: &str) -> AppResult<ParsedStarDict> {
    let ifo_path = find_sibling(base, ".ifo").ok_or_else(|| {
        AppError::new(
            "CORRUPT",
            "The StarDict pack has no .ifo file beside the file you chose.",
        )
    })?;
    let ifo_bytes = std::fs::read(&ifo_path).map_err(|_| {
        AppError::new(
            "CORRUPT",
            "The StarDict pack has no .ifo file beside the file you chose.",
        )
    })?;
    let ifo = parse_ifo(&read_text_encoding(&ifo_bytes, None));
    let declared = ifo
        .get("encoding")
        .or_else(|| ifo.get("charset"))
        .map(String::as_str);

    let idx_path_gz = find_sibling(base, ".idx.gz");
    let idx_path = find_sibling(base, ".idx");
    let idx_bytes = if let Some(path) = idx_path_gz {
        gunzip(&read_file(&path, MAX_PACK_BYTES)?, MAX_PACK_BYTES)?
    } else if let Some(path) = idx_path {
        read_file(&path, MAX_PACK_BYTES)?
    } else {
        return Err(AppError::new(
            "CORRUPT",
            "The StarDict pack has no .idx or .idx.gz file.",
        ));
    };
    let offset_bits = ifo
        .get("idxoffsetbits")
        .and_then(|value| value.trim().parse::<u32>().ok())
        .unwrap_or(32);
    if offset_bits != 32 && offset_bits != 64 {
        return Err(AppError::new(
            "CORRUPT",
            "The StarDict pack uses an unsupported index offset size.",
        ));
    }
    let idx = parse_idx(&idx_bytes, offset_bits, declared)?;
    if idx.is_empty() {
        return Err(AppError::new(
            "CORRUPT",
            "The StarDict pack has no words in its index.",
        ));
    }

    let dict_path_dz = find_sibling(base, ".dict.dz");
    let dict_path = find_sibling(base, ".dict");
    let dict_bytes = if let Some(path) = dict_path_dz {
        gunzip(&read_file(&path, MAX_PACK_BYTES)?, MAX_PACK_BYTES)?
    } else if let Some(path) = dict_path {
        read_file(&path, MAX_PACK_BYTES)?
    } else {
        return Err(AppError::new(
            "CORRUPT",
            "The StarDict pack has no .dict or .dict.dz file.",
        ));
    };

    let syn_path = find_sibling(base, ".syn");
    let syn_path_gz = find_sibling(base, ".syn.gz");
    let syn = if let Some(path) = syn_path_gz {
        parse_syn(
            &gunzip(&read_file(&path, MAX_PACK_BYTES)?, MAX_PACK_BYTES)?,
            declared,
        )?
    } else if let Some(path) = syn_path {
        parse_syn(&read_file(&path, MAX_PACK_BYTES)?, declared)?
    } else {
        Vec::new()
    };

    let same_type = ifo
        .get("sametypesequence")
        .map(String::as_str)
        .unwrap_or("")
        .trim();
    let mut entries: SenseMap = BTreeMap::new();
    let mut per_entry: Vec<Vec<Sense>> = Vec::with_capacity(idx.len());
    for item in &idx {
        let start = item.offset as usize;
        let end = start.saturating_add(item.size);
        let senses = if end <= dict_bytes.len() && start <= end {
            stardict_senses(&dict_bytes[start..end], same_type, declared, &item.word)
        } else {
            Vec::new()
        };
        let key = normalize_key(&item.word);
        if !key.is_empty() {
            entries.entry(key).or_default().extend(senses.clone());
        }
        per_entry.push(senses);
    }
    for (word, index) in syn {
        let key = normalize_key(&word);
        if key.is_empty() {
            continue;
        }
        if let Some(senses) = per_entry.get(index).filter(|list| !list.is_empty()) {
            entries.entry(key).or_default().extend(senses.clone());
        }
    }
    // Remove duplicates caused by repeated headwords or synonyms in the pack.
    for senses in entries.values_mut() {
        let mut seen = std::collections::HashSet::new();
        senses.retain(|sense| {
            seen.insert((
                sense.part_of_speech.clone(),
                sense.definition.clone(),
                sense.synonyms.clone(),
                sense.antonyms.clone(),
            ))
        });
    }
    if entries.is_empty() {
        return Err(AppError::new(
            "CORRUPT",
            "No definitions could be read from this StarDict pack.",
        ));
    }

    let book_name = ifo
        .get("bookname")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| base_name.to_string());
    let author = ifo
        .get("author")
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let website = ifo
        .get("website")
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let description = ifo
        .get("description")
        .map(|s| s.trim().replace("\\n", "\n"))
        .unwrap_or_default();
    let source = match (author.is_empty(), website.is_empty()) {
        (false, false) => format!("{author} ({website})"),
        (false, true) => author.clone(),
        (true, false) => website.clone(),
        (true, true) => format!("StarDict pack: {base_name}"),
    };
    Ok(ParsedStarDict {
        book_name,
        source,
        license: pack_license(base, &ifo),
        description,
        website,
        author,
        entries,
    })
}

fn stored_pack_base(folder: &Path) -> Option<(PathBuf, String)> {
    let pack = folder.join("pack");
    let entries = std::fs::read_dir(&pack).ok()?;
    for entry in entries.filter_map(Result::ok) {
        if !entry.file_type().ok()?.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if !lower.ends_with(".ifo") {
            continue;
        }
        let base_name = &name[..name.len() - 4];
        return Some((pack.join(base_name), base_name.to_string()));
    }
    None
}

// ---------------------------------------------------------------------------
// Open English WordNet
// ---------------------------------------------------------------------------

fn expected_wordnet_checksum(base_url: &str) -> Option<&'static str> {
    if base_url == WORDNET_URL {
        Some(WORDNET_ZIP_SHA256)
    } else {
        None
    }
}

async fn fetch_checksum(client: &reqwest::Client, base_url: &str) -> AppResult<String> {
    let response = client
        .get(format!("{base_url}.sha256"))
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| {
            AppError::new(
                "CHECKSUM_UNAVAILABLE",
                "Could not get the checksum for Open English WordNet. Nothing was installed. Check your internet connection and try again.",
            )
        })?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "CHECKSUM_UNAVAILABLE",
            format!(
                "The checksum for Open English WordNet could not be downloaded (HTTP {}). Nothing was installed.",
                response.status().as_u16()
            ),
        ));
    }
    let text = response.text().await.map_err(|_| {
        AppError::new(
            "CHECKSUM_UNAVAILABLE",
            "Could not read the checksum for Open English WordNet. Nothing was installed.",
        )
    })?;
    let token = text.split_whitespace().next().unwrap_or("");
    if token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(token.to_ascii_lowercase())
    } else {
        Err(AppError::new(
            "CHECKSUM_UNAVAILABLE",
            "The checksum for Open English WordNet is not valid. Nothing was installed.",
        ))
    }
}

async fn download_wordnet_async(engine: &Engine, base_url: &str) -> AppResult<DictionaryMeta> {
    let mut builder = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(5));
    if base_url.contains("127.0.0.1") || base_url.contains("localhost") || crate::paths::is_e2e() {
        builder = builder.no_proxy();
    }
    let client = builder.build().map_err(|e| {
        AppError::new(
            "DOWNLOAD_FAILED",
            format!("Could not start the download: {e}"),
        )
    })?;
    engine.host.emit(
        "dictionaries://progress",
        json!({ "phase": "downloading", "received": 0, "total": null }),
    );
    let response = client
        .get(base_url)
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|_| {
            AppError::new(
                "OFFLINE",
                "Could not reach en-word.net. Check your internet connection and try again.",
            )
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::new(
            "DOWNLOAD_FAILED",
            format!("en-word.net answered with HTTP {}.", status.as_u16()),
        ));
    }
    let total = response.content_length();
    let mut bytes = Vec::with_capacity(total.unwrap_or(0).min(MAX_DOWNLOAD_BYTES as u64) as usize);
    let mut stream = response.bytes_stream();
    let mut last_emit = 0usize;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| {
            AppError::new(
                "DOWNLOAD_FAILED",
                "The download stopped before it finished. Check your internet connection and try again.",
            )
        })?;
        bytes.extend_from_slice(&chunk);
        if bytes.len() > MAX_DOWNLOAD_BYTES {
            return Err(AppError::new(
                "DOWNLOAD_FAILED",
                "The downloaded file is larger than Yunus can read.",
            ));
        }
        if bytes.len() - last_emit >= 256 * 1024 {
            last_emit = bytes.len();
            engine.host.emit(
                "dictionaries://progress",
                json!({ "phase": "downloading", "received": bytes.len(), "total": total }),
            );
        }
    }
    engine.host.emit(
        "dictionaries://progress",
        json!({ "phase": "downloading", "received": bytes.len(), "total": total.or(Some(bytes.len() as u64)) }),
    );

    let expected = match expected_wordnet_checksum(base_url) {
        Some(expected) => expected.to_string(),
        None => fetch_checksum(&client, base_url).await?,
    };
    engine.host.emit(
        "dictionaries://progress",
        json!({ "phase": "verifying", "received": bytes.len(), "total": total }),
    );
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let actual = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if actual != expected {
        return Err(AppError::new(
            "CHECKSUM_MISMATCH",
            "The downloaded file did not match the expected checksum for Open English WordNet, so it was not installed.",
        ));
    }

    engine.host.emit(
        "dictionaries://progress",
        json!({ "phase": "parsing", "received": bytes.len(), "total": total }),
    );
    let entries = parse_wordnet_zip(&bytes)?;
    let meta = DictionaryMeta {
        id: WORDNET_ID.to_string(),
        name: WORDNET_NAME.to_string(),
        kind: "wordnet".to_string(),
        source: WORDNET_SOURCE.to_string(),
        license: WORDNET_LICENSE.to_string(),
        description: "Definitions, synonyms and antonyms for English words.".to_string(),
        website: "https://en-word.net/".to_string(),
        author: "Open English WordNet Community".to_string(),
        entry_count: entries.len(),
        installed_at: crate::db::now(),
        parser_version: PARSER_VERSION,
        enabled: true,
    };
    install_at(
        &dictionaries_dir(&engine.paths.root),
        &meta,
        &entries,
        None,
        Some(&bytes),
    )?;
    clear_prepare_state(engine, &meta.id);
    engine.host.emit(
        "dictionaries://progress",
        json!({ "phase": "done", "received": bytes.len(), "total": total }),
    );
    Ok(meta)
}

struct WordNetDownloadGuard(String);

impl Drop for WordNetDownloadGuard {
    fn drop(&mut self) {
        WORDNET_DOWNLOADS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.0);
    }
}

fn begin_wordnet_download(base_url: &str) -> AppResult<WordNetDownloadGuard> {
    let mut active = WORDNET_DOWNLOADS.lock().unwrap_or_else(|e| e.into_inner());
    if !active.insert(base_url.to_string()) {
        return Err(AppError::new(
            "DOWNLOAD_IN_PROGRESS",
            "Open English WordNet is already downloading. Wait for it to finish.",
        ));
    }
    Ok(WordNetDownloadGuard(base_url.to_string()))
}

fn download_wordnet_from(engine: &Engine, base_url: &str) -> AppResult<DictionaryMeta> {
    let _guard = begin_wordnet_download(base_url)?;
    tauri::async_runtime::block_on(download_wordnet_async(engine, base_url))
}

struct RawSynset {
    pos: char,
    offset: u64,
    words: Vec<String>,
    pointers: Vec<WordNetPointer>,
    definition: String,
    examples: Vec<String>,
}

struct WordNetPointer {
    symbol: String,
    target_offset: u64,
    target_pos: char,
    source_word: usize,
    target_word: usize,
}

fn norm_pos(pos: char) -> char {
    if pos == 's' {
        'a'
    } else {
        pos
    }
}

fn pos_name(pos: char) -> &'static str {
    match norm_pos(pos) {
        'n' => "noun",
        'v' => "verb",
        'a' => "adjective",
        'r' => "adverb",
        _ => "other",
    }
}

fn clean_lemma(raw: &str) -> String {
    let word = raw
        .trim_end_matches("(a)")
        .trim_end_matches("(p)")
        .trim_end_matches("(ip)")
        .replace('_', " ");
    word.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn split_gloss(gloss: &str) -> (String, Vec<String>) {
    let mut definition = String::new();
    let mut examples = Vec::new();
    let mut current = String::new();
    let mut in_quote = false;
    for ch in gloss.chars() {
        if ch == '"' {
            if in_quote {
                let example = current.trim().to_string();
                if !example.is_empty() {
                    examples.push(example);
                }
                current.clear();
                in_quote = false;
            } else {
                current.clear();
                in_quote = true;
            }
        } else if in_quote {
            current.push(ch);
        } else {
            definition.push(ch);
        }
    }
    if !current.trim().is_empty() {
        definition.push_str(&current);
    }
    let mut def = definition.trim().to_string();
    while def.ends_with(';') || def.ends_with(',') {
        def.pop();
        def = def.trim_end().to_string();
    }
    (def, examples)
}

fn parse_pointer_token(token: &str) -> (usize, usize) {
    let hex = token.trim();
    if hex.len() >= 4 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        let source = usize::from_str_radix(&hex[..2], 16).unwrap_or(0);
        let target = usize::from_str_radix(&hex[2..4], 16).unwrap_or(0);
        (source, target)
    } else if hex.len() == 2 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        (0, usize::from_str_radix(hex, 16).unwrap_or(0))
    } else {
        (0, 0)
    }
}

fn parse_wndb_line(line: &str) -> Option<RawSynset> {
    let (main, gloss) = line.split_once('|')?;
    let mut parts = main.split_whitespace();
    let offset = parts.next()?.parse::<u64>().ok()?;
    let _lex_filenum = parts.next()?;
    let pos = norm_pos(parts.next()?.chars().next()?);
    let word_count = usize::from_str_radix(parts.next()?, 16).ok()?;
    let mut words = Vec::with_capacity(word_count);
    for _ in 0..word_count {
        let word = parts.next()?;
        let _lex_id = parts.next()?;
        words.push(clean_lemma(word));
    }
    let pointer_count = parts.next()?.parse::<usize>().ok()?;
    let mut pointers = Vec::with_capacity(pointer_count);
    for _ in 0..pointer_count {
        let symbol = parts.next()?.to_string();
        let target_offset = parts.next()?.parse::<u64>().ok()?;
        let target_pos = norm_pos(parts.next()?.chars().next()?);
        let (source_word, target_word) = parse_pointer_token(parts.next()?);
        pointers.push(WordNetPointer {
            symbol,
            target_offset,
            target_pos,
            source_word,
            target_word,
        });
    }
    let (definition, examples) = split_gloss(gloss);
    Some(RawSynset {
        pos,
        offset,
        words,
        pointers,
        definition,
        examples,
    })
}

fn wordnet_too_large() -> AppError {
    AppError::new(
        "TOO_LARGE",
        "The Open English WordNet archive expands to more data than Yunus can read.",
    )
}

fn parse_wordnet_zip(bytes: &[u8]) -> AppResult<SenseMap> {
    parse_wordnet_zip_with_limit(bytes, MAX_WORDNET_EXTRACTED_BYTES)
}

fn parse_wordnet_zip_with_limit(bytes: &[u8], max_extracted: u64) -> AppResult<SenseMap> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| {
        AppError::new(
            "CORRUPT",
            format!("The downloaded file is not a valid Open English WordNet archive: {e}"),
        )
    })?;
    let names: Vec<String> = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .collect();
    let wanted: Vec<String> = names
        .into_iter()
        .filter(|name| {
            let base = name.rsplit('/').next().unwrap_or(name);
            matches!(base, "data.noun" | "data.verb" | "data.adj" | "data.adv")
        })
        .collect();
    if wanted.is_empty() {
        return Err(AppError::new(
            "CORRUPT",
            "The downloaded file has no WordNet data files.",
        ));
    }
    let mut synsets: Vec<RawSynset> = Vec::new();
    let mut extracted: u64 = 0;
    for name in wanted {
        let mut file = archive.by_name(&name).map_err(|e| {
            AppError::new(
                "CORRUPT",
                format!("Could not read {name} from the download: {e}"),
            )
        })?;
        let remaining = max_extracted.saturating_sub(extracted);
        if file.size() > remaining {
            return Err(wordnet_too_large());
        }
        let mut raw = Vec::new();
        file.by_ref()
            .take(remaining.saturating_add(1))
            .read_to_end(&mut raw)
            .map_err(|e| AppError::new("CORRUPT", format!("Could not read {name}: {e}")))?;
        if raw.len() as u64 > remaining {
            return Err(wordnet_too_large());
        }
        extracted += raw.len() as u64;
        let text = String::from_utf8(raw)
            .map_err(|e| AppError::new("CORRUPT", format!("Could not read {name}: {e}")))?;
        for line in text.lines() {
            let trimmed = line.trim_end_matches('\r');
            if trimmed.is_empty() || trimmed.starts_with(' ') || trimmed.starts_with('"') {
                continue;
            }
            if !trimmed.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                continue;
            }
            if let Some(synset) = parse_wndb_line(trimmed) {
                synsets.push(synset);
            }
        }
    }
    if synsets.is_empty() {
        return Err(AppError::new(
            "CORRUPT",
            "No WordNet senses could be read from the download.",
        ));
    }
    let mut by_id: HashMap<(char, u64), usize> = HashMap::new();
    for (index, synset) in synsets.iter().enumerate() {
        by_id.insert((synset.pos, synset.offset), index);
    }
    let mut entries: SenseMap = BTreeMap::new();
    for synset in &synsets {
        for (word_index, word) in synset.words.iter().enumerate() {
            let mut synonyms: Vec<String> = Vec::new();
            for (i, other) in synset.words.iter().enumerate() {
                if i == word_index || other.eq_ignore_ascii_case(word) {
                    continue;
                }
                if !synonyms.iter().any(|s| s.eq_ignore_ascii_case(other)) {
                    synonyms.push(other.clone());
                }
            }
            let mut antonyms: Vec<String> = Vec::new();
            for pointer in &synset.pointers {
                if pointer.symbol != "!" {
                    continue;
                }
                if pointer.source_word != 0 && pointer.source_word != word_index + 1 {
                    continue;
                }
                let Some(target) = by_id
                    .get(&(pointer.target_pos, pointer.target_offset))
                    .and_then(|&i| synsets.get(i))
                else {
                    continue;
                };
                let candidates: Vec<&String> = if pointer.target_word > 0 {
                    target
                        .words
                        .get(pointer.target_word - 1)
                        .into_iter()
                        .collect()
                } else {
                    target.words.iter().collect()
                };
                for other in candidates {
                    if other.eq_ignore_ascii_case(word) {
                        continue;
                    }
                    if !antonyms.iter().any(|s| s.eq_ignore_ascii_case(other)) {
                        antonyms.push(other.clone());
                    }
                }
            }
            let key = normalize_key(word);
            if key.is_empty() || synset.definition.is_empty() {
                continue;
            }
            let sense = Sense {
                part_of_speech: Some(pos_name(synset.pos).to_string()),
                definition: synset.definition.clone(),
                definition_html: None,
                from_blockquote: false,
                list_kind: None,
                examples: synset.examples.clone(),
                synonyms,
                antonyms,
            };
            let list = entries.entry(key).or_default();
            if !list.iter().any(|s| {
                s.part_of_speech == sense.part_of_speech && s.definition == sense.definition
            }) {
                list.push(sense);
            }
        }
    }
    if entries.is_empty() {
        return Err(AppError::new(
            "CORRUPT",
            "No WordNet definitions could be read from the download.",
        ));
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::{call, dispatch};
    use serde_json::json;
    use std::sync::Arc;

    fn wait_for_lookup(engine: &Engine, word: &str) -> Value {
        for _ in 0..500 {
            let found = call(engine, "dictionaries.lookup", json!({ "word": word }));
            let preparing = found["preparing"]
                .as_array()
                .is_some_and(|items| !items.is_empty());
            if !preparing {
                return found;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        call(engine, "dictionaries.lookup", json!({ "word": word }))
    }

    fn write_pack(dir: &Path, compressed: bool) {
        let words: Vec<(&str, Vec<u8>)> = vec![
            ("apple", b"A fruit and a <b>tree</b>.".to_vec()),
            (
                "banana",
                b"A yellow fruit.\nSynonyms: plantain, apple".to_vec(),
            ),
        ];
        write_pack_words(dir, &words, compressed);
    }

    fn write_pack_words(dir: &Path, words: &[(&str, Vec<u8>)], compressed: bool) {
        let mut idx = Vec::new();
        let mut dict = Vec::new();
        for (word, data) in words {
            idx.extend_from_slice(word.as_bytes());
            idx.push(0);
            idx.extend_from_slice(&(dict.len() as u32).to_be_bytes());
            let mut payload = data.clone();
            payload.push(0);
            idx.extend_from_slice(&(payload.len() as u32).to_be_bytes());
            dict.extend_from_slice(&payload);
        }
        let ifo = format!(
            "StarDict's dict ifo file\nversion=2.4.2\nbookname=Test Pack\nwordcount={}\nsynwordcount=1\nidxoffsetbits=32\nsametypesequence=m\nauthor=Test Author\nwebsite=https://example.test\nlicense=Test license text\n",
            words.len()
        );
        std::fs::write(dir.join("test.ifo"), ifo).unwrap();
        if compressed {
            use flate2::write::GzEncoder;
            use flate2::Compression;
            use std::io::Write;
            let mut idx_gz = GzEncoder::new(Vec::new(), Compression::default());
            idx_gz.write_all(&idx).unwrap();
            std::fs::write(dir.join("test.idx.gz"), idx_gz.finish().unwrap()).unwrap();
            let mut dict_gz = GzEncoder::new(Vec::new(), Compression::default());
            dict_gz.write_all(&dict).unwrap();
            std::fs::write(dir.join("test.dict.dz"), dict_gz.finish().unwrap()).unwrap();
        } else {
            std::fs::write(dir.join("test.idx"), &idx).unwrap();
            std::fs::write(dir.join("test.dict"), &dict).unwrap();
        }
        let mut syn = Vec::new();
        syn.extend_from_slice(b"fruit\0");
        syn.extend_from_slice(&0u32.to_be_bytes());
        std::fs::write(dir.join("test.syn"), syn).unwrap();
    }

    fn tar_header(name: &str, size: usize, typeflag: u8, link: &str) -> [u8; 512] {
        let mut header = [0u8; 512];
        let name_bytes = name.as_bytes();
        let name_len = name_bytes.len().min(100);
        header[..name_len].copy_from_slice(&name_bytes[..name_len]);
        let put_octal = |header: &mut [u8; 512], start: usize, len: usize, value: u64| {
            let text = format!("{:0width$o}\0", value, width = len - 1);
            header[start..start + len].copy_from_slice(text.as_bytes());
        };
        put_octal(&mut header, 100, 8, 0o644);
        put_octal(&mut header, 108, 8, 0);
        put_octal(&mut header, 116, 8, 0);
        put_octal(&mut header, 124, 12, size as u64);
        put_octal(&mut header, 136, 12, 0);
        header[156] = typeflag;
        if !link.is_empty() {
            let link_bytes = link.as_bytes();
            let link_len = link_bytes.len().min(100);
            header[157..157 + link_len].copy_from_slice(&link_bytes[..link_len]);
        }
        header[257..263].copy_from_slice(b"ustar\0");
        header[263..265].copy_from_slice(b"00");
        header[148..156].copy_from_slice(b"        ");
        let sum: u32 = header.iter().map(|&b| b as u32).sum();
        let checksum = format!("{:06o}\0 ", sum);
        header[148..156].copy_from_slice(checksum.as_bytes());
        header
    }

    fn push_tar_file(tar: &mut Vec<u8>, name: &str, data: &[u8]) {
        tar.extend_from_slice(&tar_header(name, data.len(), b'0', ""));
        tar.extend_from_slice(data);
        let padding = (512 - (data.len() % 512)) % 512;
        tar.extend(std::iter::repeat_n(0u8, padding));
    }

    fn push_tar_symlink(tar: &mut Vec<u8>, name: &str, target: &str) {
        tar.extend_from_slice(&tar_header(name, 0, b'2', target));
    }

    fn write_gzip(path: &Path, bytes: &[u8]) {
        use flate2::write::GzEncoder;
        use flate2::Compression;
        use std::io::Write;
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        gz.write_all(bytes).unwrap();
        std::fs::write(path, gz.finish().unwrap()).unwrap();
    }

    fn write_bzip2(path: &Path, bytes: &[u8]) {
        use bzip2::write::BzEncoder;
        use bzip2::Compression;
        use std::io::Write;
        let mut bz = BzEncoder::new(Vec::new(), Compression::default());
        bz.write_all(bytes).unwrap();
        std::fs::write(path, bz.finish().unwrap()).unwrap();
    }

    fn pack_archive(dir: &Path, archive_name: &str, pack: &Path) -> PathBuf {
        let mut tar = Vec::new();
        for suffix in [
            "test.ifo",
            "test.idx",
            "test.idx.gz",
            "test.dict",
            "test.dict.dz",
            "test.syn",
        ] {
            if let Ok(data) = std::fs::read(pack.join(suffix)) {
                push_tar_file(&mut tar, &format!("TestPack-1.0/{suffix}"), &data);
            }
        }
        push_tar_file(&mut tar, "../escape.txt", b"bad");
        push_tar_file(&mut tar, "/absolute.txt", b"bad");
        push_tar_file(&mut tar, "TestPack-1.0/../../escape2.txt", b"bad");
        push_tar_symlink(&mut tar, "TestPack-1.0/evil.ifo", "/etc/passwd");
        let archive = dir.join(archive_name);
        let lower = archive_name.to_ascii_lowercase();
        if lower.ends_with(".tar.bz2") || lower.ends_with(".tbz2") {
            write_bzip2(&archive, &tar);
        } else {
            write_gzip(&archive, &tar);
        }
        archive
    }

    #[test]
    fn extracts_a_tar_gz_archive_and_skips_unsafe_entries() {
        let (_engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let archive = pack_archive(&dir.0, "pack.tar.gz", &pack);
        let dest = dir.0.join("extract");
        std::fs::create_dir_all(&dest).unwrap();
        extract_tar_gz(&archive, &dest).unwrap();
        assert!(dest.join("TestPack-1.0/test.ifo").is_file());
        assert!(dest.join("TestPack-1.0/test.idx").is_file());
        assert!(dest.join("TestPack-1.0/test.dict").is_file());
        assert!(!dest.join("TestPack-1.0/evil.ifo").exists());
        assert!(!dir.0.join("escape.txt").exists());
        assert!(!dir.0.join("escape2.txt").exists());
    }

    #[test]
    fn extracts_a_tar_bz2_archive_and_skips_unsafe_entries() {
        let (_engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let archive = pack_archive(&dir.0, "pack.tar.bz2", &pack);
        let dest = dir.0.join("extract");
        std::fs::create_dir_all(&dest).unwrap();
        extract_tar_bz2(&archive, &dest).unwrap();
        assert!(dest.join("TestPack-1.0/test.ifo").is_file());
        assert!(dest.join("TestPack-1.0/test.idx").is_file());
        assert!(dest.join("TestPack-1.0/test.dict").is_file());
        assert!(!dest.join("TestPack-1.0/evil.ifo").exists());
        assert!(!dest.join("TestPack-1.0/escape2.txt").exists());
        assert!(!dir.0.join("escape.txt").exists());
        assert!(!dir.0.join("escape2.txt").exists());
    }

    #[test]
    fn imports_a_stardict_pack_from_a_tar_bz2_archive() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let archive = pack_archive(&dir.0, "pack.tar.bz2", &pack);
        engine.allow_path(&archive);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap();
        assert_eq!(meta["name"], "Test Pack");
        assert_eq!(meta["kind"], "stardict");
        let apple = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(apple["found"], true);
        assert_eq!(apple["senses"][0]["definition"], "A fruit and a tree.");
        let alias = call(&engine, "dictionaries.lookup", json!({ "word": "fruit" }));
        assert_eq!(alias["found"], true);
        let leftovers: Vec<_> = std::fs::read_dir(dictionaries_dir(&dir.0))
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".extract-"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn imports_a_stardict_pack_from_a_tbz2_archive() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, true);
        let archive = pack_archive(&dir.0, "pack.tbz2", &pack);
        engine.allow_path(&archive);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap();
        assert_eq!(meta["name"], "Test Pack");
        let apple = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(apple["found"], true);
        assert_eq!(apple["senses"][0]["definition"], "A fruit and a tree.");
    }

    #[test]
    fn detects_a_bzip2_archive_from_its_content() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let archive = pack_archive(&dir.0, "pack.tar.bz2", &pack);
        let renamed = dir.0.join("pack.data");
        std::fs::rename(&archive, &renamed).unwrap();
        engine.allow_path(&renamed);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": renamed }),
        )
        .unwrap();
        assert_eq!(meta["name"], "Test Pack");
    }

    #[test]
    fn a_corrupt_tar_bz2_archive_says_so() {
        let (engine, _host, dir) = Engine::for_test();
        let archive = dir.0.join("bad.tbz2");
        std::fs::write(&archive, b"this is not a bzip2 archive").unwrap();
        engine.allow_path(&archive);
        let error = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap_err();
        assert_eq!(error.code, "CORRUPT");
        assert!(error
            .message
            .contains("could not be read as a bzip2 tar file"));
    }

    #[test]
    fn a_tar_bz2_archive_without_a_pack_says_so() {
        let (engine, _host, dir) = Engine::for_test();
        let mut tar = Vec::new();
        push_tar_file(&mut tar, "readme.txt", b"hello");
        let archive = dir.0.join("empty.tar.bz2");
        write_bzip2(&archive, &tar);
        engine.allow_path(&archive);
        let error = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap_err();
        assert_eq!(error.code, "CORRUPT");
        assert!(error.message.contains("does not contain a StarDict pack"));
    }

    #[test]
    fn imports_a_stardict_pack_from_a_tgz_archive() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, true);
        let archive = pack_archive(&dir.0, "pack.tgz", &pack);
        engine.allow_path(&archive);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap();
        assert_eq!(meta["name"], "Test Pack");
        assert_eq!(meta["kind"], "stardict");
        assert_eq!(meta["license"], "Test license text");
        let apple = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(apple["found"], true);
        assert_eq!(apple["senses"][0]["definition"], "A fruit and a tree.");
        let alias = call(&engine, "dictionaries.lookup", json!({ "word": "fruit" }));
        assert_eq!(alias["found"], true);
        let leftovers: Vec<_> = std::fs::read_dir(dictionaries_dir(&dir.0))
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".extract-"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn an_archive_without_a_stardict_pack_says_so() {
        let (engine, _host, dir) = Engine::for_test();
        let mut tar = Vec::new();
        push_tar_file(&mut tar, "readme.txt", b"hello");
        let archive = dir.0.join("empty.tgz");
        write_gzip(&archive, &tar);
        engine.allow_path(&archive);
        let error = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": archive }),
        )
        .unwrap_err();
        assert_eq!(error.code, "CORRUPT");
        assert!(error.message.contains("does not contain a StarDict pack"));
    }

    #[test]
    fn splits_wiktionary_entries_by_part_of_speech_and_sense() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("wikt");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = b"<i>verb</i><br><ol><li>(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)</li><li>(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability.</li></ol><br><i>noun</i><br><ol><li>A single act of visiting.</li><li>(medicine, insurance) A meeting with a doctor at their surgery or the doctor's at one's home.</li></ol>".to_vec();
        write_pack_words(&pack, &[("visit", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "visit" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 4);
        assert_eq!(senses[0]["partOfSpeech"], "verb");
        assert_eq!(
            senses[0]["definition"],
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)"
        );
        assert_eq!(senses[1]["partOfSpeech"], "verb");
        assert_eq!(
            senses[1]["definition"],
            "(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability."
        );
        assert_eq!(senses[2]["partOfSpeech"], "noun");
        assert_eq!(senses[2]["definition"], "A single act of visiting.");
        assert_eq!(senses[3]["partOfSpeech"], "noun");
        assert_eq!(
            senses[3]["definition"],
            "(medicine, insurance) A meeting with a doctor at their surgery or the doctor's at one's home."
        );
        assert_eq!(
            senses[0]["definitionHtml"],
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)"
        );
        assert_eq!(senses[2]["definitionHtml"], "A single act of visiting.");

        let parsed = collect_stardict_senses(
            vec![
                "verb\n1. (transitive) To go to a place.\n2) (intransitive) To make a call.\nnoun\n* A single act of visiting.".to_string(),
            ],
            "visit",
        );
        let summary: Vec<(Option<String>, String)> = parsed
            .0
            .into_iter()
            .map(|sense| (sense.part_of_speech, sense.definition))
            .collect();
        assert_eq!(
            summary,
            vec![
                (
                    Some("verb".to_string()),
                    "(transitive) To go to a place.".to_string()
                ),
                (
                    Some("verb".to_string()),
                    "(intransitive) To make a call.".to_string()
                ),
                (
                    Some("noun".to_string()),
                    "A single act of visiting.".to_string()
                ),
            ]
        );
        assert_eq!(
            html_plain_text(&parse_html_nodes("First line<br>Second line")),
            "First line\nSecond line"
        );
    }

    #[test]
    fn rebuilds_stale_stardict_entries_from_the_stored_pack() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("wikt");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = b"<i>verb</i><br><ol><li>(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)</li><li>(transitive, intransitive) To go and meet (a person) as an act of friendliness or sociability.</li></ol><br><i>noun</i><br><ol><li>A single act of visiting.</li><li>(medicine, insurance) A meeting with a doctor at their surgery or the doctor's at one's home.</li></ol>".to_vec();
        write_pack_words(&pack, &[("visit", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        let folder = dictionaries_dir(&dir.0).join(&id);

        // Simulate an old install with an outdated parser version.
        let mut saved: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        saved["parserVersion"] = json!(0);
        std::fs::write(
            folder.join("meta.json"),
            serde_json::to_vec(&saved).unwrap(),
        )
        .unwrap();

        let first = call(&engine, "dictionaries.lookup", json!({ "word": "visit" }));
        assert_eq!(first["preparing"], json!(["Test Pack"]));
        assert_eq!(first["found"], false);

        let found = wait_for_lookup(&engine, "visit");
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 4);
        assert_eq!(senses[0]["partOfSpeech"], "verb");
        assert_eq!(
            senses[0]["definitionHtml"],
            "(transitive) To habitually go to (someone in distress, sickness etc.) to comfort them. (Now generally merged into later senses, below.)"
        );
        assert_eq!(senses[2]["partOfSpeech"], "noun");
        let reloaded: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        assert_eq!(reloaded["parserVersion"], json!(PARSER_VERSION));
    }

    #[test]
    fn a_stale_pack_without_stored_source_asks_for_reimport() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        let folder = dictionaries_dir(&dir.0).join(&id);
        std::fs::remove_dir_all(folder.join("pack")).unwrap();
        let mut saved: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        saved["parserVersion"] = json!(0);
        std::fs::write(
            folder.join("meta.json"),
            serde_json::to_vec(&saved).unwrap(),
        )
        .unwrap();

        let error =
            dispatch(&engine, "dictionaries.lookup", json!({ "word": "apple" })).unwrap_err();
        assert_eq!(error.code, "PACK_NEEDS_REIMPORT");
    }

    #[test]
    fn builds_a_compact_index_and_reads_only_matching_definitions() {
        let (_engine, _host, dir) = Engine::for_test();
        let mut entries: SenseMap = BTreeMap::new();
        for i in 0..5000 {
            let key = format!("word{i:05}");
            entries.insert(
                key,
                vec![Sense {
                    part_of_speech: Some("noun".to_string()),
                    definition: format!("definition {i} {}", "detail ".repeat(120)),
                    definition_html: None,
                    from_blockquote: false,
                    list_kind: None,
                    examples: Vec::new(),
                    synonyms: Vec::new(),
                    antonyms: Vec::new(),
                }],
            );
        }
        let folder = dictionaries_dir(&dir.0).join("stardict-large");
        std::fs::create_dir_all(&folder).unwrap();
        write_index(&folder, &entries).unwrap();
        assert!(index_files_exist(&folder));
        assert_eq!(entries.len(), 5000);

        DEFS_READS.with(|count| count.set(0));
        KEY_READS.with(|count| count.set(0));
        let found = lookup_in_folder(&folder, "word02500").unwrap().unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].definition.starts_with("definition 2500 "));
        assert_eq!(DEFS_READS.with(|count| count.get()), 1);
        assert!(KEY_READS.with(|count| count.get()) <= 32);

        DEFS_READS.with(|count| count.set(0));
        assert!(lookup_in_folder(&folder, "missing").unwrap().is_none());
        assert_eq!(DEFS_READS.with(|count| count.get()), 0);
    }

    #[test]
    fn parses_blockquotes_colors_headword_and_entities() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("rich");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = b"<k>glimmer</k><blockquote>\xe2\x96\xb6 adjective</blockquote><blockquote><b>1</b> <i>soft glow</i>: A made-up &apos;shine&apos; with <c c=\"navy\"><i>informal</i></c> use.</blockquote><blockquote><b>2</b> <i>faint light</i>: A small made-up beam that doesn&apos;t last.</blockquote><blockquote><c c=\"red\" onclick=\"evil()\">Opposites</c></blockquote><blockquote><c c=\"darkred\">gloom</c>, shade</blockquote>".to_vec();
        write_pack_words(&pack, &[("glimmer", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "glimmer" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 4);
        for sense in senses {
            assert_eq!(sense["partOfSpeech"], "adjective");
        }
        assert!(!senses.iter().any(|sense| sense["definition"]
            .as_str()
            .unwrap_or_default()
            .contains("glimmer")));
        let first = senses[0]["definitionHtml"].as_str().unwrap();
        assert!(first.contains("<b>1</b>"));
        assert!(first.contains("<i>soft glow</i>"));
        assert!(first.contains("<c c=\"navy\"><i>informal</i></c>"));
        assert!(first.contains("'shine'"));
        assert!(!first.contains("&apos;"));
        assert_eq!(
            senses[0]["definition"],
            "1 soft glow: A made-up 'shine' with informal use."
        );
        assert!(senses[1]["definitionHtml"]
            .as_str()
            .unwrap()
            .contains("<b>2</b>"));
        assert_eq!(senses[2]["definitionHtml"], "<c c=\"red\">Opposites</c>");
        assert!(!senses[2]["definitionHtml"]
            .as_str()
            .unwrap()
            .contains("onclick"));
        assert_eq!(
            senses[3]["definitionHtml"],
            "<c c=\"darkred\">gloom</c>, shade"
        );

        let filtered = serialize_html(&parse_html_nodes(
            "<c c=\"#1a2b3c\">hex</c> <c c=\"red; background:url(x)\">unsafe colour</c> <c c=\"url(javascript:alert(1))\">also unsafe</c><script>alert(1)</script>",
        ));
        assert_eq!(
            filtered,
            "<c c=\"#1a2b3c\">hex</c> unsafe colour also unsafe"
        );
    }

    #[test]
    fn keeps_blockquote_sense_lines_as_blocks_not_lists() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("stud");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = "<k>beacon</k><blockquote>■ <c c=\"green\">noun</c> </blockquote><blockquote><blockquote>1》 a large-headed piece of metal. </blockquote></blockquote><blockquote><blockquote>    ↘<c c=\"slateblue\">Brit.</c> a small projection. </blockquote></blockquote><blockquote><blockquote>2》 a small piece of jewellery. </blockquote></blockquote>".as_bytes().to_vec();
        write_pack_words(&pack, &[("beacon", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "beacon" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 3);
        assert_eq!(senses[0]["partOfSpeech"], "noun");
        assert_eq!(senses[0]["fromBlockquote"], true);
        assert!(senses[0].get("listKind").is_none());
        let first = senses[0]["definition"].as_str().unwrap();
        assert!(first.starts_with("1》"));
        assert_eq!(first.matches("1》").count(), 1);
        assert!(senses[0]["definitionHtml"]
            .as_str()
            .unwrap()
            .contains("<blockquote>"));
        assert!(senses[1]["definition"].as_str().unwrap().contains("↘Brit."));
        assert_eq!(senses[1]["fromBlockquote"], true);
        assert!(senses[2]["definition"].as_str().unwrap().starts_with("2》"));

        let list = collect_stardict_senses(
            vec!["<ol><li>first item</li><li>second item</li></ol>".to_string()],
            "beacon",
        );
        assert_eq!(list.0.len(), 2);
        assert!(!list.0[0].from_blockquote);
        assert_eq!(list.0[0].list_kind.as_deref(), Some("ordered"));
    }

    #[test]
    fn keeps_kref_cross_references_and_strips_attributes() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("kref");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = b"<k>beacon</k><i>noun</i><br><ol><li>See <kref onclick=\"evil()\">lantern</kref> and <k>glimmer</k>.<script>alert('bad')</script></li><li><kref>missing <b>word</b></kref></li></ol>".to_vec();
        write_pack_words(&pack, &[("beacon", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "beacon" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 2);
        let first = senses[0]["definitionHtml"].as_str().unwrap();
        assert!(first.contains("See <kref>lantern</kref> and"));
        assert!(first.contains("glimmer"));
        assert!(!first.contains("<k>"));
        assert!(!first.contains("onclick"));
        assert!(!first.contains("evil"));
        assert!(!first.contains("<script"));
        assert!(!first.contains("alert"));
        let second = senses[1]["definitionHtml"].as_str().unwrap();
        assert!(second.contains("<kref>missing <b>word</b></kref>"));
        assert!(!senses.iter().any(|sense| sense["definition"]
            .as_str()
            .unwrap_or_default()
            .contains("beacon")));
    }

    #[test]
    fn keeps_sanitized_formatting_and_strips_unsafe_html() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("formatted");
        std::fs::create_dir_all(&pack).unwrap();
        let entry = b"<i onclick=\"evil()\">verb</i><br><ol><li><b>(transitive)</b> To <i>visit</i> a place.<ol><li>nested <b>step</b></li><li>second step</li></ol></li><li>To <strong>meet</strong> someone. <a href=\"https://evil.test\" onclick=\"alert(1)\">link text</a><script>alert('bad')</script></li></ol><br><i>noun</i><br><ol><li>An <em>act</em> of visiting.<img src=\"x\" onerror=\"alert(1)\"><style>.x{color:red}</style></li></ol>".to_vec();
        write_pack_words(&pack, &[("visit", entry)], false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "visit" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 3);
        assert_eq!(senses[0]["partOfSpeech"], "verb");
        let first = senses[0]["definitionHtml"].as_str().unwrap();
        assert!(first.contains("<b>(transitive)</b>"));
        assert!(first.contains("<i>visit</i>"));
        assert!(first.contains("<ol><li>nested <b>step</b></li><li>second step</li></ol>"));
        assert_eq!(senses[1]["partOfSpeech"], "verb");
        let second = senses[1]["definitionHtml"].as_str().unwrap();
        assert!(second.contains("<strong>meet</strong>"));
        assert!(second.contains("link text"));
        assert!(!second.contains("<a"));
        assert!(!second.contains("href"));
        assert!(!second.contains("onclick"));
        assert!(!second.contains("<script"));
        assert!(!second.contains("alert"));
        assert_eq!(senses[2]["partOfSpeech"], "noun");
        let third = senses[2]["definitionHtml"].as_str().unwrap();
        assert!(third.contains("<em>act</em>"));
        assert!(!third.contains("<img"));
        assert!(!third.contains("onerror"));
        assert!(!third.contains("<style"));
        assert!(!third.contains("color:red"));
        assert!(senses[2]["definition"] == "An act of visiting.");
        assert_eq!(found["senses"][0]["partOfSpeech"], "verb");
        assert!(!first.contains("evil"));
    }

    #[test]
    fn imports_a_stardict_pack_and_looks_up_words_offline() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        assert_eq!(meta["name"], "Test Pack");
        assert_eq!(meta["kind"], "stardict");
        assert_eq!(meta["license"], "Test license text");
        assert_eq!(meta["source"], "Test Author (https://example.test)");
        let folder = dictionaries_dir(&dir.0).join(meta["id"].as_str().unwrap());
        assert!(index_files_exist(&folder));
        assert!(!folder.join("entries.json").exists());
        std::fs::remove_dir_all(folder.join("pack")).unwrap();

        let listed = call(&engine, "dictionaries.list", json!({}));
        assert_eq!(listed.as_array().unwrap().len(), 1);

        DEFS_READS.with(|count| count.set(0));
        let apple = call(&engine, "dictionaries.lookup", json!({ "word": "Apple" }));
        assert_eq!(apple["found"], true);
        assert_eq!(DEFS_READS.with(|count| count.get()), 1);
        assert_eq!(apple["senses"][0]["definition"], "A fruit and a tree.");
        assert_eq!(apple["senses"][0]["dictionaryName"], "Test Pack");
        assert_eq!(apple["senses"][0]["examples"], json!([]));
        assert_eq!(apple["senses"][0]["synonyms"], json!([]));
        assert_eq!(apple["senses"][0]["antonyms"], json!([]));

        let banana = call(&engine, "dictionaries.lookup", json!({ "word": "banana" }));
        assert_eq!(
            banana["senses"][0]["synonyms"],
            json!(["plantain", "apple"])
        );

        let alias = call(&engine, "dictionaries.lookup", json!({ "word": "fruit" }));
        assert_eq!(alias["found"], true);
        assert_eq!(alias["senses"][0]["definition"], "A fruit and a tree.");

        let missing = call(&engine, "dictionaries.lookup", json!({ "word": "nothing" }));
        assert_eq!(missing["found"], false);

        // Survives a fresh engine over the same data folder.
        let restarted = Arc::new(
            Engine::new(
                crate::paths::Paths::at(&dir.0),
                Arc::new(crate::engine::TestHost::default()),
            )
            .unwrap(),
        );
        let again = call(
            &restarted,
            "dictionaries.lookup",
            json!({ "word": "apple" }),
        );
        assert_eq!(again["found"], true);

        call(
            &restarted,
            "dictionaries.remove",
            json!({ "id": meta["id"] }),
        );
        assert_eq!(call(&restarted, "dictionaries.list", json!({})), json!([]));
    }

    #[test]
    fn toggles_dictionaries_and_skips_disabled_ones() {
        let (engine, _host, dir) = Engine::for_test();
        let first = dir.0.join("first");
        let second = dir.0.join("second");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        write_pack_words(&first, &[("apple", b"First apple.".to_vec())], false);
        write_pack_words(&second, &[("apple", b"Second apple.".to_vec())], false);
        let ifo2 = second.join("test.ifo");
        let text = std::fs::read_to_string(&ifo2)
            .unwrap()
            .replace("bookname=Test Pack", "bookname=Second Pack");
        std::fs::write(&ifo2, text).unwrap();
        let ifo1 = first.join("test.ifo");
        engine.allow_path(&ifo1);
        engine.allow_path(&ifo2);
        let meta1 = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo1 }),
        )
        .unwrap();
        let meta2 = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo2 }),
        )
        .unwrap();
        assert_eq!(meta1["enabled"], true);
        assert_eq!(meta2["enabled"], true);
        let id1 = meta1["id"].as_str().unwrap();
        let id2 = meta2["id"].as_str().unwrap();
        assert_eq!(
            call(&engine, "dictionaries.lookup", json!({ "word": "apple" }))["senses"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        let toggled = call(
            &engine,
            "dictionaries.setEnabled",
            json!({ "id": id1, "enabled": false }),
        );
        assert_eq!(toggled["enabled"], false);
        let listed = call(&engine, "dictionaries.list", json!({}));
        let listed = listed.as_array().unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(
            listed.iter().find(|m| m["id"] == id1).unwrap()["enabled"],
            false
        );
        assert_eq!(
            listed.iter().find(|m| m["id"] == id2).unwrap()["enabled"],
            true
        );
        let folder2 = dictionaries_dir(&dir.0).join(id2);
        assert!(index_files_exist(&folder2));

        DEFS_READS.with(|count| count.set(0));
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        let senses = found["senses"].as_array().unwrap();
        assert_eq!(senses.len(), 1);
        assert_eq!(senses[0]["dictionaryId"], id2);
        assert_eq!(senses[0]["definition"], "Second apple.");
        assert_eq!(DEFS_READS.with(|count| count.get()), 1);

        let restarted = Arc::new(
            Engine::new(
                crate::paths::Paths::at(&dir.0),
                Arc::new(crate::engine::TestHost::default()),
            )
            .unwrap(),
        );
        let stored = call(&restarted, "dictionaries.list", json!({}));
        let stored = stored.as_array().unwrap();
        assert_eq!(
            stored.iter().find(|m| m["id"] == id1).unwrap()["enabled"],
            false
        );
        assert_eq!(
            stored.iter().find(|m| m["id"] == id2).unwrap()["enabled"],
            true
        );
        let after_restart = call(
            &restarted,
            "dictionaries.lookup",
            json!({ "word": "apple" }),
        );
        assert_eq!(after_restart["senses"].as_array().unwrap().len(), 1);

        let toggled = call(
            &restarted,
            "dictionaries.setEnabled",
            json!({ "id": id1, "enabled": true }),
        );
        assert_eq!(toggled["enabled"], true);
        let enabled = call(
            &restarted,
            "dictionaries.lookup",
            json!({ "word": "apple" }),
        );
        assert_eq!(enabled["senses"].as_array().unwrap().len(), 2);
        assert!(index_files_exist(&dictionaries_dir(&dir.0).join(id1)));
    }

    #[test]
    fn imports_compressed_stardict_index_and_dict() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, true);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(found["found"], true);
        assert_eq!(found["senses"][0]["definition"], "A fruit and a tree.");
    }

    fn wordnet_zip() -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        writer.start_file("fixture/data.noun", options).unwrap();
        std::io::Write::write_all(
            &mut writer,
            b"  header line\n00001000 03 n 02 dog 0 canine 0 001 ! 00002000 n 0000 | a domesticated animal; \"the dog barked\"\n00002000 03 n 01 cat 0 000 | a small feline\n",
        )
        .unwrap();
        writer.start_file("fixture/data.verb", options).unwrap();
        std::io::Write::write_all(
            &mut writer,
            b"00003000 02 v 01 dog 0 000 | go after with the intent to catch; \"the policeman dogged the suspect\"\n",
        )
        .unwrap();
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn parses_wordnet_synonyms_antonyms_and_parts_of_speech() {
        let entries = parse_wordnet_zip(&wordnet_zip()).unwrap();
        let dog = entries.get("dog").unwrap();
        assert_eq!(dog.len(), 2);
        let noun = dog
            .iter()
            .find(|s| s.part_of_speech.as_deref() == Some("noun"))
            .unwrap();
        assert_eq!(noun.definition, "a domesticated animal");
        assert_eq!(noun.examples, vec!["the dog barked"]);
        assert_eq!(noun.synonyms, vec!["canine"]);
        assert_eq!(noun.antonyms, vec!["cat"]);
        let verb = dog
            .iter()
            .find(|s| s.part_of_speech.as_deref() == Some("verb"))
            .unwrap();
        assert_eq!(verb.definition, "go after with the intent to catch");
        assert_eq!(verb.examples, vec!["the policeman dogged the suspect"]);
    }

    fn serve_bytes(replies: Vec<(String, Vec<u8>)>) -> String {
        use std::io::Write;
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (status, body) in replies {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                let head = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        url
    }

    #[test]
    fn downloads_verifies_and_stores_wordnet() {
        let (engine, host, dir) = Engine::for_test();
        let zip = wordnet_zip();
        let mut hasher = Sha256::new();
        hasher.update(&zip);
        let checksum = format!(
            "{}  english-wordnet.zip\n",
            hasher
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        );
        let url = serve_bytes(vec![
            ("200 OK".to_string(), zip),
            ("200 OK".to_string(), checksum.into_bytes()),
        ]);
        let meta =
            download_wordnet_from(&engine, &format!("{url}/english-wordnet-2026.zip")).unwrap();
        assert_eq!(meta.name, WORDNET_NAME);
        assert_eq!(meta.kind, "wordnet");
        assert_eq!(meta.id, WORDNET_ID);
        assert!(meta.license.contains("CC BY 4.0"));
        let folder = dictionaries_dir(&dir.0).join(&meta.id);
        assert!(index_files_exist(&folder));
        assert!(!folder.join("entries.json").exists());
        DEFS_READS.with(|count| count.set(0));
        let found = call(&engine, "dictionaries.lookup", json!({ "word": "dog" }));
        assert_eq!(found["found"], true);
        assert_eq!(DEFS_READS.with(|count| count.get()), 1);
        assert!(found["senses"].as_array().unwrap().len() >= 2);
        let events = host.events.lock().unwrap();
        assert!(
            events
                .iter()
                .any(|(name, payload)| name == "dictionaries://progress"
                    && payload["phase"] == "done")
        );
    }

    #[test]
    fn a_download_with_a_bad_checksum_is_not_installed() {
        let (engine, _host, _dir) = Engine::for_test();
        let zip = wordnet_zip();
        let url = serve_bytes(vec![
            ("200 OK".to_string(), zip),
            (
                "200 OK".to_string(),
                b"0000000000000000000000000000000000000000000000000000000000000000  file\n"
                    .to_vec(),
            ),
        ]);
        let error =
            download_wordnet_from(&engine, &format!("{url}/english-wordnet-2026.zip")).unwrap_err();
        assert_eq!(error.code, "CHECKSUM_MISMATCH");
        assert_eq!(call(&engine, "dictionaries.list", json!({})), json!([]));
    }

    #[test]
    fn a_failed_download_says_why() {
        let (engine, _host, _dir) = Engine::for_test();
        let url = serve_bytes(vec![("404 Not Found".to_string(), b"not here".to_vec())]);
        let error = download_wordnet_from(&engine, &url).unwrap_err();
        assert_eq!(error.code, "DOWNLOAD_FAILED");
        assert!(error.message.contains("404"));
    }

    fn wordnet_checksum(zip: &[u8]) -> String {
        let mut hasher = Sha256::new();
        hasher.update(zip);
        format!(
            "{}  english-wordnet-2026.zip\n",
            hasher
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        )
    }

    #[test]
    fn the_pinned_wordnet_release_has_a_checksum() {
        assert_eq!(
            expected_wordnet_checksum(WORDNET_URL),
            Some(WORDNET_ZIP_SHA256)
        );
        assert_eq!(WORDNET_ZIP_SHA256.len(), 64);
        assert!(WORDNET_ZIP_SHA256.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn a_missing_checksum_stops_the_wordnet_download() {
        let (engine, _host, _dir) = Engine::for_test();
        let zip = wordnet_zip();
        let url = serve_bytes(vec![
            ("200 OK".to_string(), zip),
            ("404 Not Found".to_string(), b"missing".to_vec()),
        ]);
        let error =
            download_wordnet_from(&engine, &format!("{url}/english-wordnet-2026.zip")).unwrap_err();
        assert_eq!(error.code, "CHECKSUM_UNAVAILABLE");
        assert!(error.message.contains("HTTP 404"));
        assert_eq!(call(&engine, "dictionaries.list", json!({})), json!([]));
    }

    #[test]
    fn an_unreachable_checksum_stops_the_wordnet_download() {
        let (engine, _host, _dir) = Engine::for_test();
        let zip = wordnet_zip();
        let url = serve_bytes(vec![("200 OK".to_string(), zip)]);
        let error =
            download_wordnet_from(&engine, &format!("{url}/english-wordnet-2026.zip")).unwrap_err();
        assert_eq!(error.code, "CHECKSUM_UNAVAILABLE");
        assert!(error.message.contains("Nothing was installed"));
        assert_eq!(call(&engine, "dictionaries.list", json!({})), json!([]));
    }

    #[test]
    fn an_oversized_wordnet_zip_is_rejected() {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        writer.start_file("fixture/data.noun", options).unwrap();
        std::io::Write::write_all(&mut writer, &vec![b'a'; 4096]).unwrap();
        let zip = writer.finish().unwrap().into_inner();
        let error = parse_wordnet_zip_with_limit(&zip, 1024).unwrap_err();
        assert_eq!(error.code, "TOO_LARGE");
        assert!(error.message.contains("expands to more data"));
    }

    #[test]
    fn rebuilds_a_stale_wordnet_install_from_the_stored_archive() {
        let (engine, _host, dir) = Engine::for_test();
        let zip = wordnet_zip();
        let checksum = wordnet_checksum(&zip);
        let url = serve_bytes(vec![
            ("200 OK".to_string(), zip),
            ("200 OK".to_string(), checksum.into_bytes()),
        ]);
        let meta =
            download_wordnet_from(&engine, &format!("{url}/english-wordnet-2026.zip")).unwrap();
        let folder = dictionaries_dir(&dir.0).join(&meta.id);
        assert!(wordnet_source_path(&folder).is_file());
        let mut saved: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        saved["parserVersion"] = json!(0);
        std::fs::write(
            folder.join("meta.json"),
            serde_json::to_vec(&saved).unwrap(),
        )
        .unwrap();

        let first = call(&engine, "dictionaries.lookup", json!({ "word": "dog" }));
        assert_eq!(first["preparing"], json!([WORDNET_NAME]));
        assert_eq!(first["found"], false);

        let found = wait_for_lookup(&engine, "dog");
        assert_eq!(found["found"], true);
        assert!(found["senses"].as_array().unwrap().len() >= 2);
        let reloaded: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        assert_eq!(reloaded["parserVersion"], json!(PARSER_VERSION));
    }

    #[test]
    fn records_a_failed_background_prepare_and_stops_retrying() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("broken");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        let folder = dictionaries_dir(&dir.0).join(&id);
        std::fs::remove_file(folder.join("pack/test.dict")).unwrap();
        let mut saved: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        saved["parserVersion"] = json!(0);
        std::fs::write(
            folder.join("meta.json"),
            serde_json::to_vec(&saved).unwrap(),
        )
        .unwrap();

        let first = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(first["preparing"], json!(["Test Pack"]));
        let mut failed = None;
        for _ in 0..500 {
            let found = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
            let preparing = found["preparing"].as_array().is_some_and(Vec::is_empty);
            let failures = found["failed"]
                .as_array()
                .is_some_and(|items| !items.is_empty());
            if preparing && failures {
                failed = Some(found);
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let failed = failed.expect("the background prepare should report a failure");
        assert_eq!(failed["preparing"], json!([]));
        assert_eq!(failed["failed"][0]["dictionary"], "Test Pack");
        assert!(failed["failed"][0]["reason"]
            .as_str()
            .unwrap()
            .contains("no .dict"));

        let again = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(again["preparing"], json!([]));
        assert_eq!(again["failed"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn imports_and_rebuilds_a_pack_with_uppercase_extensions() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("upper");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        for (from, to) in [
            ("test.ifo", "test.IFO"),
            ("test.idx", "test.IDX"),
            ("test.dict", "test.DICT"),
            ("test.syn", "test.SYN"),
        ] {
            std::fs::rename(pack.join(from), pack.join(to)).unwrap();
        }
        let ifo = pack.join("test.IFO");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        let folder = dictionaries_dir(&dir.0).join(&id);
        for (from, to) in [
            ("test.ifo", "test.IFO"),
            ("test.idx", "test.IDX"),
            ("test.dict", "test.DICT"),
            ("test.syn", "test.SYN"),
        ] {
            std::fs::rename(folder.join("pack").join(from), folder.join("pack").join(to)).unwrap();
        }
        let mut saved: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        saved["parserVersion"] = json!(0);
        std::fs::write(
            folder.join("meta.json"),
            serde_json::to_vec(&saved).unwrap(),
        )
        .unwrap();

        let first = call(&engine, "dictionaries.lookup", json!({ "word": "apple" }));
        assert_eq!(first["preparing"], json!(["Test Pack"]));
        let found = wait_for_lookup(&engine, "apple");
        assert_eq!(found["found"], true);
        assert_eq!(found["senses"][0]["definition"], "A fruit and a tree.");
        let reloaded: Value =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        assert_eq!(reloaded["parserVersion"], json!(PARSER_VERSION));
    }

    #[test]
    fn a_prepare_that_finishes_after_remove_does_not_reinstall_the_dictionary() {
        let (engine, _host, dir) = Engine::for_test();
        let pack = dir.0.join("removed");
        std::fs::create_dir_all(&pack).unwrap();
        write_pack(&pack, false);
        let ifo = pack.join("test.ifo");
        engine.allow_path(&ifo);
        let meta = dispatch(
            &engine,
            "dictionaries.importStarDict",
            json!({ "path": ifo }),
        )
        .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        let folder = dictionaries_dir(&dir.0).join(&id);
        let stored: DictionaryMeta =
            serde_json::from_slice(&std::fs::read(folder.join("meta.json")).unwrap()).unwrap();
        let prepared = prepare_dictionary(&folder, &stored).unwrap();
        let generation = NEXT_PREPARE_GENERATION.fetch_add(1, Ordering::Relaxed);
        PREPARE_STATES
            .lock()
            .unwrap()
            .insert(folder.clone(), PrepareState::Running { generation });

        call(&engine, "dictionaries.remove", json!({ "id": id }));
        let installed = install_prepared(&folder, prepared, generation).unwrap();
        assert!(!installed);
        assert!(!folder.exists());
        assert_eq!(call(&engine, "dictionaries.list", json!({})), json!([]));
    }

    fn serve_bytes_delayed(
        ready: std::sync::mpsc::Sender<()>,
        release: std::sync::mpsc::Receiver<()>,
        replies: Vec<(String, Vec<u8>)>,
    ) -> String {
        use std::io::Write;
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (index, (status, body)) in replies.into_iter().enumerate() {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                if index == 0 {
                    let _ = ready.send(());
                    let _ = release.recv();
                }
                let head = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        url
    }

    #[test]
    fn a_second_wordnet_download_is_rejected_while_one_is_running() {
        let (engine, _host, _dir) = Engine::for_test();
        let zip = wordnet_zip();
        let checksum = wordnet_checksum(&zip);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let url = serve_bytes_delayed(
            ready_tx,
            release_rx,
            vec![
                ("200 OK".to_string(), zip),
                ("200 OK".to_string(), checksum.into_bytes()),
            ],
        );
        let download_url = format!("{url}/english-wordnet-2026.zip");
        let first_engine = engine.clone();
        let first_url = download_url.clone();
        let handle = std::thread::spawn(move || download_wordnet_from(&first_engine, &first_url));
        ready_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        let error = download_wordnet_from(&engine, &download_url).unwrap_err();
        assert_eq!(error.code, "DOWNLOAD_IN_PROGRESS");
        release_tx.send(()).unwrap();
        let meta = handle.join().unwrap().unwrap();
        assert_eq!(meta.id, WORDNET_ID);
    }
}

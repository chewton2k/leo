use toml_edit::{DocumentMut, Item};

use crate::config::edit::{self, Task};
use crate::config::Config;

pub const RETIRED: &[&str] = &[
    "agy",
    "copilot",
    "lmstudio",
    "llamacpp",
    "vllm",
    "groq_chat",
    "cerebras",
    "mistral",
    "deepseek",
    "together",
    "groq",
    "hf",
    "local_whisper_server",
    "whisper_cpp",
    "openai_whisper",
    "gemini_speech",
    "xai_speech",
];

const RETIRED_CHAT: &[&str] = &["openai", "anthropic", "openrouter", "gemini", "xai"];

const KNOWN_KINDS: &[&str] = &["openai", "parakeet", "claude_code", "codex"];

fn stale(provider: &str, field: &str, value: &toml_edit::Value) -> bool {
    match (field, value) {
        ("model", v) => matches!(
            (provider, v.as_str()),
            ("openai", Some("gpt-4o-mini"))
                | ("gemini", Some("gemini-2.5-flash" | "gemini-2.0-flash"))
                | ("xai", Some("grok-3-mini"))
                | (
                    "anthropic",
                    Some("claude-haiku-4-5" | "claude-haiku-4-5-20251001")
                )
                | ("openrouter", Some("anthropic/claude-haiku-4.5"))
                | ("claude_code", Some("sonnet"))
        ),
        ("max_tokens", v) => provider != "ollama" && matches!(v.as_integer(), Some(4096 | 8192)),
        _ => false,
    }
}

fn same(item: &toml_edit::Value, built_in: &toml::Value) -> bool {
    match built_in {
        toml::Value::String(s) => item.as_str() == Some(s.as_str()),
        toml::Value::Integer(i) => item.as_integer() == Some(*i),
        toml::Value::Boolean(b) => item.as_bool() == Some(*b),
        _ => false,
    }
}

pub fn tidy(doc: &mut DocumentMut) -> bool {
    let mut changed = false;
    let removed: std::collections::BTreeSet<String> = doc
        .get("providers")
        .and_then(Item::as_table_like)
        .map(|providers| {
            providers
                .iter()
                .filter(|(_, block)| {
                    block
                        .get("kind")
                        .and_then(Item::as_str)
                        .is_some_and(|kind| !KNOWN_KINDS.contains(&kind))
                })
                .map(|(name, _)| name.to_string())
                .collect()
        })
        .unwrap_or_default();

    for (task, default) in [
        (Task::Chat, &crate::config::DEFAULT_CHAT_CHAIN[..]),
        (
            Task::Transcribe,
            &crate::config::DEFAULT_TRANSCRIBE_CHAIN[..],
        ),
    ] {
        let before = edit::read_chain(doc, task);
        if doc.get(task.table()).and_then(|t| t.get("chain")).is_none() {
            continue;
        }
        let mut kept: Vec<String> = before
            .iter()
            .filter(|n| {
                !RETIRED.contains(&n.as_str())
                    && !removed.contains(n.as_str())
                    && (task != Task::Chat || !RETIRED_CHAT.contains(&n.as_str()))
            })
            .cloned()
            .collect();
        if kept != before {
            if kept.is_empty() {
                kept = default.iter().map(|s| s.to_string()).collect();
            }
            edit::write_chain(doc, task, &kept);
            changed = true;
        }
    }

    let Some(providers) = doc.get_mut("providers").and_then(Item::as_table_like_mut) else {
        return changed;
    };
    let names: Vec<String> = providers.iter().map(|(k, _)| k.to_string()).collect();
    for name in names {
        let kind = providers
            .get(&name)
            .and_then(|b| b.get("kind"))
            .and_then(|k| k.as_str())
            .map(str::to_string);
        let unusable_kind = kind.as_deref().is_some_and(|k| !KNOWN_KINDS.contains(&k));
        if RETIRED.contains(&name.as_str()) || unusable_kind {
            providers.remove(&name);
            changed = true;
            continue;
        }
        let Some(built_in) = Config::built_in_provider(&name)
            .and_then(|pc| toml::Value::try_from(pc).ok())
            .and_then(|v| v.as_table().cloned())
        else {
            continue;
        };
        let Some(block) = providers.get_mut(&name).and_then(Item::as_table_like_mut) else {
            continue;
        };
        let fields: Vec<String> = block.iter().map(|(k, _)| k.to_string()).collect();
        for field in fields {
            let redundant = block.get(&field).and_then(Item::as_value).is_some_and(|v| {
                built_in.get(&field).is_some_and(|b| same(v, b)) || stale(&name, &field, v)
            });
            if redundant {
                block.remove(&field);
                changed = true;
            }
        }
        if block.is_empty() {
            providers.remove(&name);
            changed = true;
        }
    }
    if providers.is_empty() {
        doc.remove("providers");
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: &str = r#"# leo configuration.

[chat]
chain = ["openrouter", "mistral"]

[transcribe]
chain = ["whisper_cpp", "groq", "hf"]

[providers.ollama]
kind = "openai"
base_url = "http://localhost:11434/v1"
model = "qwen3.5:9b"
max_tokens = 4096

[providers.openrouter]
kind = "openai"
base_url = "https://openrouter.ai/api/v1"
model = "openrouter/free"
key_env = "OPENROUTER_API_KEY"
max_tokens = 8192

[providers.gemini]
kind = "openai"
base_url = "https://generativelanguage.googleapis.com/v1beta/openai"
model = "gemini-2.5-flash"
key_env = "GEMINI_API_KEY"
max_tokens = 4096

[providers.openai]
kind = "openai"
base_url = "https://api.openai.com/v1"
model = "gpt-4o-mini"
key_env = "OPENAI_API_KEY"
max_tokens = 4096

[providers.xai]
kind = "openai"
base_url = "https://api.x.ai/v1"
model = "grok-3-mini"
key_env = "XAI_API_KEY"
max_tokens = 4096

[providers.whisper_cpp]
kind = "whisper_cpp"
bin = "whisper-cli"
model_path = "~/.leo/models/ggml-base.en.bin"

[providers.hf]
kind = "hf"
model = "openai/whisper-large-v3-turbo"
key_env = "HF_API_KEY"

[providers.openai_whisper]
kind = "groq"
base_url = "https://api.openai.com/v1"
model = "whisper-1"
key_env = "OPENAI_API_KEY"

[theme]
preset = "mono"
"#;

    #[test]
    fn an_old_inventory_becomes_the_two_chains_and_the_theme() {
        let mut doc = OLD.parse::<DocumentMut>().unwrap();
        assert!(tidy(&mut doc));
        let text = doc.to_string();
        assert!(!text.contains("[providers"), "{text}");
        assert!(text.contains("chain = [\"ollama\"]"), "{text}");
        assert!(text.contains("chain = [\"parakeet\"]"), "{text}");
        assert!(text.contains("preset = \"mono\""));
        assert!(text.starts_with("# leo configuration."));
        assert!(!tidy(&mut doc), "a tidy file must stay as it is");

        let cfg = Config::parse_with_built_ins(&text).unwrap();
        assert_eq!(
            cfg.provider("openai").unwrap().model.as_deref(),
            Some("gpt-6-luna")
        );
        assert_eq!(
            cfg.provider("xai").unwrap().model.as_deref(),
            Some("grok-4.7")
        );
        assert!(cfg.provider("whisper_cpp").is_none());
        assert_eq!(
            cfg.provider("openrouter").unwrap().model.as_deref(),
            Some("openrouter/free")
        );
        assert!(cfg.provider("mistral").is_none());
    }

    #[test]
    fn a_task_whose_only_provider_was_retired_goes_back_to_this_computer() {
        let mut doc = "[chat]\nchain = [\"mistral\"]\n"
            .parse::<DocumentMut>()
            .unwrap();
        assert!(tidy(&mut doc));
        assert_eq!(edit::read_chain(&doc, Task::Chat), vec!["ollama"]);
    }

    #[test]
    fn choices_the_user_made_survive() {
        let mut doc = r#"[chat]
chain = ["codex", "mistral"]

[transcribe]
chain = ["gemini_speech"]

[providers.anthropic]
model = "claude-opus-5-5"

[providers.ollama]
base_url = "http://10.0.0.5:11434/v1"
max_tokens = 16000

[providers.mine]
kind = "openai"
base_url = "https://example.com/v1"
model = "house-model"
"#
        .parse::<DocumentMut>()
        .unwrap();
        assert!(tidy(&mut doc));
        let cfg = Config::parse_with_built_ins(&doc.to_string()).unwrap();
        assert_eq!(cfg.chat.chain, vec!["codex"]);
        assert_eq!(cfg.transcribe.chain, vec!["parakeet"]);
        assert_eq!(
            cfg.provider("anthropic").unwrap().model.as_deref(),
            Some("claude-opus-5-5")
        );
        let ollama = cfg.provider("ollama").unwrap();
        assert_eq!(ollama.base_url.as_deref(), Some("http://10.0.0.5:11434/v1"));
        assert_eq!(ollama.max_tokens, Some(16000));
        assert_eq!(
            cfg.provider("mine").unwrap().model.as_deref(),
            Some("house-model")
        );
    }

    #[test]
    fn retired_cloud_choices_fall_back_to_local_speech_and_keep_writer_settings() {
        let mut doc = r#"[chat]
chain = ["openai", "agy", "anthropic", "copilot", "gemini", "xai", "openrouter"]
[transcribe]
chain = ["openai_whisper", "gemini_speech", "xai_speech"]
[providers.openai]
key_from = "shared-speech"
[providers.agy]
effort = "high"
"#
        .parse::<DocumentMut>()
        .unwrap();
        assert!(tidy(&mut doc));
        assert_eq!(edit::read_chain(&doc, Task::Chat), ["ollama"]);
        assert_eq!(edit::read_chain(&doc, Task::Transcribe), ["parakeet"]);
        assert_eq!(
            doc["providers"]["openai"]["key_from"].as_str(),
            Some("shared-speech")
        );
        assert!(doc["providers"].get("agy").is_none());
        assert!(!tidy(&mut doc));
    }

    #[test]
    fn removed_cli_names_and_custom_aliases_migrate_without_deleting_saved_profiles() {
        for chain in [
            r#"["agy", "codex", "old-copilot"]"#,
            r#"["claude_code", "copilot", "old-agy"]"#,
            r#"["agy", "copilot", "old-agy", "old-copilot"]"#,
        ] {
            let home = tempfile::tempdir().unwrap();
            let profile = home.path().join("agent-profiles/agy");
            std::fs::create_dir_all(&profile).unwrap();
            let token = profile.join("token.json");
            std::fs::write(&token, "fake-private-saved-value").unwrap();
            let path = home.path().join("config.toml");
            std::fs::write(
                &path,
                format!(
                    r#"[chat]
chain = {chain}
[transcribe]
chain = ["openai_whisper", "gemini_speech", "xai_speech"]
[providers.agy]
kind = "agy"
[providers.copilot]
kind = "copilot"
[providers.old-agy]
kind = "agy"
[providers.old-copilot]
kind = "copilot"
[providers.openai_whisper]
model = "gpt-transcribe"
"#
                ),
            )
            .unwrap();
            let config = Config::load_from(&path);
            let expected = if chain.contains("codex") {
                "codex"
            } else if chain.contains("claude_code") {
                "claude_code"
            } else {
                "ollama"
            };
            assert_eq!(config.chat.chain, [expected]);
            assert_eq!(config.transcribe.chain, ["parakeet"]);
            for name in ["agy", "copilot", "old-agy", "old-copilot"] {
                assert!(config.provider(name).is_none());
            }
            assert_eq!(
                std::fs::read_to_string(&token).unwrap(),
                "fake-private-saved-value"
            );
            let rewritten = std::fs::read_to_string(&path).unwrap();
            assert!(!rewritten.contains("kind = \"agy\""));
            assert!(!rewritten.contains("kind = \"copilot\""));
            assert!(!tidy(&mut rewritten.parse::<DocumentMut>().unwrap()));
        }
    }

    #[test]
    fn inline_legacy_aliases_migrate_before_the_provider_kind_is_deserialized() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join("config.toml");
        std::fs::write(
            &path,
            r#"providers = { old = { kind = "agy" } }
chat = { chain = ["old", "claude_code"] }
transcribe = { chain = ["openai_whisper"] }
"#,
        )
        .unwrap();
        let config = Config::load_from(&path);
        assert_eq!(config.chat.chain, ["claude_code"]);
        assert_eq!(config.transcribe.chain, ["parakeet"]);
        assert!(config.provider("old").is_none());
    }

    #[test]
    fn a_load_during_a_settings_save_tidies_in_memory_and_leaves_the_file_to_the_save() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join("config.toml");
        let text = "[providers.claude_code]\nmodel = \"sonnet\"\n";
        std::fs::write(&path, text).unwrap();
        let saving = edit::saving().unwrap();
        assert!(edit::saving().is_none());
        let config = Config::load_from(&path);
        assert_ne!(
            config.provider("claude_code").unwrap().model.as_deref(),
            Some("sonnet")
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
        drop(saving);
        Config::load_from(&path);
        assert_ne!(std::fs::read_to_string(&path).unwrap(), text);
    }

    #[test]
    fn a_retired_claude_model_goes_back_to_the_default() {
        let mut doc = "[providers.anthropic]\nmodel = \"claude-haiku-4-5\"\n[providers.openrouter]\nmodel = \"anthropic/claude-haiku-4.5\"\n[providers.claude_code]\nmodel = \"sonnet\"\n"
            .parse::<DocumentMut>()
            .unwrap();
        assert!(tidy(&mut doc));
        let cfg = Config::parse_with_built_ins(&doc.to_string()).unwrap();
        assert_eq!(
            cfg.provider("anthropic").unwrap().model.as_deref(),
            Some("claude-sonnet-5-5")
        );
        assert_eq!(
            cfg.provider("openrouter").unwrap().model.as_deref(),
            Some("openrouter/free")
        );
        assert_eq!(
            cfg.provider("claude_code").unwrap().model.as_deref(),
            Some("claude-sonnet-5-5")
        );
    }

    #[test]
    fn a_file_with_nothing_retired_is_left_byte_for_byte() {
        let text = Config::default_toml();
        let mut doc = text.parse::<DocumentMut>().unwrap();
        assert!(!tidy(&mut doc));
        assert_eq!(doc.to_string(), text);
    }

    #[test]
    fn an_empty_or_missing_chain_is_not_invented() {
        let mut doc = "[chat]\nchain = []\n".parse::<DocumentMut>().unwrap();
        assert!(!tidy(&mut doc));
        assert_eq!(doc.to_string(), "[chat]\nchain = []\n");
    }

    #[test]
    fn loading_an_old_file_rewrites_it_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        std::fs::write(&path, OLD).unwrap();
        let cfg = Config::load_from(&path);
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains("[providers"), "{on_disk}");
        assert!(!on_disk.contains("mistral"), "{on_disk}");
        assert!(cfg.provider("hf").is_none());
        assert!(cfg.provider("whisper_cpp").is_none());
        let modified = std::fs::metadata(&path).unwrap().modified().unwrap();
        Config::load_from(&path);
        assert_eq!(
            std::fs::metadata(&path).unwrap().modified().unwrap(),
            modified
        );
    }
}

use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::process::{self, Process, Watchdog, MOST_OUTPUT, QUEUED_MESSAGES};
use crate::ai::error::{ProviderError, ProviderResult};
use crate::ai::provider::{tokens_of, ChatProvider, ChatRequest, Image, Sink, Spent};
use crate::config::provider::{ProviderConfig, ProviderKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Agent {
    ClaudeCode,
    Codex,
}

impl Agent {
    pub fn of(cfg: &ProviderConfig) -> Option<Agent> {
        match cfg.kind {
            Some(ProviderKind::ClaudeCode) => Some(Agent::ClaudeCode),
            Some(ProviderKind::Codex) => Some(Agent::Codex),
            _ => None,
        }
    }

    pub fn program(self) -> &'static str {
        match self {
            Agent::ClaudeCode => "claude",
            Agent::Codex => "codex",
        }
    }

    pub fn kind(self) -> &'static str {
        match self {
            Agent::ClaudeCode => "Claude Code",
            Agent::Codex => "Codex",
        }
    }

    pub fn plan(self) -> &'static str {
        match self {
            Agent::ClaudeCode => "your Claude plan",
            Agent::Codex => "your ChatGPT plan",
        }
    }

    pub fn install(self) -> &'static str {
        match self {
            Agent::ClaudeCode => {
                "install Claude Code or the Claude app: https://claude.com/claude-code"
            }
            Agent::Codex => "install Codex or the ChatGPT app: https://github.com/openai/codex",
        }
    }

    pub fn sign_in(self) -> String {
        format!("choose {} in Writing AI and press Sign in", self.kind())
    }

    pub fn missing(self, provider: &str, bin: &str) -> String {
        format!("{provider}: `{bin}` is not installed; {}", self.install())
    }
}

pub fn locate(bin: &str) -> Option<PathBuf> {
    let given = Path::new(bin);
    if given.components().count() > 1 {
        return given.is_file().then(|| given.to_path_buf());
    }
    leo_core::paths::find(bin).or_else(|| in_app(bin))
}

const CODEX_APPS: [&str; 2] = ["ChatGPT.app", "Codex.app"];
const CODEX_INSIDE: [&str; 2] = [
    "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    "Contents/Resources/codex",
];
const CLAUDE_INSIDE: &[&str] = if cfg!(windows) {
    &["claude.exe"]
} else {
    &["claude.app/Contents/MacOS/claude", "claude"]
};
const CLAUDE_PACKAGES: [&str; 2] = ["Claude_pzs8sxrjxfjjc", "AnthropicPBC.Claude_fnn82j28hfe8t"];

fn in_app(bin: &str) -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let apps = [
            "/Applications".into(),
            dirs::home_dir()?.join("Applications"),
        ];
        match bin {
            "codex" => codex_in(&apps),
            "claude" if apps.iter().any(|dir| dir.join("Claude.app").is_dir()) => {
                claude_copy(&[dirs::data_dir()?])
            }
            _ => None,
        }
    } else if cfg!(windows) && bin == "claude" {
        claude_copy(&claude_roots(dirs::data_dir()?, &dirs::data_local_dir()?))
    } else {
        None
    }
}

fn codex_in(apps: &[PathBuf]) -> Option<PathBuf> {
    apps.iter()
        .flat_map(|dir| CODEX_APPS.map(|app| dir.join(app)))
        .flat_map(|app| CODEX_INSIDE.map(|inner| app.join(inner)))
        .find(|program| program.is_file())
}

fn claude_roots(roaming: PathBuf, local: &Path) -> Vec<PathBuf> {
    let packages = local.join("Packages");
    std::iter::once(roaming)
        .chain(CLAUDE_PACKAGES.map(|p| packages.join(p).join("LocalCache/Roaming")))
        .collect()
}

fn entries(dir: &Path) -> impl Iterator<Item = PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
}

fn claude_copy(roots: &[PathBuf]) -> Option<PathBuf> {
    roots
        .iter()
        .flat_map(|root| entries(&root.join("Claude/claude-code")))
        .filter_map(|dir| {
            let version: Vec<u64> = dir
                .file_name()?
                .to_str()?
                .split('.')
                .map(|part| part.parse().ok())
                .collect::<Option<_>>()?;
            Some((version, dir))
        })
        .flat_map(|(version, dir)| {
            let copies = entries(&dir).chain([dir.clone()]);
            copies
                .map(move |copy| (version.clone(), copy))
                .collect::<Vec<_>>()
        })
        .filter_map(|(version, copy)| {
            let verified = std::fs::metadata(copy.join(".verified")).ok()?;
            let program = CLAUDE_INSIDE
                .iter()
                .map(|inner| copy.join(inner))
                .find(|program| program.is_file())?;
            Some((version, verified.modified().ok(), program))
        })
        .max()
        .map(|(_, _, program)| program)
}

const CODEX_OFF: [&str; 19] = [
    "shell_tool",
    "browser_use",
    "browser_use_external",
    "browser_use_full_cdp_access",
    "computer_use",
    "in_app_browser",
    "in_app_local_automation",
    "apps",
    "image_generation",
    "goals",
    "multi_agent",
    "plugins",
    "remote_plugin",
    "skill_search",
    "skill_mcp_dependency_install",
    "tool_suggest",
    "hooks",
    "daemon_auto_start",
    "memories",
];

pub fn known_features(listing: &str) -> Vec<String> {
    let names: std::collections::BTreeSet<&str> = listing
        .lines()
        .filter_map(|l| l.split_whitespace().next())
        .collect();
    CODEX_OFF
        .iter()
        .filter(|f| names.contains(*f))
        .map(|f| f.to_string())
        .collect()
}

const PROBE_LIMIT: Duration = Duration::from_secs(8);

pub(crate) fn probe(program: &Path, args: &[&str]) -> ProviderResult<String> {
    probe_in(program, args, None)
}

fn probe_in(program: &Path, args: &[&str], cwd: Option<&Path>) -> ProviderResult<String> {
    let mut command = leo_core::children::quiet_command(program);
    command.args(args);
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    super::scoped_cli::plan_environment(&mut command);
    probe_command(command)
}

pub(crate) fn probe_command(command: Command) -> ProviderResult<String> {
    let (success, text) = probe_status(command)?;
    if success {
        Ok(text)
    } else {
        Err(ProviderError::Retryable(
            "The writing program could not be checked safely. Try again in a moment.".into(),
        ))
    }
}
fn probe_status(mut command: Command) -> ProviderResult<(bool, String)> {
    let failed = || {
        ProviderError::Retryable(
            "The writing program could not be checked safely. Try again in a moment.".into(),
        )
    };
    let (output, writer) = std::io::pipe().map_err(|_| failed())?;
    let errors = writer.try_clone().map_err(|_| failed())?;
    command.stdin(Stdio::null()).stdout(writer).stderr(errors);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let child = command.spawn().map_err(|_| failed())?;
    drop(command);
    let child = Process::new(child);
    let watch = Watchdog::start(&child, None, PROBE_LIMIT);
    let (text, exceeded) = process::output(output);
    if exceeded {
        child.stop();
    }
    let status = loop {
        let status = child
            .0
            .lock()
            .ok()
            .and_then(|mut c| c.as_mut().and_then(|c| c.try_wait().ok()))
            .flatten();
        if let Some(status) = status {
            break status;
        }
        if watch.remaining(PROBE_LIMIT).is_none() {
            child.stop();
            return Err(ProviderError::Retryable(
                "The writing program took too long to check. Try again in a moment.".into(),
            ));
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    if exceeded || watch.stalled.load(Ordering::Relaxed) {
        return Err(ProviderError::Retryable(
            "The writing program could not be checked safely. Try again in a moment.".into(),
        ));
    }
    Ok((status.success(), text))
}

type Stamp = (PathBuf, Option<std::time::SystemTime>);

fn stamp(program: &Path) -> Stamp {
    let path = std::fs::canonicalize(program).unwrap_or_else(|_| program.to_path_buf());
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    (path, modified)
}

pub(crate) fn codex_disables(program: &Path) -> ProviderResult<Vec<String>> {
    static KNOWN: std::sync::OnceLock<Mutex<std::collections::HashMap<Stamp, Vec<String>>>> =
        std::sync::OnceLock::new();
    let cache = KNOWN.get_or_init(Default::default);
    let key = stamp(program);
    if let Some(found) = cache.lock().ok().and_then(|c| c.get(&key).cloned()) {
        return Ok(found);
    }
    let found = probe(program, &["features", "list"]).and_then(|listing| {
        let found = known_features(&listing);
        if !found.iter().any(|f| f == "shell_tool") {
            return Err(ProviderError::Retryable(
                "Codex did not report its safety controls. Update Codex or the ChatGPT app, then try again.".into(),
            ));
        }
        Ok(found)
    })?;
    if let Ok(mut c) = cache.lock() {
        c.insert(key, found.clone());
    }
    Ok(found)
}

fn lists_isolation(help: &str) -> bool {
    let words: Vec<&str> = help.split_whitespace().collect();
    words.contains(&"--ignore-user-config") && words.contains(&"--ignore-rules")
}

fn codex_flags(program: &Path, sub: &str) -> bool {
    static KNOWN: std::sync::OnceLock<Mutex<std::collections::HashMap<(Stamp, String), bool>>> =
        std::sync::OnceLock::new();
    let cache = KNOWN.get_or_init(Default::default);
    let key = (stamp(program), sub.to_string());
    if let Some(found) = cache.lock().ok().and_then(|c| c.get(&key).copied()) {
        return found;
    }
    let Ok(help) = probe(program, &[sub, "--help"]) else {
        return false;
    };
    let found = lists_isolation(&help);
    if let Ok(mut c) = cache.lock() {
        c.insert(key, found);
    }
    found
}

fn scope_from_listing(listing: &str) -> ProviderResult<Vec<String>> {
    let unknown = || {
        ProviderError::Retryable(
            "Codex listed its tool servers in a form Leo does not know. Update Leo, then try again."
                .into(),
        )
    };
    let servers: Vec<serde_json::Value> = serde_json::from_str(listing).map_err(|_| unknown())?;
    let mut args = Vec::new();
    for server in &servers {
        let name = server["name"].as_str().ok_or_else(unknown)?;
        if server["enabled"].as_bool() == Some(false) {
            continue;
        }
        if name.is_empty()
            || !name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Err(ProviderError::Retryable(format!(
                "Codex has a tool server named \"{name}\" that Leo cannot switch off safely. Rename or remove it in Codex, then try again."
            )));
        }
        let transport = if server["transport"]["type"].as_str() == Some("streamable_http") {
            format!("mcp_servers.{name}.url=\"http://127.0.0.1:9/\"")
        } else {
            format!("mcp_servers.{name}.command=\"false\"")
        };
        args.extend([
            "-c".to_string(),
            format!("mcp_servers.{name}.enabled=false"),
            "-c".to_string(),
            transport,
        ]);
    }
    for setting in [
        "notify=[]",
        "otel.exporter=\"none\"",
        "otel.trace_exporter=\"none\"",
        "otel.metrics_exporter=\"none\"",
        "otel.log_user_prompt=false",
        "skills.include_instructions=false",
        "model_provider=\"openai\"",
        "web_search=\"cached\"",
    ] {
        args.extend(["-c".to_string(), setting.to_string()]);
    }
    Ok(args)
}

pub(crate) fn codex_scope(program: &Path, sub: &str, room: &Path) -> ProviderResult<Vec<String>> {
    if codex_flags(program, sub) {
        return Ok(vec!["--ignore-user-config".into(), "--ignore-rules".into()]);
    }
    let mut list: Vec<String> = codex_disables(program)?
        .into_iter()
        .flat_map(|feature| ["--disable".to_string(), feature])
        .collect();
    list.extend(["mcp", "list", "--json"].map(String::from));
    let refs: Vec<&str> = list.iter().map(String::as_str).collect();
    let text = probe_in(program, &refs, Some(room)).map_err(|_| {
        ProviderError::Retryable(
            "Codex's tool servers could not be listed. Update Codex, or run `codex mcp list`, then try again."
                .into(),
        )
    })?;
    scope_from_listing(&text)
}

pub(crate) fn stop_all(child: &mut std::process::Child) {
    leo_core::children::stop_tree(child);
}

pub const QUIET_LIMIT: Duration = Duration::from_secs(180);
pub const TOTAL_LIMIT: Duration = Duration::from_secs(15 * 60);
const EXIT_GRACE: Duration = Duration::from_secs(2);

struct Watched<R> {
    inner: R,
    last: Arc<Mutex<Instant>>,
}

impl<R: Read> Read for Watched<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        if n > 0 {
            if let Ok(mut last) = self.last.lock() {
                *last = Instant::now();
            }
        }
        Ok(n)
    }
}

pub struct AgentCli {
    name: String,
    agent: Agent,
    bin: String,
    model: Option<String>,
    effort: Option<String>,
    no_tools: bool,
    quiet_limit: Duration,
    total_limit: Duration,
    spent: Mutex<Option<Spent>>,
}

impl AgentCli {
    pub fn new(name: String, agent: Agent, cfg: &ProviderConfig) -> Self {
        AgentCli {
            name,
            agent,
            bin: cfg
                .bin
                .clone()
                .filter(|b| !b.trim().is_empty())
                .unwrap_or_else(|| agent.program().to_string()),
            model: cfg.model.clone().filter(|m| !m.trim().is_empty()),
            effort: crate::config::choice::effort_for(
                match agent {
                    Agent::Codex => "codex",
                    Agent::ClaudeCode => "claude_code",
                },
                cfg.model.as_deref().unwrap_or(""),
                cfg.effort.as_deref(),
            ),
            no_tools: cfg.no_tools,
            quiet_limit: QUIET_LIMIT,
            total_limit: TOTAL_LIMIT,
            spent: Mutex::new(None),
        }
    }

    pub fn with_limits(mut self, quiet: Duration, total: Duration) -> Self {
        self.quiet_limit = quiet;
        self.total_limit = total;
        self
    }

    pub fn arguments(
        &self,
        req: &ChatRequest,
        images: &[Image],
        scope: &[String],
        disables: &[String],
        files: &[PathBuf],
    ) -> (Vec<String>, String) {
        let mut args: Vec<String> = Vec::new();
        let input = match self.agent {
            Agent::ClaudeCode => {
                args.extend(["-p", "--safe-mode"].map(String::from));
                if self.no_tools {
                    args.extend(["--tools", ""].map(String::from));
                } else {
                    args.extend(
                        ["--tools", "WebSearch", "--allowedTools", "WebSearch"].map(String::from),
                    );
                }
                args.extend(
                    [
                        "--no-session-persistence",
                        "--output-format",
                        "stream-json",
                        "--include-partial-messages",
                        "--verbose",
                    ]
                    .map(String::from),
                );
                if let Some(model) = &self.model {
                    args.extend(["--model".to_string(), model.clone()]);
                }
                if let Some(effort) = &self.effort {
                    args.extend(["--effort".to_string(), effort.clone()]);
                }
                if images.is_empty() {
                    req.prompt.clone()
                } else {
                    use base64::Engine;
                    args.extend(["--input-format".to_string(), "stream-json".to_string()]);
                    let mut content: Vec<serde_json::Value> = images
                        .iter()
                        .map(|image| {
                            serde_json::json!({
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": image.mime,
                                    "data": base64::engine::general_purpose::STANDARD.encode(&image.bytes),
                                },
                            })
                        })
                        .collect();
                    content.push(serde_json::json!({ "type": "text", "text": req.prompt }));
                    format!(
                        "{}\n",
                        serde_json::json!({ "type": "user", "message": { "role": "user", "content": content } })
                    )
                }
            }
            Agent::Codex => {
                args.extend(
                    [
                        "exec",
                        "--skip-git-repo-check",
                        "--ephemeral",
                        "--sandbox",
                        "read-only",
                        "--color",
                        "never",
                        "--json",
                    ]
                    .map(String::from),
                );
                args.extend(scope.iter().cloned());
                args.extend(["-c".into(), "skills.include_instructions=false".into()]);
                if self.no_tools {
                    args.extend(["-c".into(), "web_search=\"disabled\"".into()]);
                }
                if let Some(model) = &self.model {
                    args.extend(["--model".to_string(), model.clone()]);
                }
                if let Some(effort) = &self.effort {
                    args.extend([
                        "-c".to_string(),
                        format!("model_reasoning_effort=\"{effort}\""),
                    ]);
                }
                for feature in disables {
                    args.extend(["--disable".to_string(), feature.clone()]);
                }
                for file in files {
                    args.extend(["-i".to_string(), file.display().to_string()]);
                }
                args.push("-".to_string());
                match &req.system {
                    Some(system) => format!("{system}\n\n{}", req.prompt),
                    None => req.prompt.clone(),
                }
            }
        };
        (args, input)
    }

    fn image_files(&self, room: &Path, images: &[Image]) -> ProviderResult<Vec<PathBuf>> {
        if self.agent != Agent::Codex {
            return Ok(Vec::new());
        }
        let mut files = Vec::new();
        for (i, image) in images.iter().enumerate() {
            let path = room.join(format!("image-{i}.{}", image.extension()));
            let written = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
                .and_then(|mut f| f.write_all(&image.bytes));
            written.map_err(|e| {
                ProviderError::Retryable(format!(
                    "{}: could not hand the image over: {e}",
                    self.name
                ))
            })?;
            files.push(path);
        }
        Ok(files)
    }

    pub(crate) fn room(&self) -> ProviderResult<tempfile::TempDir> {
        let mut builder = tempfile::Builder::new();
        builder.prefix(crate::ai::WRITING_ROOM);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(std::fs::Permissions::from_mode(0o700));
        }
        builder.tempdir().map_err(|e| {
            ProviderError::Retryable(format!(
                "{}: could not make a private folder to run in: {e}",
                self.name
            ))
        })
    }
}

fn instructions_failed() -> ProviderError {
    ProviderError::Retryable(
        "Leo could not prepare private writing instructions. Check free space and try again."
            .into(),
    )
}

fn instructions_file(
    room: &Path,
    system: &str,
    suffix: &str,
) -> ProviderResult<tempfile::NamedTempFile> {
    let write = || {
        let mut file = tempfile::Builder::new()
            .prefix("instructions-")
            .suffix(suffix)
            .tempfile_in(room)?;
        file.write_all(system.as_bytes())?;
        file.as_file().sync_all()?;
        Ok::<_, std::io::Error>(file)
    };
    write().map_err(|_| instructions_failed())
}

fn last_words(text: &str) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = lines[lines.len().saturating_sub(3)..].join(" ");
    let chars: Vec<char> = tail.chars().collect();
    if chars.len() > 300 {
        chars[chars.len() - 300..].iter().collect()
    } else {
        tail
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Heard {
    pub answer: String,
    pub pages: Vec<String>,
    pub result: Option<(bool, String)>,
    pub usage: Option<crate::usage::Usage>,
    pub model: Option<String>,
    pub tokens: Option<(u64, u64)>,
    pub cache: u64,
    pub exceeded: bool,
}

pub fn codex_banner(stderr: &str) -> (Option<String>, Option<String>, Option<u64>) {
    let mut model = None;
    let mut effort = None;
    let mut tokens = None;
    let mut lines = stderr.lines().map(str::trim).peekable();
    while let Some(line) = lines.next() {
        if let Some(rest) = line.strip_prefix("model:") {
            model = Some(rest.trim().to_string()).filter(|m| !m.is_empty());
        } else if let Some(rest) = line.strip_prefix("reasoning effort:") {
            effort = Some(rest.trim().to_string()).filter(|e| !e.is_empty() && e != "none");
        } else if let Some(rest) = line.strip_prefix("tokens used") {
            let digits = |s: &str| s.chars().filter(char::is_ascii_digit).collect::<String>();
            let mut found = digits(rest);
            if found.is_empty() {
                found = lines.peek().map(|next| digits(next)).unwrap_or_default();
            }
            tokens = found.parse().ok().or(tokens);
        }
    }
    (model, effort, tokens)
}

const MOST_PAGES: usize = 12;

fn visit(heard: &mut Heard, url: &serde_json::Value) {
    if let Some(url) = url
        .as_str()
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
    {
        if heard.pages.len() < MOST_PAGES && !heard.pages.iter().any(|seen| seen == url) {
            heard.pages.push(url.to_string());
        }
    }
}

pub(crate) fn pages_of(event: &serde_json::Value, heard: &mut Heard) {
    let found = &event["tool_use_result"]["results"];
    for result in found.as_array().into_iter().flatten() {
        for page in result["content"].as_array().into_iter().flatten() {
            visit(heard, &page["url"]);
        }
    }
    let item = if event["item"].is_object() {
        &event["item"]
    } else {
        &event["params"]["item"]
    };
    if matches!(item["type"].as_str(), Some("web_search" | "webSearch")) {
        visit(heard, &item["action"]["url"]);
    }
}

pub fn hear(line: &str, heard: &mut Heard, sink: Sink<'_>) -> bool {
    let Ok(event) = serde_json::from_str::<serde_json::Value>(line) else {
        return false;
    };
    pages_of(&event, heard);
    match event["type"].as_str() {
        Some("item.completed") if event["item"]["type"] == "agent_message" => {
            if let Some(text) = event["item"]["text"].as_str() {
                if !heard.answer.is_empty() {
                    heard.answer.push_str("\n\n");
                    sink("\n\n");
                }
                heard.answer.push_str(text);
                sink(text);
            }
            false
        }
        Some("turn.completed") => {
            let usage = &event["usage"];
            if let (Some(input), Some(output)) = (
                usage["input_tokens"].as_u64(),
                usage["output_tokens"].as_u64(),
            ) {
                heard.tokens = Some((input, output));
                heard.cache = usage["cached_input_tokens"].as_u64().unwrap_or(0);
            }
            true
        }
        Some("turn.failed" | "error") => {
            let message = event["error"]["message"]
                .as_str()
                .or_else(|| event["message"].as_str())
                .unwrap_or("The writing program could not finish. Try again.");
            heard.result = Some((true, message.into()));
            true
        }
        Some("stream_event") => {
            let delta = &event["event"]["delta"];
            if event["event"]["type"] == "content_block_delta" && delta["type"] == "text_delta" {
                if let Some(text) = delta["text"].as_str() {
                    heard.answer.push_str(text);
                    sink(text);
                }
            }
            false
        }
        Some("system") if event["subtype"] == "init" => {
            heard.model = event["model"].as_str().map(str::to_string);
            false
        }
        Some("rate_limit_event") => {
            if let Some(usage) =
                crate::usage::from_claude(&event["rate_limit_info"], chrono::Utc::now())
            {
                heard.usage = Some(usage);
            }
            false
        }
        Some("result") => {
            let failed = event["is_error"].as_bool().unwrap_or(false)
                || event["subtype"].as_str().is_some_and(|s| s != "success");
            let said = event["result"].as_str().unwrap_or_default().to_string();
            heard.result = Some((failed, said));
            let usage = &event["usage"];
            let input = [
                "input_tokens",
                "cache_read_input_tokens",
                "cache_creation_input_tokens",
            ]
            .iter()
            .filter_map(|k| usage[*k].as_u64())
            .sum::<u64>();
            if let Some(output) = usage["output_tokens"].as_u64() {
                heard.tokens = Some((input, output));
                heard.cache = usage["cache_read_input_tokens"].as_u64().unwrap_or(0);
            }
            true
        }
        _ => false,
    }
}

pub struct ClaudeSession {
    name: String,
    bin: String,
    child: Process,
    stdin: Option<std::process::ChildStdin>,
    lines: std::sync::mpsc::Receiver<super::mcp::Incoming>,
    quiet: Duration,
    total_limit: Duration,
    model: Option<String>,
    effort: Option<String>,
    native: bool,
    _bridge: Option<super::mcp::Bridge>,
    _room: tempfile::TempDir,
}

pub struct Control<'a> {
    pub stopped: &'a dyn Fn() -> bool,
    pub tools_done: &'a dyn Fn() -> bool,
    pub most_calls: usize,
}

impl ClaudeSession {
    pub fn native(&self) -> bool {
        self.native
    }

    #[cfg(test)]
    pub fn say(&mut self, text: &str, sink: Sink<'_>) -> ProviderResult<(String, Spent)> {
        self.say_with(
            text,
            sink,
            &mut |_, _| "That did not work: no tools are offered here.".to_string(),
            &mut || {},
        )
    }

    #[cfg(test)]
    pub fn say_with(
        &mut self,
        text: &str,
        sink: Sink<'_>,
        call: &mut dyn FnMut(&str, &serde_json::Value) -> String,
        gap: &mut dyn FnMut(),
    ) -> ProviderResult<(String, Spent)> {
        let stop = leo_core::children::current_stop();
        self.say_controlled(
            text,
            sink,
            call,
            gap,
            Control {
                stopped: &|| stop.as_ref().is_some_and(leo_core::children::Stop::asked),
                tools_done: &|| false,
                most_calls: 12,
            },
        )
    }

    pub fn say_controlled(
        &mut self,
        text: &str,
        sink: Sink<'_>,
        call: &mut dyn FnMut(&str, &serde_json::Value) -> String,
        gap: &mut dyn FnMut(),
        control: Control<'_>,
    ) -> ProviderResult<(String, Spent)> {
        let watch = Watchdog::start(&self.child, Some(self.quiet), self.total_limit);
        let mut calls = 0usize;
        let mut limited = false;
        let mut idle = Instant::now();
        let message = serde_json::json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "text", "text": text }] },
        });
        let stdin = self.stdin.as_mut().ok_or_else(|| {
            ProviderError::Retryable(format!("{}: the session has ended", self.name))
        })?;
        writeln!(stdin, "{message}")
            .and_then(|_| stdin.flush())
            .map_err(|e| {
                ProviderError::Retryable(format!("{}: the session ended: {e}", self.name))
            })?;
        let mut heard = Heard::default();
        let mut bytes = 0usize;
        loop {
            if (control.stopped)() {
                self.child.stop();
                return Err(ProviderError::Retryable("The answer was stopped.".into()));
            }
            let Some(wait) = watch.remaining(self.quiet.saturating_sub(idle.elapsed())) else {
                self.child.stop();
                return Err(ProviderError::Retryable(format!(
                    "{}: claude stopped answering and was stopped",
                    self.name
                )));
            };
            match self.lines.recv_timeout(wait.min(Duration::from_millis(50))) {
                Ok(super::mcp::Incoming::Line(line)) => {
                    bytes = bytes.saturating_add(line.len());
                    if bytes > MOST_OUTPUT {
                        self.child.stop();
                        return Err(ProviderError::Retryable(format!(
                            "{}: claude sent too much output. Try a smaller request.",
                            self.name
                        )));
                    }
                    watch.touch();
                    idle = Instant::now();
                    if hear(&line, &mut heard, sink) {
                        break;
                    }
                }
                Ok(super::mcp::Incoming::Call { name, args, reply }) => {
                    watch.touch();
                    idle = Instant::now();
                    if limited {
                        self.child.stop();
                        return Err(ProviderError::Retryable("The writing program kept requesting tools after its limit. Try a smaller request.".into()));
                    }
                    if !heard.answer.trim().is_empty() {
                        gap();
                        heard.answer.clear();
                    }
                    let result = if calls >= control.most_calls || (control.tools_done)() {
                        limited = true;
                        super::NO_MORE_TOOLS.to_string()
                    } else {
                        calls += 1;
                        call(&name, &args)
                    };
                    let _ = reply.send(result);
                }
                Ok(super::mcp::Incoming::Failed) => {
                    self.child.stop();
                    return Err(ProviderError::Retryable(format!(
                        "{}: claude sent unreadable or excessive output. Try a smaller request.",
                        self.name
                    )));
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if idle.elapsed() < self.quiet && watch.remaining(self.quiet).is_some() {
                        continue;
                    }
                    self.child.stop();
                    return Err(ProviderError::Retryable(format!(
                        "{}: claude stopped answering and was stopped",
                        self.name
                    )));
                }
                Ok(super::mcp::Incoming::Ended)
                | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    self.child.stop();
                    let why = if watch.stalled.load(Ordering::Relaxed) {
                        "claude stopped answering and was stopped"
                    } else {
                        "claude ended the session"
                    };
                    return Err(ProviderError::Retryable(format!("{}: {why}", self.name)));
                }
            }
        }
        if let Some(usage) = heard.usage.clone() {
            crate::usage::save(&self.name, usage);
        }
        if heard.model.is_some() {
            self.model = heard.model.clone();
        }
        let answer = match &heard.result {
            Some((true, said)) => {
                return Err(ProviderError::Retryable(format!(
                    "{}: claude stopped: {}",
                    self.name,
                    note_sign_in(Agent::ClaudeCode, &self.bin, &last_words(said))
                )));
            }
            Some((false, said)) if heard.answer.trim().is_empty() => said.trim().to_string(),
            _ => heard.answer.trim().to_string(),
        };
        let (input, output, estimated) = match heard.tokens {
            Some((input, output)) => (input, output, false),
            None => (
                tokens_of(text.chars().count()),
                tokens_of(answer.chars().count()),
                true,
            ),
        };
        if !answer.trim().is_empty() {
            answered(&self.bin);
        }
        Ok((
            answer,
            Spent {
                model: self.model.clone(),
                effort: self.effort.clone(),
                input,
                output,
                estimated,
                cached: heard.cache,
                pages: heard.pages,
            },
        ))
    }
}

impl Drop for ClaudeSession {
    fn drop(&mut self) {
        self.stdin.take();
        self.child.stop();
    }
}

impl AgentCli {
    pub fn provider_name(&self) -> &str {
        &self.name
    }

    pub fn bin(&self) -> &str {
        &self.bin
    }

    pub fn model(&self) -> Option<&str> {
        self.model.as_deref()
    }

    pub fn effort(&self) -> Option<&str> {
        self.effort.as_deref()
    }

    pub fn quiet_limit(&self) -> Duration {
        self.quiet_limit
    }

    pub fn total_limit(&self) -> Duration {
        self.total_limit
    }

    fn session_arguments_with(
        &self,
        system_file: &Path,
        bridge: Option<&Path>,
        web: bool,
    ) -> Vec<String> {
        let allowed: Vec<String> = [
            web.then(|| "WebSearch".to_string()),
            bridge.map(|_| format!("mcp__{}", super::mcp::SERVER)),
        ]
        .into_iter()
        .flatten()
        .collect();
        let isolation: &[&str] = match bridge {
            Some(_) => &["--setting-sources", "", "--disable-slash-commands"],
            None => &["--safe-mode"],
        };
        let mut args: Vec<String> = ["-p"]
            .iter()
            .chain(isolation)
            .map(|a| a.to_string())
            .collect();
        args.extend(["--tools", if web { "WebSearch" } else { "" }].map(String::from));
        if !allowed.is_empty() {
            args.extend(["--allowedTools".to_string(), allowed.join(" ")]);
        }
        args.extend(
            [
                "--no-session-persistence",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--verbose",
            ]
            .map(String::from),
        );
        if let Some(model) = &self.model {
            args.extend(["--model".to_string(), model.clone()]);
        }
        if let Some(effort) = &self.effort {
            args.extend(["--effort".to_string(), effort.clone()]);
        }
        if let Some(bridge) = bridge {
            args.extend([
                "--mcp-config".to_string(),
                bridge.display().to_string(),
                "--strict-mcp-config".to_string(),
            ]);
        }
        args.extend([
            "--system-prompt-file".to_string(),
            system_file.display().to_string(),
        ]);
        args
    }

    pub fn claude_session(&self, system: &str, web: bool) -> ProviderResult<ClaudeSession> {
        self.claude_session_with(system, Vec::new(), web)
    }

    pub fn claude_native(
        &self,
        system: &str,
        tools: Vec<super::mcp::Tool>,
        web: bool,
    ) -> ProviderResult<ClaudeSession> {
        self.claude_session_with(system, tools, web)
    }

    fn claude_session_with(
        &self,
        system: &str,
        tools: Vec<super::mcp::Tool>,
        web: bool,
    ) -> ProviderResult<ClaudeSession> {
        let program =
            locate(&self.bin).ok_or_else(|| ProviderError::Retryable(self.unavailable_reason()))?;
        let room = self.room()?;
        let system_file = instructions_file(room.path(), system, ".md")?
            .keep()
            .map_err(|_| instructions_failed())?
            .1;
        let (tx, lines) = std::sync::mpsc::sync_channel(QUEUED_MESSAGES);
        let bridge = if tools.is_empty() {
            None
        } else {
            Some(super::mcp::Bridge::start(tools, tx.clone()).map_err(|e| {
                ProviderError::Retryable(format!("{}: could not offer leo's tools: {e}", self.name))
            })?)
        };
        let mcp_file = match &bridge {
            Some(bridge) => Some(
                instructions_file(room.path(), &bridge.config(), ".json")?
                    .keep()
                    .map_err(|_| instructions_failed())?
                    .1,
            ),
            None => None,
        };
        let mut command = leo_core::children::quiet_command(program);
        command
            .args(self.session_arguments_with(&system_file, mcp_file.as_deref(), web))
            .current_dir(room.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        super::scoped_cli::plan_environment(&mut command);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut child = command.spawn().map_err(|e| {
            ProviderError::Retryable(format!("{}: could not run {}: {e}", self.name, self.bin))
        })?;
        leo_core::children::mark(child.id(), self.agent.kind());
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let child = Process::new(child);
        let stdout = stdout.ok_or_else(|| {
            ProviderError::Retryable(format!("{}: could not read {}", self.name, self.bin))
        })?;
        process::lines(stdout, tx, |line| {
            Some(match line {
                Ok(Some(line)) => super::mcp::Incoming::Line(line),
                Ok(None) => super::mcp::Incoming::Ended,
                Err(_) => super::mcp::Incoming::Failed,
            })
        });
        Ok(ClaudeSession {
            name: self.name.clone(),
            bin: self.bin.clone(),
            child,
            stdin,
            lines,
            quiet: self.quiet_limit,
            total_limit: self.total_limit,
            model: self.model.clone(),
            effort: self.effort.clone(),
            native: bridge.is_some(),
            _bridge: bridge,
            _room: room,
        })
    }

    fn run(&self, req: &ChatRequest, images: &[Image], sink: Sink<'_>) -> ProviderResult<String> {
        let stop = leo_core::children::current_stop();
        self.run_controlled(req, images, sink, &|| {
            stop.as_ref().is_some_and(leo_core::children::Stop::asked)
        })
    }

    pub(crate) fn controlled(
        &self,
        req: &ChatRequest,
        sink: Sink<'_>,
        stopped: &dyn Fn() -> bool,
    ) -> ProviderResult<String> {
        let stop = leo_core::children::current_stop();
        self.run_controlled(req, &[], sink, &|| {
            stopped() || stop.as_ref().is_some_and(leo_core::children::Stop::asked)
        })
    }

    fn run_controlled(
        &self,
        req: &ChatRequest,
        images: &[Image],
        sink: Sink<'_>,
        stopped: &dyn Fn() -> bool,
    ) -> ProviderResult<String> {
        if stopped() {
            return Err(ProviderError::Fatal("The answer was stopped.".into()));
        }
        let program =
            locate(&self.bin).ok_or_else(|| ProviderError::Retryable(self.unavailable_reason()))?;
        let room = self.room()?;
        let (disables, scope) = match self.agent {
            Agent::Codex => (
                codex_disables(&program)?,
                codex_scope(&program, "exec", room.path())?,
            ),
            Agent::ClaudeCode => (Vec::new(), Vec::new()),
        };
        let files = self.image_files(room.path(), images)?;
        let instructions = req
            .system
            .as_ref()
            .map(|system| instructions_file(room.path(), system, ".md"))
            .transpose()?;
        let material = ChatRequest {
            system: if instructions.is_some() {
                None
            } else {
                req.system.clone()
            },
            prompt: req.prompt.clone(),
            temperature: req.temperature,
            max_tokens: req.max_tokens,
        };
        let (mut args, input) = self.arguments(&material, images, &scope, &disables, &files);
        if let Some(file) = &instructions {
            match self.agent {
                Agent::Codex => {
                    args.pop();
                    args.extend([
                        "-c".into(),
                        format!(
                            "model_instructions_file={}",
                            serde_json::to_string(&file.path().to_string_lossy()).map_err(
                                |_| {
                                    ProviderError::Retryable(
                                        "Leo could not prepare private writing instructions. Try again."
                                            .into(),
                                    )
                                }
                            )?
                        ),
                        "-".into(),
                    ]);
                }
                Agent::ClaudeCode => args.extend([
                    "--system-prompt-file".into(),
                    file.path().display().to_string(),
                ]),
            }
        }
        match self.spawn(&program, room.path(), &args, input.clone(), sink, stopped) {
            Err(ProviderError::Retryable(message))
                if !stopped() && (message == self.no_answer() || message == self.stalled()) =>
            {
                self.spawn(&program, room.path(), &args, input, sink, stopped)
            }
            other => other,
        }
    }

    fn note_spent(&self, heard: &Heard, stderr: &str, asked: usize, answer: &str) {
        let (banner_model, banner_effort, banner_tokens) = match self.agent {
            Agent::Codex => codex_banner(stderr),
            Agent::ClaudeCode => (None, None, None),
        };
        let mut spent = Spent {
            model: heard
                .model
                .clone()
                .or(banner_model)
                .or_else(|| self.model.clone()),
            effort: self.effort.clone().or(banner_effort),
            input: tokens_of(asked),
            output: tokens_of(answer.chars().count()),
            estimated: true,
            pages: heard.pages.clone(),
            ..Spent::default()
        };
        if let Some((input, output)) = heard.tokens {
            (spent.input, spent.output, spent.estimated) = (input, output, false);
            spent.cached = heard.cache;
        } else if let Some(total) = banner_tokens {
            spent.output = spent.output.min(total);
            spent.input = total - spent.output;
            spent.estimated = false;
        }
        if let Ok(mut slot) = self.spent.lock() {
            *slot = Some(spent);
        }
    }

    fn stalled(&self) -> String {
        format!(
            "{}: {} stopped answering and was stopped",
            self.name, self.bin
        )
    }

    fn no_answer(&self) -> String {
        format!("{}: {} gave no answer", self.name, self.bin)
    }

    pub(crate) fn spawn(
        &self,
        program: &Path,
        room: &Path,
        args: &[String],
        input: String,
        sink: Sink<'_>,
        stopped: &dyn Fn() -> bool,
    ) -> ProviderResult<String> {
        let mut command = leo_core::children::quiet_command(program);
        command
            .args(args)
            .current_dir(room)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
            unsafe {
                command.pre_exec(|| {
                    libc::umask(0o077);
                    Ok(())
                });
            }
        }
        super::scoped_cli::plan_environment(&mut command);
        let input_len = input.chars().count();
        let mut child = command.spawn().map_err(|e| {
            ProviderError::Retryable(format!("{}: could not run {}: {e}", self.name, self.bin))
        })?;
        leo_core::children::mark(child.id(), self.agent.kind());
        let stdin = child.stdin.take();
        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        let child = Process::new(child);
        let watch = Watchdog::start(
            &child,
            (self.agent == Agent::ClaudeCode).then_some(self.quiet_limit),
            self.total_limit,
        );
        let writer = std::thread::spawn(move || {
            if let Some(mut stdin) = stdin {
                let _ = stdin.write_all(input.as_bytes());
            }
        });
        let stderr = stderr.map(|inner| Watched {
            inner,
            last: Arc::clone(&watch.last),
        });
        let errors = {
            let child = Arc::clone(&child.0);
            std::thread::spawn(move || {
                let result = stderr.map(process::output).unwrap_or_default();
                if result.1 {
                    process::signal(&child);
                }
                result
            })
        };
        let stdout = stdout.map(|inner| Watched {
            inner,
            last: Arc::clone(&watch.last),
        });
        let (messages, lines) = std::sync::mpsc::sync_channel(QUEUED_MESSAGES);
        let reader = stdout.map(|stdout| process::lines(stdout, messages, Some));
        let mut heard = Heard::default();
        let mut bytes = 0usize;
        let mut finished = None;
        let mut forced = false;
        loop {
            if stopped() || watch.stalled.load(Ordering::Relaxed) {
                child.stop();
                break;
            }
            if finished.is_some_and(|at: Instant| at.elapsed() >= EXIT_GRACE) {
                break;
            }
            match lines.recv_timeout(Duration::from_millis(50)) {
                Ok(Ok(Some(line))) => {
                    bytes = bytes.saturating_add(line.len());
                    if bytes > MOST_OUTPUT {
                        heard.exceeded = finished.is_none();
                        forced = finished.is_some();
                        break;
                    }
                    if hear(&line, &mut heard, sink) && finished.is_none() {
                        finished = Some(Instant::now());
                    }
                }
                Ok(Ok(None)) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                Ok(Err(_)) => {
                    heard.exceeded = finished.is_none();
                    forced = finished.is_some();
                    break;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
        drop(lines);
        if heard.exceeded || forced {
            child.stop();
        }
        let status = loop {
            if stopped() {
                child.stop();
                break Err(ProviderError::Fatal("The answer was stopped.".into()));
            }
            if !forced && finished.is_some_and(|at: Instant| at.elapsed() >= EXIT_GRACE) {
                child.stop();
                forced = true;
            }
            let waited = child
                .0
                .lock()
                .map_err(|_| {
                    ProviderError::Retryable(format!("{}: {} did not finish", self.name, self.bin))
                })
                .and_then(|mut guard| {
                    guard
                        .as_mut()
                        .ok_or_else(|| {
                            ProviderError::Retryable(format!(
                                "{}: {} has stopped",
                                self.name, self.bin
                            ))
                        })?
                        .try_wait()
                        .map_err(|e| {
                            ProviderError::Retryable(format!(
                                "{}: {} did not finish: {e}",
                                self.name, self.bin
                            ))
                        })
                });
            match waited {
                Ok(Some(status)) => break Ok(status),
                Ok(None) => std::thread::sleep(Duration::from_millis(10)),
                Err(err) => break Err(err),
            }
        };
        let _ = writer.join();
        let (stderr, exceeded) = if forced {
            let deadline = Instant::now() + Duration::from_millis(500);
            while !errors.is_finished() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
            let stderr = if errors.is_finished() {
                errors.join().unwrap_or_default().0
            } else {
                String::new()
            };
            (stderr, false)
        } else {
            if let Some(reader) = reader {
                let _ = reader.join();
            }
            errors.join().unwrap_or_default()
        };
        let status = status?;
        if watch.stalled.load(Ordering::Relaxed) {
            return Err(ProviderError::Retryable(self.stalled()));
        }
        if heard.exceeded || exceeded {
            return Err(ProviderError::Retryable(format!(
                "{}: {} sent too much or unreadable output. Try a smaller request.",
                self.name, self.bin
            )));
        }
        if let Some(usage) = heard.usage.clone() {
            crate::usage::save(&self.name, usage);
        }
        let failed_in_result = matches!(heard.result, Some((true, _)));
        if (!status.success() && !forced) || failed_in_result {
            let told = match &heard.result {
                Some((true, said)) if !said.trim().is_empty() => last_words(said),
                _ => last_words(&stderr),
            };
            let said = if told.is_empty() {
                format!("{}.", last_words(&heard.answer).trim_end_matches('.'))
            } else {
                note_sign_in(self.agent, &self.bin, &told)
            };
            return Err(ProviderError::Retryable(format!(
                "{}: {} stopped ({status}): {said}",
                self.name, self.bin
            )));
        }
        let mut answer = heard.answer.trim().to_string();
        if answer.is_empty() {
            if let Some((false, said)) = &heard.result {
                answer = said.trim().to_string();
            }
        }
        if answer.is_empty() {
            return Err(ProviderError::Retryable(self.no_answer()));
        }
        self.note_spent(&heard, &stderr, input_len, &answer);
        answered(&self.bin);
        Ok(answer)
    }
}

impl ChatProvider for AgentCli {
    fn complete(&self, req: &ChatRequest) -> ProviderResult<String> {
        self.run(req, &[], &mut |_| {})
    }

    fn complete_streaming(&self, req: &ChatRequest, sink: Sink<'_>) -> ProviderResult<String> {
        self.run(req, &[], sink)
    }

    fn complete_until(
        &self,
        req: &ChatRequest,
        stopped: &dyn Fn() -> bool,
    ) -> ProviderResult<String> {
        self.controlled(req, &mut |_| {}, stopped)
    }

    fn complete_streaming_until(
        &self,
        req: &ChatRequest,
        sink: Sink<'_>,
        stopped: &dyn Fn() -> bool,
    ) -> ProviderResult<String> {
        self.controlled(req, sink, stopped)
    }

    fn complete_with_images(&self, req: &ChatRequest, images: &[Image]) -> ProviderResult<String> {
        self.run(req, images, &mut |_| {})
    }

    fn available(&self) -> bool {
        locate(&self.bin).is_some()
    }

    fn name(&self) -> &str {
        &self.name
    }

    fn spent(&self) -> Option<Spent> {
        self.spent.lock().ok().and_then(|slot| slot.clone())
    }

    fn unavailable_reason(&self) -> String {
        self.agent.missing(&self.name, &self.bin)
    }
}

fn auth_probe(agent: Agent, bin: &str) -> Option<(bool, String)> {
    let mut command = leo_core::children::quiet_command(locate(bin)?);
    super::scoped_cli::plan_environment(&mut command);
    command.args(match agent {
        Agent::Codex => vec!["login", "status"],
        Agent::ClaudeCode => vec!["auth", "status", "--json"],
    });
    command
        .current_dir(std::env::temp_dir())
        .env("NO_COLOR", "1");
    probe_status(command).ok()
}

fn signed_out(said: &str) -> bool {
    let said = said.to_lowercase();
    said.split(|c: char| !(c.is_alphanumeric() || c == ',' || c == '.'))
        .any(|word| word.trim_matches(['.', ',']) == "401")
        || [
            "not logged in",
            "not signed in",
            "logged out",
            "signed out",
            "sign in again",
            "signing in again",
            "/login",
            "codex login",
            "unauthorized",
            "failed to authenticate",
            "authentication token",
            "authentication_error",
        ]
        .iter()
        .any(|marker| said.contains(marker))
}

static REFUSED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

pub(super) fn note_sign_in(agent: Agent, bin: &str, said: &str) -> String {
    let said = said.trim().trim_end_matches('.');
    if !signed_out(said) {
        return format!("{said}.");
    }
    REFUSED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(bin.to_string());
    format!("{said}. If it is not signed in, {}.", agent.sign_in())
}

pub(super) fn answered(bin: &str) {
    REFUSED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(bin);
    SIGN_INS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|(was, signed, _)| was != bin || *signed);
}

pub fn refused(bin: &str) -> bool {
    REFUSED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains(bin)
}

const SIGN_IN_FRESH: Duration = Duration::from_secs(600);
static SIGN_INS: Mutex<Vec<(String, bool, Instant)>> = Mutex::new(Vec::new());

static AUTH_METHODS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

fn claude_method(text: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()?
        .get("authMethod")?
        .as_str()
        .map(str::to_string)
}

pub fn auth_method(bin: &str) -> Option<String> {
    AUTH_METHODS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .find(|(was, _)| was == bin)
        .map(|(_, method)| method.clone())
}

pub fn auth_words(method: &str) -> Option<&'static str> {
    match method {
        "claude.ai" => Some("your Claude plan"),
        "oauth_token" => Some("a Claude token"),
        "api_key" | "api_key_helper" => Some("an API key"),
        "third_party" => Some("a third-party provider"),
        _ => None,
    }
}

pub fn signed_in(agent: Agent, bin: &str) -> Option<bool> {
    let probe = auth_probe(agent, bin);
    let found = probe.as_ref().and_then(|(success, text)| {
        let evidence = sign_in_evidence(agent, text);
        if evidence == Some(true) && !*success {
            None
        } else {
            evidence
        }
    });
    let method = probe
        .filter(|_| agent == Agent::ClaudeCode && found == Some(true))
        .and_then(|(_, text)| claude_method(&text));
    let mut methods = AUTH_METHODS.lock().unwrap_or_else(|e| e.into_inner());
    methods.retain(|(was, _)| was != bin);
    if let Some(method) = method {
        methods.push((bin.to_string(), method));
    }
    drop(methods);
    if found == Some(false) {
        answered(bin);
    }
    let mut seen = SIGN_INS.lock().unwrap_or_else(|e| e.into_inner());
    seen.retain(|(was, _, _)| was != bin);
    if let Some(found) = found {
        seen.push((bin.to_string(), found, Instant::now()));
    }
    found
}

pub fn last_signed_in(bin: &str) -> Option<bool> {
    SIGN_INS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .find(|(was, _, at)| was == bin && at.elapsed() < SIGN_IN_FRESH)
        .map(|(_, found, _)| *found)
}

fn claude_on_plan(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .is_some_and(|v| v["loggedIn"] == true && v["authMethod"] == "claude.ai")
}

pub fn claude_plan(bin: &str) -> bool {
    auth_probe(Agent::ClaudeCode, bin)
        .is_some_and(|(success, text)| success && claude_on_plan(&text))
}

fn sign_in_evidence(agent: Agent, text: &str) -> Option<bool> {
    if text.len() > 64 * 1024 {
        return None;
    }
    match agent {
        Agent::Codex => {
            let text = text.to_ascii_lowercase();
            if text.contains("not logged in") {
                Some(false)
            } else if text.contains("logged in using") {
                Some(true)
            } else {
                None
            }
        }
        Agent::ClaudeCode => serde_json::from_str::<serde_json::Value>(text)
            .ok()
            .and_then(|value| {
                value["loggedIn"]
                    .as_bool()
                    .or_else(|| value["logged_in"].as_bool())
            }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};

    fn read_stream(mut lines: impl BufRead, sink: Sink<'_>) -> Heard {
        let mut heard = Heard::default();
        let mut bytes = 0usize;
        loop {
            let line = match process::line(&mut lines) {
                Ok(Some(line)) => line,
                Ok(None) => break,
                Err(_) => {
                    heard.exceeded = true;
                    break;
                }
            };
            bytes = bytes.saturating_add(line.len());
            if bytes > MOST_OUTPUT {
                heard.exceeded = true;
                break;
            }
            hear(&line, &mut heard, sink);
        }
        heard
    }

    fn request() -> ChatRequest {
        ChatRequest {
            system: Some("You write notes.".to_string()),
            prompt: "<transcript>hello</transcript>".to_string(),
            temperature: 0.2,
            max_tokens: 100,
        }
    }

    fn config(kind: ProviderKind, bin: &str, model: Option<&str>) -> ProviderConfig {
        ProviderConfig {
            kind: Some(kind),
            bin: Some(bin.to_string()),
            model: model.map(str::to_string),
            ..Default::default()
        }
    }

    #[test]
    fn a_missing_program_is_worded_one_way() {
        let gone = "/nonexistent/leo-test/claude";
        let claude = AgentCli::new(
            "claude_code".into(),
            Agent::ClaudeCode,
            &config(ProviderKind::ClaudeCode, gone, None),
        );
        let codex = AgentCli::new(
            "codex".into(),
            Agent::Codex,
            &config(ProviderKind::Codex, gone, None),
        );
        let text_run = claude.complete(&request()).unwrap_err().to_string();
        let session = claude.claude_session("x", false).err().unwrap().to_string();
        let thread = super::super::codex_app::CodexThread::start(&codex, "x", &[], false)
            .err()
            .unwrap()
            .to_string();
        assert_eq!(text_run, session);
        assert_eq!(text_run, Agent::ClaudeCode.missing("claude_code", gone));
        assert_eq!(thread, Agent::Codex.missing("codex", gone));
        assert_eq!(
            text_run
                .replace("claude_code", "codex")
                .replace(Agent::ClaudeCode.install(), ""),
            thread.replace(Agent::Codex.install(), "")
        );
        let mut cfg = crate::config::Config::default();
        cfg.chat.chain = vec!["claude_code".into()];
        cfg.providers.insert(
            "claude_code".into(),
            config(ProviderKind::ClaudeCode, gone, None),
        );
        let store = crate::config::secret::MemoryStore::default();
        let health = crate::health::writing(&cfg, &store, None);
        let page = crate::ai::why(health.state, Some(Agent::ClaudeCode.kind()), &text_run);
        assert_eq!(
            page,
            "leo can't write yet: Claude Code is not installed on this computer."
        );
        assert_eq!(
            health.fix.unwrap().split(". ").next().unwrap(),
            "Claude Code is not installed on this computer"
        );
    }

    #[test]
    fn a_toolless_agent_is_offered_nothing_at_all() {
        let claude = AgentCli::new(
            "claude_code".into(),
            Agent::ClaudeCode,
            &ProviderConfig {
                no_tools: true,
                ..Default::default()
            },
        );
        let (args, _) = claude.arguments(&request(), &[], &[], &[], &[]);
        let at = args.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(args[at + 1], "");
        assert!(!args
            .iter()
            .any(|a| a == "WebSearch" || a == "--allowedTools"));
        let codex = AgentCli::new(
            "codex".into(),
            Agent::Codex,
            &ProviderConfig {
                no_tools: true,
                ..Default::default()
            },
        );
        let (args, _) = codex.arguments(&request(), &[], &[], &[], &[]);
        assert!(args.iter().any(|a| a == "web_search=\"disabled\""));
    }

    #[test]
    fn a_claude_session_has_the_web_only_when_asked_for_it() {
        let cfg = config(ProviderKind::ClaudeCode, "claude", None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let file = Path::new("system.md");
        let bridge = Some(Path::new("bridge.json"));
        let at = |args: &[String], flag: &str| args.iter().position(|a| a == flag);
        let plain = agent.session_arguments_with(file, None, false);
        assert_eq!(plain[at(&plain, "--tools").unwrap() + 1], "");
        assert!(at(&plain, "--allowedTools").is_none());
        let native = agent.session_arguments_with(file, bridge, false);
        assert_eq!(native[at(&native, "--tools").unwrap() + 1], "");
        assert_eq!(
            native[at(&native, "--allowedTools").unwrap() + 1],
            "mcp__leo"
        );
        let web = agent.session_arguments_with(file, bridge, true);
        assert_eq!(web[at(&web, "--tools").unwrap() + 1], "WebSearch");
        assert_eq!(
            web[at(&web, "--allowedTools").unwrap() + 1],
            "WebSearch mcp__leo"
        );
    }

    #[test]
    fn pages_come_only_from_what_the_programs_report_having_opened() {
        let mut heard = Heard::default();
        let sink: &mut dyn FnMut(&str) = &mut |_| {};
        for line in [
            r#"{"type":"user","message":{},"tool_use_result":{"query":"q","results":[{"tool_use_id":"t","content":[{"title":"A","url":"https://a.test/x"},{"title":"B","url":"https://b.test/y"}]},"a note, not a list"]}}"#,
            r#"{"type":"user","tool_use_result":{"results":[{"content":[{"url":"https://a.test/x"},{"url":"javascript:alert(1)"}]}]}}"#,
            r#"{"type":"item.completed","item":{"type":"web_search","query":"q","action":{"type":"open_page","url":"https://c.test/z"}}}"#,
            r#"{"method":"item/completed","params":{"item":{"type":"webSearch","query":"q","action":{"type":"search"}}}}"#,
            r#"{"type":"item.completed","item":{"type":"web_search","query":"q"}}"#,
        ] {
            hear(line, &mut heard, &mut *sink);
        }
        assert_eq!(
            heard.pages,
            ["https://a.test/x", "https://b.test/y", "https://c.test/z"]
        );
        let none = {
            let mut quiet = Heard::default();
            hear(r#"{"type":"stream_event","event":{}}"#, &mut quiet, sink);
            quiet.pages
        };
        assert!(none.is_empty());
    }

    #[test]
    fn claude_code_writes_with_only_web_search_and_reads_the_material_from_stdin() {
        let cfg = config(
            ProviderKind::ClaudeCode,
            "claude",
            Some("claude-sonnet-5-5"),
        );
        let agent = AgentCli::new("claude_code".into(), Agent::of(&cfg).unwrap(), &cfg);
        let (args, input) = agent.arguments(&request(), &[], &[], &[], &[]);
        assert_eq!(
            &args[..7],
            [
                "-p",
                "--safe-mode",
                "--tools",
                "WebSearch",
                "--allowedTools",
                "WebSearch",
                "--no-session-persistence"
            ]
        );
        assert!(args
            .windows(2)
            .any(|w| w == ["--model", "claude-sonnet-5-5"]));
        assert!(!args.iter().any(|a| a.contains("You write notes.")));
        assert_eq!(input, "<transcript>hello</transcript>");
    }

    #[test]
    fn claude_code_never_runs_bare_so_a_plan_sign_in_keeps_working() {
        let cfg = config(
            ProviderKind::ClaudeCode,
            "claude",
            Some("claude-sonnet-5-5"),
        );
        let agent = AgentCli::new("claude_code".into(), Agent::of(&cfg).unwrap(), &cfg);
        let tools = AgentCli::new(
            "claude_code".into(),
            Agent::ClaudeCode,
            &ProviderConfig {
                no_tools: true,
                ..cfg.clone()
            },
        );
        let (images, _) = agent.arguments(
            &request(),
            &[Image {
                mime: "image/png".into(),
                bytes: vec![1],
            }],
            &[],
            &[],
            &[],
        );
        let file = Path::new("system.md");
        let runs = [
            agent.arguments(&request(), &[], &[], &[], &[]).0,
            tools.arguments(&request(), &[], &[], &[], &[]).0,
            images,
            agent.session_arguments_with(file, None),
            agent.session_arguments_with(file, Some(Path::new("mcp.json"))),
        ];
        for args in runs {
            assert!(args.iter().all(|a| !a.contains("bare")), "{args:?}");
            assert!(
                args.iter()
                    .any(|a| a == "--safe-mode" || a == "--setting-sources"),
                "{args:?}"
            );
        }
    }

    #[test]
    fn how_claude_code_was_signed_in_is_read_from_its_own_status_and_named() {
        assert_eq!(
            claude_method(r#"{"loggedIn":true,"authMethod":"claude.ai"}"#).as_deref(),
            Some("claude.ai")
        );
        assert_eq!(claude_method(r#"{"loggedIn":true}"#), None);
        assert_eq!(claude_method("not json"), None);
        assert_eq!(auth_words("claude.ai"), Some("your Claude plan"));
        assert_eq!(auth_words("api_key_helper"), Some("an API key"));
        assert_eq!(auth_words("none"), None);
    }

    #[test]
    fn codex_runs_read_only_outside_any_project_and_gets_one_message() {
        let cfg = config(ProviderKind::Codex, "codex", None);
        let agent = AgentCli::new("codex".into(), Agent::of(&cfg).unwrap(), &cfg);
        let (args, input) = agent.arguments(&request(), &[], &[], &[], &[]);
        assert_eq!(args[0], "exec");
        assert!(args.windows(2).any(|w| w == ["--sandbox", "read-only"]));
        assert!(args.contains(&"--ephemeral".to_string()));
        assert!(!args.contains(&"--ignore-user-config".to_string()));
        assert!(args
            .windows(2)
            .any(|w| w == ["-c", "skills.include_instructions=false"]));
        assert!(!args.contains(&"--model".to_string()));
        assert_eq!(args.last().unwrap(), "-");
        assert_eq!(input, "You write notes.\n\n<transcript>hello</transcript>");
    }

    #[test]
    fn images_go_inside_the_message_for_claude_code_with_every_tool_still_off() {
        let cfg = config(ProviderKind::ClaudeCode, "claude", None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let image = Image {
            mime: "image/png".into(),
            bytes: vec![1, 2, 3],
        };
        let (args, input) = agent.arguments(&request(), &[image], &[], &[], &[]);
        assert!(args.windows(2).any(|w| w == ["--tools", "WebSearch"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--input-format", "stream-json"]));
        let message: serde_json::Value = serde_json::from_str(input.trim()).unwrap();
        assert_eq!(message["type"], "user");
        assert_eq!(message["message"]["content"][0]["source"]["data"], "AQID");
        assert_eq!(
            message["message"]["content"][1]["text"],
            "<transcript>hello</transcript>"
        );
    }

    #[test]
    fn codex_gets_image_files_and_its_tools_switched_off() {
        let cfg = config(ProviderKind::Codex, "codex", None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let off = vec!["shell_tool".to_string(), "browser_use".to_string()];
        let files = vec![PathBuf::from("/tmp/a.jpg")];
        let (args, _) = agent.arguments(&request(), &[], &[], &off, &files);
        assert!(args.windows(2).any(|w| w == ["--disable", "shell_tool"]));
        assert!(args.windows(2).any(|w| w == ["--disable", "browser_use"]));
        assert!(args.windows(2).any(|w| w == ["-i", "/tmp/a.jpg"]));
        assert_eq!(args.last().unwrap(), "-");
    }

    #[cfg(unix)]
    #[test]
    fn each_call_runs_in_its_own_private_folder_that_is_removed_after() {
        use std::os::unix::fs::PermissionsExt;
        let cfg = config(ProviderKind::Codex, "codex", None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let room = agent.room().unwrap();
        let mode = std::fs::metadata(room.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        let image = Image {
            mime: "image/png".into(),
            bytes: vec![7],
        };
        let files = agent
            .image_files(room.path(), &[image.clone(), image])
            .unwrap();
        assert_eq!(files.len(), 2);
        assert!(files.iter().all(|f| f.starts_with(room.path())));
        let again = agent.image_files(
            room.path(),
            &[Image {
                mime: "image/png".into(),
                bytes: vec![1],
            }],
        );
        assert!(again.is_err(), "an existing file is never written through");
        let path = room.path().to_path_buf();
        drop(room);
        assert!(!path.exists());
    }

    #[test]
    fn only_features_the_installed_codex_knows_are_switched_off() {
        let listing = "apps                 stable   true\nshell_tool           stable   true\nbrowser_use          stable   true\ndaemon_auto_start    stable   true\nsomething_else       stable   false\n";
        assert_eq!(
            known_features(listing),
            ["shell_tool", "browser_use", "apps", "daemon_auto_start"]
        );
        assert!(known_features("").is_empty());
        assert!(known_features("Error: unknown command").is_empty());
    }

    #[test]
    fn exec_takes_the_scope_it_is_given_in_place_of_fixed_flags() {
        let cfg = config(ProviderKind::Codex, "codex", None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let scope = vec![
            "--ignore-user-config".to_string(),
            "--ignore-rules".to_string(),
        ];
        let (args, _) = agent.arguments(&request(), &[], &scope, &[], &[]);
        assert!(args.contains(&"--ignore-rules".to_string()));
        let scope = vec!["-c".to_string(), "mcp_servers.a.enabled=false".to_string()];
        let (args, _) = agent.arguments(&request(), &[], &scope, &[], &[]);
        assert!(args
            .windows(2)
            .any(|w| w == ["-c", "mcp_servers.a.enabled=false"]));
        assert!(!args.contains(&"--ignore-rules".to_string()));
    }

    #[test]
    fn help_must_list_both_isolation_flags() {
        assert!(lists_isolation(
            "  --ignore-user-config\n  --ignore-rules\n"
        ));
        assert!(!lists_isolation("  --ignore-user-config\n"));
        assert!(!lists_isolation("Usage: codex app-server [OPTIONS]"));
    }

    #[test]
    fn without_the_flags_every_enabled_tool_server_is_switched_off_by_name() {
        let listing = r#"[
            {"name":"context7","enabled":true,"transport":{"type":"streamable_http","http_headers":{"K":"secret"}}},
            {"name":"computer-use","enabled":false},
            {"name":"node_repl","enabled":true,"transport":{"type":"stdio"}}
        ]"#;
        let args = scope_from_listing(listing).unwrap();
        let pairs: Vec<&str> = args
            .chunks(2)
            .map(|c| {
                assert_eq!(c[0], "-c");
                c[1].as_str()
            })
            .collect();
        assert_eq!(
            pairs,
            [
                "mcp_servers.context7.enabled=false",
                "mcp_servers.context7.url=\"http://127.0.0.1:9/\"",
                "mcp_servers.node_repl.enabled=false",
                "mcp_servers.node_repl.command=\"false\"",
                "notify=[]",
                "otel.exporter=\"none\"",
                "otel.trace_exporter=\"none\"",
                "otel.metrics_exporter=\"none\"",
                "otel.log_user_prompt=false",
                "skills.include_instructions=false",
                "model_provider=\"openai\"",
                "web_search=\"cached\"",
            ]
        );
        assert_eq!(scope_from_listing("[]").unwrap().len(), 16);
        assert!(scope_from_listing(r#"[{"name":"unknown_shape"}]"#)
            .unwrap()
            .contains(&"mcp_servers.unknown_shape.enabled=false".to_string()));
        assert!(scope_from_listing(r#"[{"name":"unknown_shape"}]"#)
            .unwrap()
            .contains(&"mcp_servers.unknown_shape.command=\"false\"".to_string()));
    }

    #[test]
    fn a_tool_server_leo_cannot_name_safely_is_a_named_failure() {
        for bad in ["a.b", "a b", "", "x\"y"] {
            let listing = format!(r#"[{{"name":{},"enabled":true}}]"#, serde_json::json!(bad));
            let error = format!("{:?}", scope_from_listing(&listing).unwrap_err());
            assert!(error.contains("cannot switch off"), "{bad}: {error}");
        }
        assert!(scope_from_listing(r#"[{"name":"a.b","enabled":false}]"#).is_ok());
        assert!(scope_from_listing("Error: nope").is_err());
        assert!(scope_from_listing(r#"[{"enabled":true}]"#).is_err());
    }

    #[test]
    fn only_a_claude_plan_login_counts_as_plan_auth() {
        assert!(claude_on_plan(
            r#"{"loggedIn":true,"authMethod":"claude.ai"}"#
        ));
        assert!(!claude_on_plan(
            r#"{"loggedIn":true,"authMethod":"api_key"}"#
        ));
        assert!(!claude_on_plan(
            r#"{"loggedIn":false,"authMethod":"claude.ai"}"#
        ));
        assert!(!claude_on_plan("not json"));
    }

    fn put(dir: &Path, path: &str) -> PathBuf {
        let path = dir.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "").unwrap();
        path
    }

    #[test]
    fn codex_is_found_in_either_app_the_first_folder_and_newest_place_winning() {
        let dir = tempfile::tempdir().unwrap();
        let apps = [dir.path().join("all"), dir.path().join("mine")];
        assert_eq!(codex_in(&apps), None);
        for dir in apps.iter().rev() {
            for app in CODEX_APPS.iter().rev() {
                for inner in CODEX_INSIDE.iter().rev() {
                    let program = put(&dir.join(app), inner);
                    assert_eq!(codex_in(&apps), Some(program));
                }
            }
        }
    }

    fn verified(root: &Path, at: &str, inner: &str, age: u64) -> PathBuf {
        let at = root.join("Claude/claude-code").join(at);
        let mark = put(&at, ".verified");
        let when = std::time::SystemTime::now() - Duration::from_secs(age);
        let mark = std::fs::File::options().write(true).open(mark).unwrap();
        mark.set_modified(when).unwrap();
        put(&at, inner)
    }

    #[test]
    fn the_claude_copy_is_the_highest_verified_version_in_any_folder() {
        let dir = tempfile::tempdir().unwrap();
        let roots = [dir.path().join("one"), dir.path().join("two")];
        let inner = CLAUDE_INSIDE[0];
        assert_eq!(claude_copy(&roots), None);
        put(
            &roots[0],
            &format!("Claude/claude-code/2.1.400/aaaa/{inner}"),
        );
        put(&roots[0], "Claude/claude-code/2.1.401/aaaa/.verified");
        verified(&roots[0], "next/aaaa", inner, 0);
        put(&roots[0], "Claude/claude-code/auto-update-state.json");
        assert_eq!(claude_copy(&roots), None);
        let old = verified(&roots[0], "2.1.99/bbbb", inner, 0);
        assert_eq!(claude_copy(&roots), Some(old));
        let new = verified(&roots[1], "2.1.330/cccc", inner, 9);
        assert_eq!(claude_copy(&roots), Some(new));
    }

    #[test]
    fn two_builds_of_one_claude_version_go_by_the_one_the_app_finished_last() {
        let dir = tempfile::tempdir().unwrap();
        let roots = [dir.path().to_path_buf()];
        verified(dir.path(), "2.1.330/ffff", CLAUDE_INSIDE[0], 60);
        let last = verified(dir.path(), "2.1.330/1111", CLAUDE_INSIDE[0], 0);
        assert_eq!(claude_copy(&roots), Some(last));
    }

    #[test]
    fn a_claude_copy_without_a_build_folder_or_a_bundle_is_found_too() {
        for at in ["2.1.330", "2.1.330/aaaa"] {
            for inner in CLAUDE_INSIDE {
                let dir = tempfile::tempdir().unwrap();
                let program = verified(dir.path(), at, inner, 0);
                assert_eq!(claude_copy(&[dir.path().to_path_buf()]), Some(program));
            }
        }
    }

    #[test]
    fn a_pc_keeps_claude_in_the_roaming_folder_or_a_packaged_copy_of_it() {
        let dir = tempfile::tempdir().unwrap();
        let (roaming, local) = (dir.path().join("Roaming"), dir.path().join("Local"));
        let roots = claude_roots(roaming.clone(), &local);
        assert_eq!(roots[0], roaming);
        for (root, package) in roots[1..]
            .iter()
            .zip(["Claude_pzs8sxrjxfjjc", "AnthropicPBC.Claude_fnn82j28hfe8t"])
        {
            let folder = local.join("Packages").join(package);
            assert_eq!(*root, folder.join("LocalCache").join("Roaming"));
        }
        assert_eq!(roots.len(), 3);
    }

    #[test]
    fn only_the_plain_program_names_are_looked_for_in_the_apps() {
        let gone = tempfile::tempdir().unwrap().path().join("codex");
        assert_eq!(locate(&gone.to_string_lossy()), None);
        for other in ["leo-no-such-codex", "codex.exe", "Claude", "node", ""] {
            assert_eq!(in_app(other), None, "{other}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_cli_on_path_comes_before_the_copy_in_an_app() {
        const CHILD: &str = "LEO_TEST_APP_COPY_HOME";
        if let Some(home) = std::env::var_os(CHILD).map(PathBuf::from) {
            let copy = home
                .join("Library/Application Support/Claude/claude-code/2.1.330/aaaa")
                .join(CLAUDE_INSIDE[0]);
            let cli = home.join("bin/claude");
            assert_eq!(locate("claude"), Some(cli.clone()));
            std::fs::remove_file(cli).unwrap();
            assert_eq!(locate("claude"), Some(copy.clone()));
            std::fs::remove_file(copy).unwrap();
            assert_eq!(locate("claude"), None);
            assert_eq!(locate("codex"), Some(home.join("bin/codex")));
            std::fs::remove_file(home.join("bin/codex")).unwrap();
            let codex = locate("codex").unwrap();
            assert!(CODEX_INSIDE.iter().any(|inner| codex.ends_with(inner)));
            return;
        }
        let home = tempfile::tempdir().unwrap();
        put(home.path(), "bin/claude");
        put(home.path(), "bin/codex");
        let support = home.path().join("Library/Application Support");
        verified(&support, "2.1.330/aaaa", CLAUDE_INSIDE[0], 0);
        let apps = home.path().join("Applications");
        std::fs::create_dir_all(apps.join("Claude.app")).unwrap();
        put(&apps.join(CODEX_APPS[0]), CODEX_INSIDE[0]);
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "ai::provider::agent_cli::tests::the_cli_on_path_comes_before_the_copy_in_an_app",
            ])
            .env(CHILD, home.path())
            .env("HOME", home.path())
            .env("PATH", home.path().join("bin"))
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && said.contains("1 passed"),
            "{said}"
        );
    }

    #[test]
    #[ignore = "contract check against the installed Codex and Claude Code (provider-contract workflow)"]
    fn installed_programs_still_match_what_leo_relies_on() {
        use std::io::Write as _;
        let home = tempfile::tempdir().unwrap();
        std::fs::write(
            home.path().join("config.toml"),
            "[mcp_servers.fake]\ncommand = \"true\"\n",
        )
        .unwrap();
        std::env::set_var("CODEX_HOME", home.path());
        let codex = locate("codex").expect("codex is installed");
        let claude = locate("claude").expect("claude is installed");
        let help = probe(&claude, &["--help"]).unwrap();
        assert!(help.contains("--safe-mode") && help.contains("--tools"));
        assert!(codex_disables(&codex)
            .unwrap()
            .iter()
            .any(|f| f == "shell_tool"));
        let exec = probe(&codex, &["exec", "--help"]).unwrap();
        assert!(exec.contains("--sandbox") && exec.contains("--ephemeral"));
        let scope = codex_scope(&codex, "app-server", home.path()).unwrap();
        println!("scope: {scope:?}");
        if !scope.iter().any(|a| a == "--ignore-user-config") {
            assert!(scope
                .iter()
                .any(|a| a == "mcp_servers.fake.command=\"false\""));
        }
        if !scope.iter().any(|a| a == "--ignore-user-config") {
            let mut args: Vec<&str> = scope.iter().map(String::as_str).collect();
            args.extend(["mcp", "list", "--json"]);
            let listed: Vec<serde_json::Value> =
                serde_json::from_str(&probe(&codex, &args).unwrap()).unwrap();
            assert!(!listed.is_empty());
            assert!(listed.iter().all(|s| s["enabled"] == false), "{listed:?}");
        }
        let out = home.path().join("schema");
        probe(
            &codex,
            &[
                "app-server",
                "generate-json-schema",
                "--experimental",
                "--out",
                out.to_str().unwrap(),
            ],
        )
        .unwrap();
        let schema = std::fs::read_to_string(out.join("ClientRequest.json")).unwrap();
        assert!(schema.contains("dynamicTools"));
        let mut child = leo_core::children::quiet_command(&codex)
            .arg("app-server")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"clientInfo":{{"name":"contract","version":"0"}}}}}}"#).unwrap();
        let mut line = String::new();
        let read = BufReader::new(child.stdout.take().unwrap()).read_line(&mut line);
        drop(stdin);
        let _ = child.kill();
        let _ = child.wait();
        read.unwrap();
        assert!(line.contains("\"result\""), "{line}");
    }

    #[test]
    fn a_missing_program_is_unavailable_and_says_how_to_install_it() {
        let cfg = config(ProviderKind::Codex, "leo-not-a-real-codex", None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        assert!(!agent.available());
        assert!(agent
            .unavailable_reason()
            .contains("install Codex or the ChatGPT app"));
        assert!(matches!(
            agent.complete(&request()),
            Err(ProviderError::Retryable(_))
        ));
    }

    #[cfg(unix)]
    fn script(dir: &Path, body: &str) -> String {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("fake-agent");
        std::fs::write(&path, format!("#!/bin/sh\ntest -z \"${{CI+x}}${{ANTHROPIC_API_KEY+x}}${{OPENAI_API_KEY+x}}${{CODEX_API_KEY+x}}${{NODE_OPTIONS+x}}${{BASH_ENV+x}}\" || exit 17\nif [ \"$1\" = features ]; then echo 'shell_tool stable true'; exit 0; fi\nif [ \"$2\" = --help ]; then echo '--ignore-user-config --ignore-rules'; exit 0; fi\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().to_string()
    }

    #[cfg(unix)]
    fn probe_child(dir: &Path, sleep: u32) -> (String, PathBuf, PathBuf) {
        let marker = dir.join("started");
        let stop = dir.join("stop");
        let bin = script(
            dir,
            &format!(
                "[ -e '{}' ] && exit 1\necho $$ >> '{}'\ncat >/dev/null\nexec sleep {sleep}",
                stop.display(),
                marker.display()
            ),
        );
        (bin, marker, stop)
    }

    #[cfg(unix)]
    fn probe_pid(marker: &Path) -> String {
        let began = Instant::now();
        while !marker.exists() && began.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(marker.exists(), "the fake CLI must start");
        std::fs::read_to_string(marker)
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .trim()
            .to_string()
    }

    #[cfg(unix)]
    fn alive(pid: &str) -> bool {
        leo_core::children::quiet_command("/bin/kill")
            .args(["-0", pid])
            .stderr(Stdio::null())
            .status()
            .expect("the CLI process check must run")
            .success()
    }

    #[cfg(unix)]
    fn gone_by(pid: &str, until: Instant) -> bool {
        while alive(pid) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        !alive(pid)
    }

    #[cfg(unix)]
    fn release(pid: &str, stop: &Path) {
        std::fs::write(stop, "").unwrap();
        let _ = leo_core::children::quiet_command("/bin/kill")
            .args(["-9", pid])
            .stderr(Stdio::null())
            .status();
    }

    #[cfg(unix)]
    #[test]
    fn a_toolless_call_past_its_deadline_kills_the_program() {
        let dir = tempfile::TempDir::new().unwrap();
        let (bin, marker, stop) = probe_child(dir.path(), 20);
        let mut cfg = crate::config::Config::default();
        cfg.chat.chain = vec!["codex".into()];
        cfg.providers
            .insert("codex".into(), config(ProviderKind::Codex, &bin, None));
        let read = crate::ai::toolless_config(&cfg);
        let deadline = Instant::now() + Duration::from_secs(5);
        let call = std::thread::spawn(move || {
            let store = crate::config::secret::MemoryStore::default();
            let prompt = crate::ai::chat::Prompt {
                system: "Read.".into(),
                user: "<note>x</note>".into(),
            };
            let stop = leo_core::children::Stop {
                deadline: Some(deadline),
                ..Default::default()
            };
            leo_core::children::with_stop(stop, || {
                crate::ai::chat::complete(&read, &store, prompt, 100).is_ok()
            })
        });
        let pid = probe_pid(&marker);
        let gone = gone_by(&pid, deadline + Duration::from_secs(1));
        let late = Instant::now().saturating_duration_since(deadline);
        release(&pid, &stop);
        assert!(!call.join().unwrap());
        assert!(
            gone,
            "the CLI child {pid} is still running {late:?} after its deadline"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_cancelled_vision_call_kills_its_program() {
        use std::sync::atomic::AtomicBool;
        let image = || {
            vec![Image {
                mime: "image/png".into(),
                bytes: vec![0x89, b'P', b'N', b'G'],
            }]
        };
        for stoppable in [false, true] {
            let dir = tempfile::TempDir::new().unwrap();
            let (bin, marker, stop) = probe_child(dir.path(), 23);
            let mut cfg = crate::config::Config::default();
            cfg.chat.chain = vec!["codex".into()];
            cfg.providers
                .insert("codex".into(), config(ProviderKind::Codex, &bin, None));
            let cancelled = Arc::new(AtomicBool::new(false));
            let flag = Arc::clone(&cancelled);
            let call = std::thread::spawn(move || {
                let store = crate::config::secret::MemoryStore::default();
                let providers = crate::ai::provider::build_chat_chain(&cfg, &store);
                let req = request();
                if stoppable {
                    let _ = crate::ai::chain::run_chat_chain_until(providers, &req, &|| {
                        flag.load(Ordering::SeqCst)
                    });
                } else {
                    let stop = leo_core::children::Stop {
                        flag,
                        deadline: None,
                    };
                    let _ = leo_core::children::with_stop(stop, || {
                        crate::ai::chain::run_vision_chain(providers, &req, &image())
                    });
                }
            });
            let pid = probe_pid(&marker);
            cancelled.store(true, Ordering::SeqCst);
            let gone = gone_by(&pid, Instant::now() + Duration::from_secs(5));
            release(&pid, &stop);
            call.join().unwrap();
            let route = if stoppable {
                "run_chat_chain_until"
            } else {
                "run_vision_chain"
            };
            assert!(
                gone,
                "{route}: the CLI child {pid} outlived its caller's stop by 5 s"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn capability_probes_accept_help_on_either_stream_and_reject_failed_or_oversized_output() {
        let flags = "--agent --sandbox --disable-slash-commands --input-format --output-format --print-timeout";
        for stream in [1, 2] {
            let dir = tempfile::tempdir().unwrap();
            let bin = script(dir.path(), &format!("printf '%s\\n' '{flags}' >&{stream}"));
            assert_eq!(
                probe(Path::new(&bin), &["--help"]).unwrap().trim(),
                flags,
                "help on stream {stream}"
            );

            let dir = tempfile::tempdir().unwrap();
            let bin = script(
                dir.path(),
                &format!("head -c {} /dev/zero >&{stream}", MOST_OUTPUT + 1),
            );
            assert!(probe(Path::new(&bin), &["--help"]).is_err());
        }
        let dir = tempfile::tempdir().unwrap();
        let bin = script(dir.path(), "printf stdout; printf stderr >&2");
        let text = probe(Path::new(&bin), &["--help"]).unwrap();
        assert!(text.contains("stdout") && text.contains("stderr"));
        let dir = tempfile::tempdir().unwrap();
        let bin = script(
            dir.path(),
            &format!("printf '%s\\n' '{flags} PRIVATE_DIAGNOSTIC' >&2; exit 7"),
        );
        let error = probe(Path::new(&bin), &["--help"]).unwrap_err().to_string();
        assert!(!error.contains("PRIVATE_DIAGNOSTIC"));
    }

    #[test]
    fn claude_code_text_arrives_piece_by_piece_and_the_result_is_kept() {
        let stream = [
            r##"{"type":"system","subtype":"init"}"##,
            r##"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}}"##,
            r##"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"# Notes\n"}}}"##,
            "not json",
            r##"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}}"##,
            r##"{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.09},"seven_day":{"utilization":0.93}}}}"##,
            r##"{"type":"result","subtype":"success","is_error":false,"result":"# Notes\nhello"}"##,
        ]
        .join("\n");
        let mut pieces = Vec::new();
        let heard = read_stream(stream.as_bytes(), &mut |p| pieces.push(p.to_string()));
        assert_eq!(pieces, ["# Notes\n", "hello"]);
        assert_eq!(heard.answer, "# Notes\nhello");
        assert_eq!(heard.result, Some((false, "# Notes\nhello".to_string())));
        let usage = heard.usage.expect("the limits that came with the answer");
        assert_eq!(
            crate::usage::label(&usage, usage.seen_at),
            "5h: 9%, 7d: 93%"
        );
        let failed = read_stream(
            r##"{"type":"result","subtype":"success","is_error":true,"result":"Not logged in"}"##
                .as_bytes(),
            &mut |_| {},
        );
        assert_eq!(failed.result, Some((true, "Not logged in".to_string())));
    }

    #[cfg(unix)]
    #[test]
    fn claude_code_streams_what_it_writes() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"cat >/dev/null
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"# Notes\n"}}}'
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}}'
printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"# Notes\nhello"}'"##,
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        assert!(agent.available());
        let mut pieces = Vec::new();
        let answer = agent
            .complete_streaming(&request(), &mut |p| pieces.push(p.to_string()))
            .unwrap();
        assert_eq!(answer, "# Notes\nhello");
        assert_eq!(pieces.len(), 2);
        assert_eq!(agent.complete(&request()).unwrap(), "# Notes\nhello");
    }

    #[cfg(unix)]
    #[test]
    fn claude_code_reads_long_instructions_from_a_private_file() {
        let dir = tempfile::TempDir::new().unwrap();
        let log = dir.path().join("heard");
        let bin = script(
            dir.path(),
            &format!(
                r##"cat >/dev/null
echo "$@" > "{log}.args"
while [ $# -gt 0 ]; do
  if [ "$1" = --system-prompt-file ]; then cat "$2" > "{log}.system"; fi
  shift
done
printf '%s\n' '{{"type":"result","subtype":"success","is_error":false,"result":"done"}}'"##,
                log = log.display()
            ),
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let system = "You write notes.\nKeep every point.\r\n%PATH% \"quoted\"";
        let req = ChatRequest {
            system: Some(system.to_string()),
            ..request()
        };
        assert_eq!(agent.complete(&req).unwrap(), "done");
        let args = std::fs::read_to_string(format!("{}.args", log.display())).unwrap();
        assert!(!args.contains("Keep every point."));
        assert_eq!(
            std::fs::read_to_string(format!("{}.system", log.display())).unwrap(),
            system
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_claude_session_stays_open_and_answers_each_message_in_turn() {
        let dir = tempfile::TempDir::new().unwrap();
        let log = dir.path().join("heard.log");
        let bin = script(
            dir.path(),
            &format!(
                r##"echo "$@" > "{log}.args"
for a in "$@"; do
  if [ "$take" = 1 ]; then cat "$a" > "{log}.system"; fi
  take=0
  if [ "$a" = --system-prompt-file ]; then take=1; fi
done
printf '%s\n' '{{"type":"system","subtype":"init","model":"claude-sonnet-5-5"}}'
n=0
while IFS= read -r line; do
  n=$((n+1))
  echo "$line" >> "{log}"
  printf '%s\n' '{{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"answer '$n'"}}}}}}'
  printf '%s\n' '{{"type":"result","subtype":"success","is_error":false,"result":"answer '$n'","usage":{{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5}}}}'
done"##,
                log = log.display()
            ),
        );
        let mut cfg = config(ProviderKind::ClaudeCode, &bin, Some("claude-sonnet-5-5"));
        cfg.effort = Some("high".into());
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let mut session = agent.claude_session("You are Felix.", false).unwrap();
        let mut pieces = Vec::new();
        let (first, spent) = session
            .say("hello", &mut |p| pieces.push(p.to_string()))
            .unwrap();
        assert_eq!(first, "answer 1");
        assert_eq!(
            (
                spent.model.as_deref(),
                spent.effort.as_deref(),
                spent.input,
                spent.output,
                spent.estimated
            ),
            (Some("claude-sonnet-5-5"), Some("high"), 100, 5, false)
        );
        let (second, _) = session
            .say("<tool_result>x</tool_result>", &mut |_| {})
            .unwrap();
        assert_eq!(
            second, "answer 2",
            "the same process answers the next message"
        );
        assert_eq!(pieces, ["answer 1"]);
        let heard = std::fs::read_to_string(&log).unwrap();
        let sent: Vec<serde_json::Value> = heard
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(
            sent[1]["message"]["content"][0]["text"],
            "<tool_result>x</tool_result>"
        );
        let args = std::fs::read_to_string(format!("{}.args", log.display())).unwrap();
        assert!(args.contains("--input-format stream-json") && args.contains("--effort high"));
        assert!(args.contains("--system-prompt-file") && !args.contains("You are Felix."));
        assert_eq!(
            std::fs::read_to_string(format!("{}.system", log.display())).unwrap(),
            "You are Felix."
        );
    }

    #[test]
    #[ignore = "talks to the real Claude Code on this computer"]
    fn real_claude_session_remembers_between_messages() {
        let cfg = config(ProviderKind::ClaudeCode, "claude", None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let mut session = agent
            .claude_session("Answer in one short sentence.", false)
            .unwrap();
        let (first, spent) = session
            .say("The secret word is maple. Reply only: noted.", &mut |_| {})
            .unwrap();
        let (second, _) = session
            .say("What is the secret word? One word.", &mut |_| {})
            .unwrap();
        println!("first: {first}\nsecond: {second}\nspent: {spent:?}");
        assert!(second.to_lowercase().contains("maple"));
    }

    #[test]
    #[ignore = "talks to the real Claude Code on this computer"]
    fn real_claude_calls_leos_tools_natively_inside_one_turn() {
        let cfg = config(ProviderKind::ClaudeCode, "claude", None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let tools = vec![
            super::super::mcp::Tool {
                name: "secret_word".into(),
                description: "Returns today's secret word.".into(),
                schema: serde_json::json!({ "type": "object", "properties": {} }),
            },
            super::super::mcp::Tool {
                name: "save_brief".into(),
                description: "Saves a brief. Text may span lines and contain quotes.".into(),
                schema: serde_json::json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }),
            },
        ];
        let mut session = agent
            .claude_native(
                "Use the tools you are given. Answer in one short sentence.",
                tools,
                false,
            )
            .unwrap();
        assert!(session.native());
        let mut calls: Vec<(String, serde_json::Value)> = Vec::new();
        let started = Instant::now();
        let (answer, spent) = session
            .say_with(
                "Call secret_word, then call save_brief with a three-line brief that quotes the word in double quotes, then tell me the word.",
                &mut |_| {},
                &mut |name, args| {
                    calls.push((name.to_string(), args.clone()));
                    if name == "secret_word" { "maple".into() } else { "Saved.".into() }
                },
                &mut || {},
            )
            .unwrap();
        println!(
            "answer: {answer}\ncalls: {calls:?}\nspent: {spent:?}\ntook: {:?}",
            started.elapsed()
        );
        assert_eq!(calls.first().map(|c| c.0.as_str()), Some("secret_word"));
        let brief = calls
            .iter()
            .find(|c| c.0 == "save_brief")
            .expect("save_brief called");
        assert!(brief.1["text"].as_str().unwrap().contains("\"maple\""));
        assert!(answer.to_lowercase().contains("maple"));
    }

    #[cfg(unix)]
    #[test]
    fn claude_code_reporting_an_error_is_a_failure_even_when_it_exits_cleanly() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"cat >/dev/null
printf '%s\n' '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in. Please run /login"}'"##,
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        match agent.complete(&request()) {
            Err(ProviderError::Retryable(message)) => {
                assert!(message.contains("Not logged in"), "{message}");
                assert!(message.contains("press Sign in"), "{message}");
            }
            other => panic!("expected a retryable failure, got {other:?}"),
        }
    }

    #[cfg(unix)]
    #[test]
    fn codex_answers_in_one_piece() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"cat >/dev/null
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"# Notes\nhello"}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":1200,"cached_input_tokens":800,"output_tokens":100,"reasoning_output_tokens":70}}'"##,
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let mut pieces = Vec::new();
        let answer = agent
            .complete_streaming(&request(), &mut |p| pieces.push(p.to_string()))
            .unwrap();
        assert_eq!(answer, "# Notes\nhello");
        assert_eq!(pieces, ["# Notes\nhello"]);
        let spent = agent.spent().unwrap();
        assert_eq!(
            (spent.input, spent.cached, spent.output, spent.estimated),
            (1200, 800, 100, false)
        );
    }

    #[cfg(unix)]
    #[test]
    fn codex_uses_private_system_instructions_instead_of_duplicate_coding_instructions() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"test "$(find . -type f -name 'instructions-*.md' | wc -l | tr -d ' ')" = 1 || exit 21
test "$(cat instructions-*.md)" = 'You write notes.' || exit 22
test "$(cat)" = '<transcript>hello</transcript>' || exit 23
printf '%s\n' "$@" | grep '^model_instructions_file=' >/dev/null || exit 24
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"Notes ready."}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":80,"output_tokens":10}}'"##,
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        assert_eq!(agent.complete(&request()).unwrap(), "Notes ready.");
        assert_eq!(agent.spent().unwrap().cached, 80);
    }

    #[cfg(unix)]
    #[test]
    fn stopping_a_stateless_codex_request_does_not_retry_and_reaps_its_child() {
        for before_pid in ["", "sleep 0.2\n"] {
            let dir = tempfile::TempDir::new().unwrap();
            let marker = dir.path().join("started");
            let bin = script(
                dir.path(),
                &format!(
                    "{{\n{before_pid}echo $$\n}} >> '{}'\nexec sleep 30",
                    marker.display()
                ),
            );
            let cfg = config(ProviderKind::Codex, &bin, None);
            let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg)
                .with_limits(Duration::from_secs(30), Duration::from_secs(30));
            let start_by = Instant::now() + Duration::from_secs(20);
            let finish_by = std::cell::Cell::new(None);
            let result = agent.controlled(&request(), &mut |_| {}, &|| {
                if finish_by.get().is_some() {
                    return true;
                }
                if std::fs::read_to_string(&marker).ok().is_some_and(|pids| {
                    pids.split_once('\n')
                        .is_some_and(|(pid, _)| pid.parse::<u32>().is_ok())
                }) {
                    finish_by.set(Some(Instant::now() + Duration::from_secs(15)));
                    return true;
                }
                Instant::now() >= start_by
            });
            let finish_by = finish_by
                .get()
                .expect("the fake CLI must publish its PID before cancellation");
            assert!(
                matches!(result, Err(ProviderError::Fatal(ref message)) if message.contains("stopped")),
                "{result:?}"
            );
            assert!(
                Instant::now() < finish_by,
                "the request did not stop in time"
            );
            let started = std::fs::read_to_string(marker).unwrap();
            assert_eq!(started.lines().count(), 1);
            let pid = started.trim();
            assert!(gone_by(pid, finish_by), "the CLI child {pid} still exists");
        }
    }

    #[test]
    fn codex_json_reports_partial_failures_without_exposing_internal_events() {
        let stream = [
            r#"{"type":"item.completed","item":{"type":"reasoning","text":"private reasoning"}}"#,
            r#"{"type":"item.completed","item":{"type":"mcp_tool_call","server":"leo","tool":"read_note"}}"#,
            r#"{"type":"turn.failed","error":{"message":"Try signing in again."}}"#,
        ].join("\n");
        let mut pieces = Vec::new();
        let heard = read_stream(stream.as_bytes(), &mut |text| pieces.push(text.to_string()));
        assert!(pieces.is_empty());
        assert!(heard.answer.is_empty());
        assert_eq!(heard.result, Some((true, "Try signing in again.".into())));
    }

    #[cfg(unix)]
    #[test]
    fn a_finished_turn_is_kept_when_the_program_lingers_after_it() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"[ "$1" = features ] && exit 0
cat >/dev/null
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":3,"output_tokens":1}}'
printf '%s\n' 'model: gpt-lingering' >&2
sleep 0.2
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":7,"output_tokens":2}}'
sleep 30"##,
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let started = Instant::now();
        assert_eq!(agent.complete(&request()).unwrap(), "done");
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "{:?}",
            started.elapsed()
        );
        let spent = agent.spent().unwrap();
        assert_eq!((spent.input, spent.output), (7, 2));
        assert_eq!(spent.model.as_deref(), Some("gpt-lingering"));
    }

    #[cfg(unix)]
    #[test]
    fn a_finished_turn_is_kept_when_oversized_or_unreadable_output_follows() {
        for tail in [
            "head -c 3000000 /dev/zero | tr '\\0' a",
            "printf '\\377\\376\\n'; head -c 3000000 /dev/zero",
        ] {
            let dir = tempfile::TempDir::new().unwrap();
            let bin = script(
                dir.path(),
                &format!(
                    r##"[ "$1" = features ] && exit 0
cat >/dev/null
printf '%s\n' '{{"type":"item.completed","item":{{"type":"agent_message","text":"done"}}}}'
printf '%s\n' '{{"type":"turn.completed","usage":{{"input_tokens":3,"output_tokens":1}}}}'
{tail}"##
                ),
            );
            let cfg = config(ProviderKind::Codex, &bin, None);
            let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
            assert_eq!(agent.complete(&request()).unwrap(), "done", "{tail}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn stdout_eof_does_not_disable_the_exit_watchdog() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(dir.path(), "cat >/dev/null\nexec 1>&-\nsleep 30");
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg)
            .with_limits(Duration::from_secs(1), Duration::from_millis(150));
        let started = Instant::now();
        assert!(agent.complete(&request()).is_err());
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[cfg(unix)]
    #[test]
    fn a_claude_session_remembers_a_refused_login_until_it_answers() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"while IFS= read -r line; do
  case "$line" in
    *refuse*) printf '%s\n' '{"type":"result","subtype":"success","is_error":true,"result":"Failed to authenticate. API Error: 401 OAuth access token is invalid."}' ;;
    *limit*) printf '%s\n' '{"type":"result","subtype":"success","is_error":true,"result":"usage limit reached"}' ;;
    *leave*) exit 1 ;;
    *) printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"hello"}' ;;
  esac
done"##,
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let mut session = agent.claude_session("x", false).unwrap();
        let mut say = |text: &str| session.say(text, &mut |_| {}).map_err(|e| e.to_string());
        assert_eq!(
            say("limit").unwrap_err(),
            "claude_code: claude stopped: usage limit reached."
        );
        assert!(!refused(&bin));
        let message = say("refuse").unwrap_err();
        assert!(message.contains("press Sign in"), "{message}");
        assert!(refused(&bin));
        say("limit").unwrap_err();
        assert!(refused(&bin));
        assert_eq!(say("hi").unwrap().0, "hello");
        assert!(!refused(&bin));
        assert_eq!(
            say("leave").unwrap_err(),
            "claude_code: claude ended the session"
        );
        assert!(!refused(&bin));
    }

    #[cfg(unix)]
    #[test]
    fn an_answer_cut_off_midway_never_counts_as_a_sign_in_problem() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            r##"[ "$1" = features ] && exit 0
cat >/dev/null
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"A server authenticates whoever is signed in, else 401."}}'
exit 1"##,
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let message = agent.complete(&request()).unwrap_err().to_string();
        assert!(
            message.ends_with(": A server authenticates whoever is signed in, else 401."),
            "{message}"
        );
        assert!(!refused(&bin));
    }

    #[cfg(unix)]
    #[test]
    fn a_claude_session_leo_stopped_says_nothing_about_sign_in() {
        for (quiet, total) in [(100, 30_000), (30_000, 100)] {
            let dir = tempfile::TempDir::new().unwrap();
            let bin = script(dir.path(), "read -r line\nsleep 30");
            let cfg = config(ProviderKind::ClaudeCode, &bin, None);
            let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
                .with_limits(Duration::from_millis(quiet), Duration::from_millis(total));
            let mut session = agent.claude_session("x", false).unwrap();
            let message = session.say("hello", &mut |_| {}).unwrap_err().to_string();
            assert_eq!(
                message,
                "claude_code: claude stopped answering and was stopped"
            );
            assert!(!refused(&bin));
        }
    }

    #[cfg(unix)]
    #[test]
    fn native_claude_has_an_absolute_deadline_despite_steady_messages() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            "read -r line\nwhile :; do echo '{\"type\":\"heartbeat\"}'; sleep 0.02; done",
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
            .with_limits(Duration::from_secs(1), Duration::from_millis(150));
        let mut session = agent
            .claude_session("Use interpretable language.", false)
            .unwrap();
        let started = Instant::now();
        assert!(session.say("hello", &mut |_| {}).is_err());
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn stopping_a_silent_claude_turn_terminates_its_process_promptly() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(dir.path(), "read -r line\nsleep 30");
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
            .with_limits(Duration::from_secs(30), Duration::from_secs(30));
        let mut session = agent
            .claude_session("Use interpretable language.", false)
            .unwrap();
        let started = Instant::now();
        let result = session.say_controlled(
            "hello",
            &mut |_| {},
            &mut |_, _| String::new(),
            &mut || {},
            Control {
                stopped: &|| started.elapsed() >= Duration::from_millis(50),
                tools_done: &|| false,
                most_calls: 12,
            },
        );
        assert!(result.unwrap_err().to_string().contains("stopped"));
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(session
            .child
            .0
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .try_wait()
            .unwrap()
            .is_some());
    }

    #[cfg(unix)]
    #[test]
    fn native_claude_reports_an_early_exit_without_waiting_for_the_quiet_limit() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(dir.path(), "read -r _line\nexit 1");
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
            .with_limits(Duration::from_secs(30), Duration::from_secs(30));
        let tools = vec![super::super::mcp::Tool {
            name: "search_notes".into(),
            description: "Search notes.".into(),
            schema: serde_json::json!({ "type": "object", "properties": {} }),
        }];
        let mut session = agent
            .claude_native("Use interpretable language.", tools, false)
            .unwrap();
        let started = Instant::now();
        match session.say_with("hello", &mut |_| {}, &mut |_, _| String::new(), &mut || {}) {
            Err(ProviderError::Retryable(message)) => {
                assert!(message.contains("ended the session"), "{message}");
            }
            other => panic!("expected session-ended error, got {other:?}"),
        }
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn native_claude_reads_its_tool_address_from_a_private_file_and_keeps_only_the_last_words() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::TempDir::new().unwrap();
        let log = dir.path().join("heard");
        let delta = |text: &str| {
            format!(
                r#"printf '%s\n' '{{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"{text}"}}}}}}'"#
            )
        };
        let bin = script(
            dir.path(),
            &format!(
                r##"echo "$@" > "{log}.args"
for a in "$@"; do
  if [ "$take" = 1 ]; then cfg="$a"; fi
  take=0
  if [ "$a" = --mcp-config ]; then take=1; fi
done
url=$(sed 's/.*"url":"\([^"]*\)".*/\1/' "$cfg")
read -r _line
{first}
sleep 0.2
curl -s -X POST -H 'Content-Type: application/json' -d '{{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{{"name":"search_notes","arguments":{{}}}}}}' "$url" > "{log}.called"
{second}
printf '%s\n' '{{"type":"result","subtype":"success","is_error":false,"result":"Heaps keep the minimum on top."}}'
read -r _line"##,
                log = log.display(),
                first = delta("Let me check."),
                second = delta("Heaps keep the minimum on top."),
            ),
        );
        let cfg = config(ProviderKind::ClaudeCode, &bin, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg);
        let tools = vec![super::super::mcp::Tool {
            name: "search_notes".into(),
            description: "Search notes.".into(),
            schema: serde_json::json!({ "type": "object", "properties": {} }),
        }];
        let mut session = agent.claude_native("You are Felix.", tools, false).unwrap();
        let mut gaps = 0;
        let (answer, _) = session
            .say_with(
                "what is a heap?",
                &mut |_| {},
                &mut |_, _| "[n1] \"Heaps\"".into(),
                &mut || gaps += 1,
            )
            .unwrap();
        assert_eq!(answer, "Heaps keep the minimum on top.");
        assert_eq!(gaps, 1);
        let called = std::fs::read_to_string(format!("{}.called", log.display())).unwrap();
        assert!(called.contains("Heaps"), "{called}");
        let args = std::fs::read_to_string(format!("{}.args", log.display())).unwrap();
        assert!(
            !args.contains("/mcp/") && !args.contains("mcpServers"),
            "{args}"
        );
        let file = args
            .split_whitespace()
            .skip_while(|a| *a != "--mcp-config")
            .nth(1)
            .map(std::path::PathBuf::from)
            .unwrap();
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        drop(session);
        assert!(!file.exists());
    }

    #[cfg(unix)]
    #[test]
    fn failed_feature_discovery_never_launches_a_writing_request() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::TempDir::new().unwrap();
        let bin = dir.path().join("codex");
        let marker = dir.path().join("writing-started");
        std::fs::write(
            &bin,
            format!(
                "#!/bin/sh\nif [ \"$1\" = features ]; then exit 1; fi\ntouch '{}'\n",
                marker.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700)).unwrap();
        let cfg = config(ProviderKind::Codex, bin.to_str().unwrap(), None);
        assert!(AgentCli::new("codex".into(), Agent::Codex, &cfg)
            .complete(&request())
            .is_err());
        assert!(!marker.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_cli_that_stops_answering_is_stopped_and_tried_once_more() {
        let dir = tempfile::TempDir::new().unwrap();
        let quiet = script(
            dir.path(),
            "[ \"$1\" = features ] && exit 0\ncat >/dev/null\nsleep 30",
        );
        let cfg = config(ProviderKind::ClaudeCode, &quiet, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
            .with_limits(Duration::from_millis(300), Duration::from_secs(20));
        let started = Instant::now();
        match agent.complete(&request()) {
            Err(ProviderError::Retryable(message)) => assert!(
                message.ends_with("stopped answering and was stopped"),
                "{message}"
            ),
            other => panic!("expected a stop, got {other:?}"),
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );

        let slow = script(
            dir.path(),
            "[ \"$1\" = features ] && exit 0\ncat >/dev/null\nsleep 30\necho late",
        );
        let cfg = config(ProviderKind::Codex, &slow, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg)
            .with_limits(Duration::from_millis(100), Duration::from_millis(400));
        let started = Instant::now();
        assert!(agent.complete(&request()).is_err());
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );

        let talkative = script(
            dir.path(),
            r##"cat >/dev/null
for i in 1 2 3 4; do printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"x"}}}'; sleep 0.15; done
printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"xxxx"}'"##,
        );
        let cfg = config(ProviderKind::ClaudeCode, &talkative, None);
        let agent = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg)
            .with_limits(Duration::from_millis(400), Duration::from_secs(20));
        assert_eq!(
            agent.complete(&request()).unwrap(),
            "xxxx",
            "steady output is never cut off"
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_empty_answer_is_asked_for_once_more_before_giving_up() {
        let dir = tempfile::TempDir::new().unwrap();
        let mark = dir.path().join("tried");
        let bin = script(
            dir.path(),
            &format!(
                "[ \"$1\" = features ] && exit 0\ncat >/dev/null\nif [ -f '{0}' ]; then printf '%s\\n' '{{\"type\":\"item.completed\",\"item\":{{\"type\":\"agent_message\",\"text\":\"hello\"}}}}'; else touch '{0}'; fi",
                mark.display()
            ),
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        assert_eq!(agent.complete(&request()).unwrap(), "hello");

        let silent = script(
            dir.path(),
            "[ \"$1\" = features ] && exit 0\ncat >/dev/null",
        );
        let cfg = config(ProviderKind::Codex, &silent, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        match agent.complete(&request()) {
            Err(ProviderError::Retryable(message)) => {
                assert!(message.ends_with("gave no answer"), "{message}")
            }
            other => panic!("expected no answer, got {other:?}"),
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_failure_moves_on_to_the_next_provider_and_says_how_to_sign_in() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            "cat >/dev/null\necho 'Not logged in' >&2\nexit 1",
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        match agent.complete(&request()) {
            Err(ProviderError::Retryable(message)) => {
                assert!(message.contains("Not logged in"), "{message}");
                assert!(message.contains("press Sign in"), "{message}");
                assert_eq!(
                    crate::ai::why(crate::health::WritingState::Ready, Some("Codex"), &message),
                    "leo can't write yet: Codex needs you to sign in."
                );
            }
            other => panic!("expected a retryable failure, got {other:?}"),
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_failure_that_is_not_about_sign_in_never_asks_for_one() {
        let dir = tempfile::TempDir::new().unwrap();
        let bin = script(
            dir.path(),
            "cat >/dev/null\necho 'usage limit reached, 429' >&2\nexit 1",
        );
        let cfg = config(ProviderKind::Codex, &bin, None);
        let agent = AgentCli::new("codex".into(), Agent::Codex, &cfg);
        let message = agent.complete(&request()).unwrap_err().to_string();
        assert!(message.contains("usage limit reached"), "{message}");
        assert!(!message.contains("Sign in"), "{message}");
        assert_eq!(
            crate::ai::why(crate::health::WritingState::Ready, Some("Codex"), &message),
            "Your writing AI didn't answer just now (busy). Try again in a moment."
        );
    }

    #[test]
    fn claude_code_says_which_model_answered_and_how_many_tokens_it_took() {
        let stream = [
            r##"{"type":"system","subtype":"init","model":"claude-sonnet-5-5"}"##,
            r##"{"type":"result","subtype":"success","is_error":false,"result":"hi","usage":{"input_tokens":12,"cache_read_input_tokens":3000,"cache_creation_input_tokens":40,"output_tokens":7}}"##,
        ]
        .join("\n");
        let heard = read_stream(stream.as_bytes(), &mut |_| {});
        assert_eq!(heard.model.as_deref(), Some("claude-sonnet-5-5"));
        assert_eq!(heard.tokens, Some((3052, 7)));
        assert_eq!(heard.cache, 3000);
    }

    #[test]
    fn codex_says_its_model_and_effort_on_stderr() {
        let banner = "OpenAI Codex v0.130\n--------\nworkdir: /tmp/x\nmodel: gpt-6.1-sol\nprovider: openai\napproval: never\nsandbox: read-only\nreasoning effort: high\nreasoning summaries: auto\n--------\nuser\nhi\ntokens used\n12,345\n";
        assert_eq!(
            codex_banner(banner),
            (
                Some("gpt-6.1-sol".into()),
                Some("high".into()),
                Some(12_345)
            )
        );
        assert_eq!(
            codex_banner("tokens used: 99\nreasoning effort: none"),
            (None, None, Some(99))
        );
        assert_eq!(codex_banner(""), (None, None, None));
    }

    #[test]
    fn an_effort_setting_reaches_both_programs_and_odd_values_mean_medium() {
        let req = ChatRequest {
            system: None,
            prompt: "p".into(),
            temperature: 0.2,
            max_tokens: 10,
        };
        let mut cfg = config(ProviderKind::ClaudeCode, "claude", None);
        cfg.effort = Some(" High ".into());
        let (args, _) = AgentCli::new("claude_code".into(), Agent::ClaudeCode, &cfg).arguments(
            &req,
            &[],
            &[],
            &[],
            &[],
        );
        assert!(args.windows(2).any(|w| w == ["--effort", "high"]));
        let mut cfg = config(ProviderKind::Codex, "codex", None);
        cfg.effort = Some("medium".into());
        let (args, _) =
            AgentCli::new("codex".into(), Agent::Codex, &cfg).arguments(&req, &[], &[], &[], &[]);
        assert!(args
            .windows(2)
            .any(|w| w == ["-c", "model_reasoning_effort=\"medium\""]));
        cfg.effort = Some("high\"; rm".into());
        let (args, _) =
            AgentCli::new("codex".into(), Agent::Codex, &cfg).arguments(&req, &[], &[], &[], &[]);
        assert!(args
            .windows(2)
            .any(|w| w == ["-c", "model_reasoning_effort=\"medium\""]));
        assert!(!args.iter().any(|a| a.contains("rm")));
    }
}

#[cfg(test)]
mod sign_in_tests {
    #[test]
    #[cfg(unix)]
    fn signed_out_commands_are_missing_instead_of_unknown() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fake");
        std::fs::write(&path, "#!/bin/sh\nprintf 'Not logged in\\n' >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            super::signed_in(super::Agent::Codex, path.to_str().unwrap()),
            Some(false)
        );
        assert_eq!(super::last_signed_in(path.to_str().unwrap()), Some(false));
    }

    #[test]
    fn only_a_programs_own_sign_in_words_mark_its_login_refused() {
        use super::{answered, note_sign_in, refused, Agent};
        let bin = "/fake/login/401/sign-in-words";
        for said in [
            "usage limit reached, 429",
            "unknown error",
            "open the sign in page",
            "busy, request id 4401b, ray a401-9",
            "you are signed in as Sam, usage limit reached",
            "mcp server github: authentication required",
            "used 1,401 tokens",
            "",
        ] {
            assert_eq!(note_sign_in(Agent::Codex, bin, said), format!("{said}."));
            assert!(!refused(bin), "{said}");
        }
        for said in [
            "Your access token could not be refreshed. Please log out and sign in again.",
            "Could not parse your authentication token. Please try signing in again.",
            "Failed to authenticate. API Error: 401 OAuth access token is invalid.",
            "Not logged in · Please run /login",
            "request failed with status:401",
        ] {
            let text = note_sign_in(Agent::Codex, bin, said);
            let end = " If it is not signed in, choose Codex in Writing AI and press Sign in.";
            assert!(text.ends_with(end) && !text.contains(".."), "{text}");
            assert!(refused(bin), "{said}");
            note_sign_in(Agent::Codex, bin, said);
            answered(bin);
            assert!(!refused(bin), "{said}");
        }
    }

    #[test]
    fn sign_in_evidence_never_treats_unknown_or_missing_auth_as_ready() {
        use super::Agent;
        assert_eq!(
            super::sign_in_evidence(Agent::Codex, "Logged in using ChatGPT"),
            Some(true)
        );
        assert_eq!(
            super::sign_in_evidence(Agent::Codex, "Not logged in"),
            Some(false)
        );
        assert_eq!(
            super::sign_in_evidence(Agent::Codex, "Unknown command"),
            None
        );
        assert_eq!(
            super::sign_in_evidence(
                Agent::ClaudeCode,
                r#"{"loggedIn":true,"email":"private@example.invalid"}"#
            ),
            Some(true)
        );
        assert_eq!(
            super::sign_in_evidence(Agent::ClaudeCode, r#"{"loggedIn":false}"#),
            Some(false)
        );
        assert_eq!(
            super::sign_in_evidence(Agent::ClaudeCode, r#"{"token":"SECRET_SENTINEL"}"#),
            None
        );
    }
}

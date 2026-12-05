use std::sync::Mutex;

use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine;
use serde_json::{json, Value};

use crate::AppState;

pub(crate) const ACCOUNT: &str = "leo-mcp-token";
const BODY_BYTES: usize = 64 * 1024;
const AT_ONCE: usize = 8;
const SEARCH_MOST: usize = 50;
const LIST_PAGE: usize = 100;
const PART_CHARS: usize = 50_000;
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

pub(crate) struct Door {
    token: Mutex<Option<Option<String>>>,
    changing: tokio::sync::Mutex<()>,
    busy: tokio::sync::Semaphore,
}

impl Default for Door {
    fn default() -> Self {
        Door {
            token: Mutex::new(None),
            changing: Default::default(),
            busy: tokio::sync::Semaphore::new(AT_ONCE),
        }
    }
}

impl Door {
    fn known(&self) -> Option<Option<String>> {
        self.token.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn put(&self, token: Option<String>) {
        *self.token.lock().unwrap_or_else(|e| e.into_inner()) = Some(token);
    }
}

fn fresh_token() -> String {
    let bytes = [
        *uuid::Uuid::new_v4().as_bytes(),
        *uuid::Uuid::new_v4().as_bytes(),
    ]
    .concat();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

async fn current(state: &AppState) -> Option<String> {
    if let Some(known) = state.mcp.known() {
        return known;
    }
    let access = state.calendar_access.clone()?;
    let saved = crate::routes::off(move || access.get(ACCOUNT).ok().flatten())
        .await
        .ok()
        .flatten()
        .filter(|t| !t.is_empty());
    let mut slot = state.mcp.token.lock().unwrap_or_else(|e| e.into_inner());
    slot.get_or_insert(saved).clone()
}

pub(crate) async fn get_access(State(state): State<AppState>) -> Json<Value> {
    let token = current(&state).await;
    Json(json!({ "on": token.is_some(), "token": token }))
}

#[derive(serde::Deserialize)]
pub(crate) struct Change {
    on: bool,
    #[serde(default)]
    renew: bool,
}

pub(crate) async fn change_access(
    State(state): State<AppState>,
    Json(change): Json<Change>,
) -> Response {
    let Some(access) = state.calendar_access.clone() else {
        return refused("This copy of leo cannot keep a token.");
    };
    let _one = state.mcp.changing.lock().await;
    let had = current(&state).await;
    if !change.on {
        state.mcp.put(None);
        let gone = crate::routes::off(move || access.delete(ACCOUNT)).await;
        if !matches!(gone, Ok(Ok(()))) {
            return refused("leo stopped answering other tools but could not forget the token.");
        }
        return Json(json!({ "on": false, "token": null })).into_response();
    }
    let token = match had {
        Some(token) if !change.renew => token,
        _ => {
            let token = fresh_token();
            let kept = token.clone();
            let saved = crate::routes::off(move || access.set(ACCOUNT, &kept)).await;
            if !matches!(saved, Ok(Ok(()))) {
                return refused("leo could not save the token.");
            }
            state.mcp.put(Some(token.clone()));
            token
        }
    };
    Json(json!({ "on": true, "token": token })).into_response()
}

fn refused(said: &str) -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": said })),
    )
        .into_response()
}

pub(crate) async fn not_here(State(state): State<AppState>) -> StatusCode {
    match current(&state).await {
        Some(_) => StatusCode::METHOD_NOT_ALLOWED,
        None => StatusCode::NOT_FOUND,
    }
}

pub(crate) async fn serve(State(state): State<AppState>, request: Request) -> Response {
    let Some(token) = current(&state).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let headers = request.headers();
    if headers.contains_key(header::ORIGIN) {
        return (
            StatusCode::FORBIDDEN,
            Json(failure(
                Value::Null,
                -32600,
                "Requests from web pages are refused.",
            )),
        )
            .into_response();
    }
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if !crate::token::same(given.trim(), &token) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if let Some(asked) = headers.get("mcp-protocol-version") {
        if !VERSIONS.iter().any(|v| asked.as_bytes() == v.as_bytes()) {
            return (
                StatusCode::BAD_REQUEST,
                Json(failure(
                    Value::Null,
                    -32600,
                    "Unsupported protocol version.",
                )),
            )
                .into_response();
        }
    }
    let Ok(_turn) = state.mcp.busy.try_acquire() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::RETRY_AFTER, "1")],
        )
            .into_response();
    };
    let body = match axum::body::to_bytes(request.into_body(), BODY_BYTES).await {
        Ok(body) => body,
        Err(_) => return StatusCode::PAYLOAD_TOO_LARGE.into_response(),
    };
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(failure(Value::Null, -32700, "The body is not JSON.")),
        )
            .into_response();
    };
    let (Some(method), Some(id)) = (message["method"].as_str(), message.get("id")) else {
        return if message.is_object() {
            StatusCode::ACCEPTED.into_response()
        } else {
            (
                StatusCode::BAD_REQUEST,
                Json(failure(Value::Null, -32600, "Send one JSON-RPC message.")),
            )
                .into_response()
        };
    };
    let id = id.clone();
    let params = &message["params"];
    let answer = match method {
        "initialize" => Ok(hello(params)),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => call(&state, params).await,
        _ => Err((-32601, "Method not found.".to_string())),
    };
    Json(match answer {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, said)) => failure(id, code, &said),
    })
    .into_response()
}

fn failure(id: Value, code: i64, said: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": said } })
}

fn hello(params: &Value) -> Value {
    let asked = params["protocolVersion"].as_str().unwrap_or("");
    let version = VERSIONS
        .iter()
        .find(|v| **v == asked)
        .unwrap_or(&VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "leo", "version": env!("CARGO_PKG_VERSION") },
        "instructions": "Read-only access to the notes and recording transcripts in leo. Nothing here can change a note.",
    })
}

fn tools() -> Value {
    let read_only = json!({ "readOnlyHint": true, "openWorldHint": false });
    json!([
        {
            "name": "search_notes",
            "description": "Read only. Search the notes in leo by words, titles and meaning. Returns each match's id, title, folder and a snippet.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Search words" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": SEARCH_MOST, "description": "Most results, 10 by default" }
                },
                "required": ["query"]
            },
            "annotations": read_only,
        },
        {
            "name": "read_note",
            "description": "Read only. Read one note's Markdown by id, with its title, folder and dates. A long note comes in parts; ask for the next with part.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The note's id" },
                    "part": { "type": "integer", "minimum": 1, "description": "Part number, 1 by default" }
                },
                "required": ["id"]
            },
            "annotations": read_only,
        },
        {
            "name": "list_notes",
            "description": "Read only. List notes, newest first, 100 at a time, optionally in one folder. Pass next_cursor back as cursor for more.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "A folder path; empty for the top level; omit for every folder" },
                    "cursor": { "type": "string" }
                }
            },
            "annotations": read_only,
        },
        {
            "name": "read_transcript",
            "description": "Read only. Read the transcript of the recordings a note was made from, as timed lines. A long transcript comes in parts; ask for the next with part.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "note_id": { "type": "string", "description": "The note's id" },
                    "part": { "type": "integer", "minimum": 1, "description": "Part number, 1 by default" }
                },
                "required": ["note_id"]
            },
            "annotations": read_only,
        },
    ])
}

fn text_of(value: &Value) -> Value {
    json!({ "content": [{ "type": "text", "text": value.to_string() }] })
}

fn trouble(said: impl Into<String>) -> Value {
    json!({ "content": [{ "type": "text", "text": said.into() }], "isError": true })
}

fn piece(text: &str, part: usize) -> Option<(String, usize)> {
    let total = text.chars().count().div_ceil(PART_CHARS).max(1);
    (1..=total).contains(&part).then(|| {
        let shown = text
            .chars()
            .skip((part - 1) * PART_CHARS)
            .take(PART_CHARS)
            .collect();
        (shown, total)
    })
}

async fn call(state: &AppState, params: &Value) -> Result<Value, (i64, String)> {
    let args = &params["arguments"];
    let part = args["part"].as_u64().unwrap_or(1) as usize;
    match params["name"].as_str().unwrap_or("") {
        "search_notes" => {
            let query = args["query"].as_str().unwrap_or("").trim().to_string();
            if query.is_empty() {
                return Ok(trouble("Give some search words in query."));
            }
            let limit = (args["limit"].as_u64().unwrap_or(10) as usize).clamp(1, SEARCH_MOST);
            let words: Vec<String> = query
                .split_whitespace()
                .map(|w| w.trim_start_matches('#').to_lowercase())
                .filter(|w| !w.is_empty())
                .collect();
            let (total, hits) = crate::routes::notes::fresh_search(state, query, 0, limit)
                .await
                .map_err(|_| (-32603, "leo could not search the notes.".to_string()))?;
            let found: Vec<Value> = hits
                .iter()
                .map(|(note, _)| {
                    json!({
                        "id": note.id,
                        "title": note.title,
                        "folder": note.directory,
                        "snippet": crate::routes::notes::excerpt(&note.body, &words),
                    })
                })
                .collect();
            Ok(text_of(&json!({ "results": found, "total": total })))
        }
        "read_note" => {
            let id = args["id"].as_str().unwrap_or("").to_string();
            let note = state
                .read_store(move |store| Ok(store.notes.iter().find(|n| n.id == id).cloned()))
                .await
                .map_err(|_| (-32603, "leo could not read the notes.".to_string()))?;
            let Some(note) = note else {
                return Ok(trouble("No note has that id."));
            };
            let Some((body, parts)) = piece(&note.body, part) else {
                return Ok(trouble("That part is outside the note."));
            };
            Ok(text_of(&json!({
                "id": note.id,
                "title": note.title,
                "folder": note.directory,
                "created_at": note.created_at,
                "updated_at": note.updated_at,
                "part": part,
                "parts": parts,
                "markdown": body,
            })))
        }
        "list_notes" => {
            let folder = args["folder"].as_str().map(str::to_string);
            let from = args["cursor"]
                .as_str()
                .and_then(|c| c.parse::<usize>().ok())
                .unwrap_or(0);
            let listed = state
                .read_store(move |store| {
                    let notes = store.list_notes(folder.as_deref());
                    let total = notes.len();
                    let page: Vec<Value> = notes
                        .into_iter()
                        .skip(from)
                        .take(LIST_PAGE)
                        .map(|n| {
                            json!({
                                "id": n.id,
                                "title": n.title,
                                "folder": n.directory,
                                "updated_at": n.updated_at,
                            })
                        })
                        .collect();
                    Ok((total, page))
                })
                .await
                .map_err(|_| (-32603, "leo could not read the notes.".to_string()))?;
            let (total, page) = listed;
            let next = from + page.len();
            Ok(text_of(&json!({
                "notes": page,
                "total": total,
                "next_cursor": (next < total).then(|| next.to_string()),
            })))
        }
        "read_transcript" => {
            let id = args["note_id"].as_str().unwrap_or("").to_string();
            let found = state
                .read_store(move |store| {
                    Ok(store
                        .notes
                        .iter()
                        .find(|n| n.id == id)
                        .map(|n| (n.clone(), store.notes_dir.clone())))
                })
                .await
                .map_err(|_| (-32603, "leo could not read the notes.".to_string()))?;
            let Some((note, notes_dir)) = found else {
                return Ok(trouble("No note has that id."));
            };
            let lines =
                crate::routes::off(move || crate::tools::transcript_lines(&notes_dir, &note))
                    .await
                    .map_err(|_| (-32603, "leo could not read the recording.".to_string()))?;
            let lines = match lines {
                Ok(lines) => lines,
                Err(why) => return Ok(trouble(why)),
            };
            let Some((text, parts)) = piece(&lines.join("\n"), part) else {
                return Ok(trouble("That part is outside the transcript."));
            };
            Ok(text_of(
                &json!({ "part": part, "parts": parts, "transcript": text }),
            ))
        }
        _ => Err((-32602, "Unknown tool.".to_string())),
    }
}

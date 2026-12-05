use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::{start_in, CalendarAccess, Places, Powers, Running, StartOptions};

const SIGN_IN: &str = "0123456789abcdef0123456789abcdef";

#[derive(Default)]
struct Secrets(Mutex<HashMap<String, String>>);

impl CalendarAccess for Secrets {
    fn fetch(&self, _url: &str) -> anyhow::Result<Vec<u8>> {
        anyhow::bail!("no network in tests")
    }
    fn get(&self, account: &str) -> anyhow::Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(account).cloned())
    }
    fn set(&self, account: &str, value: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().insert(account.into(), value.into());
        Ok(())
    }
    fn delete(&self, account: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().remove(account);
        Ok(())
    }
}

struct Engine {
    running: Running,
    secrets: Arc<Secrets>,
    note: String,
    _dir: tempfile::TempDir,
}

async fn engine(token: Option<&str>) -> Engine {
    let dir = tempfile::tempdir().unwrap();
    let mut store = leo_core::store::Store::load_from(&dir.path().join("notes")).unwrap();
    let note = store
        .create_note(
            "Lecture on graphs",
            "Breadth-first search visits neighbours first.",
            "school",
        )
        .unwrap()
        .id
        .clone();
    store.save().unwrap();
    leo_core::recording::save(
        &store.notes_dir,
        &note,
        &super::combine::transcript("session-mcp01"),
    )
    .unwrap();
    let secrets = Arc::new(Secrets::default());
    if let Some(token) = token {
        secrets.set(crate::routes::mcp::ACCOUNT, token).unwrap();
    }
    let running = start_in(
        Places {
            store,
            sessions: dir.path().join("sessions.json"),
        },
        StartOptions {
            port: 0,
            token: SIGN_IN.into(),
        },
        Powers {
            calendar_access: Some(secrets.clone()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    Engine {
        running,
        secrets,
        note,
        _dir: dir,
    }
}

async fn send(
    port: u16,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &str,
) -> (u16, String, String) {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let mut head = format!(
        "{method} {path} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n",
        body.len()
    );
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        head.push_str(&format!("Host: 127.0.0.1:{port}\r\n"));
    }
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(body.as_bytes()).await.unwrap();
    let mut reply = Vec::new();
    let _ = stream.read_to_end(&mut reply).await;
    let reply = String::from_utf8_lossy(&reply).to_string();
    let status = reply[9..12].parse().unwrap();
    let (head, body) = reply.split_once("\r\n\r\n").unwrap_or((&reply, ""));
    (status, head.to_string(), body.to_string())
}

async fn rpc(port: u16, token: &str, message: Value) -> (u16, Value) {
    let bearer = format!("Bearer {token}");
    let (status, _, body) = send(
        port,
        "POST",
        "/mcp",
        &[
            ("Authorization", &bearer),
            ("Content-Type", "application/json"),
            ("Accept", "application/json, text/event-stream"),
        ],
        &message.to_string(),
    )
    .await;
    (status, serde_json::from_str(&body).unwrap_or(Value::Null))
}

async fn tool(port: u16, token: &str, name: &str, arguments: Value) -> Value {
    let (status, reply) = rpc(
        port,
        token,
        json!({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": name, "arguments": arguments}}),
    )
    .await;
    assert_eq!(status, 200, "{reply}");
    assert_ne!(reply["result"]["isError"], true, "{reply}");
    serde_json::from_str(reply["result"]["content"][0]["text"].as_str().unwrap()).unwrap()
}

async fn signed_in(port: u16) -> String {
    let (_, head, _) = send(port, "GET", &format!("/?token={SIGN_IN}"), &[], "").await;
    let cookie = head
        .lines()
        .find(|l| l.to_lowercase().starts_with("set-cookie:"))
        .map(|l| l[11..].trim())
        .unwrap();
    cookie.split(';').next().unwrap().to_string()
}

async fn switch(port: u16, cookie: &str, change: Value) -> Value {
    let (status, _, body) = send(
        port,
        "POST",
        "/api/mcp",
        &[("Cookie", cookie), ("Content-Type", "application/json")],
        &change.to_string(),
    )
    .await;
    assert_eq!(status, 200, "{body}");
    serde_json::from_str(&body).unwrap()
}

#[tokio::test]
async fn while_the_switch_is_off_the_endpoint_is_not_there() {
    let e = engine(None).await;
    let port = e.running.port();
    let (status, _) = rpc(
        port,
        "anything",
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize"}),
    )
    .await;
    assert_eq!(status, 404);
    assert_eq!(send(port, "GET", "/mcp", &[], "").await.0, 404);
    e.running.stop().await;
}

#[tokio::test]
async fn only_the_token_bearer_on_this_host_without_an_origin_is_answered() {
    let token = "t".repeat(43);
    let e = engine(Some(&token)).await;
    let port = e.running.port();
    let ask = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"}).to_string();
    let no_token = send(port, "POST", "/mcp", &[], &ask).await;
    assert_eq!(no_token.0, 401);
    let wrong = format!("Bearer {}", "u".repeat(43));
    assert_eq!(
        send(port, "POST", "/mcp", &[("Authorization", &wrong)], &ask)
            .await
            .0,
        401
    );
    let cookie = signed_in(port).await;
    assert_eq!(
        send(port, "POST", "/mcp", &[("Cookie", &cookie)], &ask)
            .await
            .0,
        401
    );
    let right = format!("Bearer {token}");
    let foreign = format!("evil.example:{port}");
    assert_eq!(
        send(
            port,
            "POST",
            "/mcp",
            &[("Host", &foreign), ("Authorization", &right)],
            &ask
        )
        .await
        .0,
        421
    );
    for origin in [
        "http://evil.example",
        "null",
        &format!("http://127.0.0.1:{port}"),
    ] {
        assert_eq!(
            send(
                port,
                "POST",
                "/mcp",
                &[("Origin", origin), ("Authorization", &right)],
                &ask
            )
            .await
            .0,
            403
        );
    }
    let (status, head, _) = send(port, "POST", "/mcp", &[("Authorization", &right)], &ask).await;
    assert_eq!(status, 200);
    assert!(!head.to_lowercase().contains("access-control"), "{head}");
    assert_eq!(
        send(port, "GET", "/mcp", &[("Authorization", &right)], "")
            .await
            .0,
        405
    );
    let old = format!("Bearer {token}");
    assert_eq!(
        send(
            port,
            "POST",
            "/mcp",
            &[
                ("Authorization", &old),
                ("MCP-Protocol-Version", "1999-01-01")
            ],
            &ask
        )
        .await
        .0,
        400
    );
    e.running.stop().await;
}

#[tokio::test]
async fn a_body_past_the_limit_is_refused() {
    let token = "t".repeat(43);
    let e = engine(Some(&token)).await;
    let port = e.running.port();
    let big = format!(
        "{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\",\"pad\":\"{}\"}}",
        "x".repeat(70_000)
    );
    let bearer = format!("Bearer {token}");
    assert_eq!(
        send(port, "POST", "/mcp", &[("Authorization", &bearer)], &big)
            .await
            .0,
        413
    );
    e.running.stop().await;
}

#[tokio::test]
async fn other_tools_can_search_list_and_read_notes_and_transcripts() {
    let token = "t".repeat(43);
    let e = engine(Some(&token)).await;
    let port = e.running.port();
    let (status, hello) = rpc(
        port,
        &token,
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}}}),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    assert!(hello["result"]["capabilities"]["tools"].is_object());
    let (status, _, _) = send(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &format!("Bearer {token}"))],
        &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string(),
    )
    .await;
    assert_eq!(status, 202);
    let (_, listed) = rpc(
        port,
        &token,
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
    )
    .await;
    let tools = listed["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        ["search_notes", "read_note", "list_notes", "read_transcript"]
    );
    for t in tools {
        assert!(t["description"].as_str().unwrap().starts_with("Read only."));
        assert_eq!(t["annotations"]["readOnlyHint"], true);
    }
    let found = tool(
        port,
        &token,
        "search_notes",
        json!({"query": "graphs", "limit": 5}),
    )
    .await;
    assert_eq!(found["results"][0]["id"], e.note);
    assert_eq!(found["results"][0]["folder"], "school");
    let read = tool(port, &token, "read_note", json!({"id": e.note})).await;
    assert_eq!(read["title"], "Lecture on graphs");
    assert!(read["markdown"].as_str().unwrap().contains("Breadth-first"));
    assert_eq!(read["parts"], 1);
    let all = tool(port, &token, "list_notes", json!({})).await;
    assert_eq!(all["total"], 1);
    assert!(all["next_cursor"].is_null());
    let none = tool(port, &token, "list_notes", json!({"folder": "home"})).await;
    assert_eq!(none["total"], 0);
    let heard = tool(port, &token, "read_transcript", json!({"note_id": e.note})).await;
    assert_eq!(heard["transcript"], "[0:00] said in session-mcp01");
    let (_, missing) = rpc(
        port,
        &token,
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "read_note", "arguments": {"id": "nope"}}}),
    )
    .await;
    assert_eq!(missing["result"]["isError"], true);
    let (_, unknown) = rpc(
        port,
        &token,
        json!({"jsonrpc": "2.0", "id": 4, "method": "notes/write"}),
    )
    .await;
    assert_eq!(unknown["error"]["code"], -32601);
    e.running.stop().await;
}

#[tokio::test]
async fn a_new_token_revokes_the_old_and_off_forgets_it() {
    let e = engine(None).await;
    let port = e.running.port();
    let cookie = signed_in(port).await;
    let first = switch(port, &cookie, json!({"on": true})).await;
    let first = first["token"].as_str().unwrap().to_string();
    assert_eq!(first.len(), 43);
    assert_eq!(
        e.secrets
            .get(crate::routes::mcp::ACCOUNT)
            .unwrap()
            .as_deref(),
        Some(first.as_str())
    );
    let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
    assert_eq!(rpc(port, &first, ping.clone()).await.0, 200);
    let second = switch(port, &cookie, json!({"on": true, "renew": true})).await;
    let second = second["token"].as_str().unwrap().to_string();
    assert_ne!(first, second);
    assert_eq!(rpc(port, &first, ping.clone()).await.0, 401);
    assert_eq!(rpc(port, &second, ping.clone()).await.0, 200);
    let off = switch(port, &cookie, json!({"on": false})).await;
    assert_eq!(off["on"], false);
    assert_eq!(rpc(port, &second, ping).await.0, 404);
    assert_eq!(e.secrets.get(crate::routes::mcp::ACCOUNT).unwrap(), None);
    let (status, _, _) = send(port, "GET", "/api/mcp", &[], "").await;
    assert_eq!(status, 401);
    e.running.stop().await;
}

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const START_LIMIT: Duration = Duration::from_secs(15);
const ANSWER_LIMIT: Duration = Duration::from_secs(600);

const NOTES: [(&str, &str, &str); 12] = [
    (
        "bio",
        "Cell biology",
        "Mitochondria make ATP. Ribosomes build proteins.",
    ),
    (
        "bio",
        "Energy in cells",
        "Glycolysis feeds the mitochondria with pyruvate.",
    ),
    (
        "bio",
        "Plant cells",
        "Chloroplasts capture light; cell walls hold shape.",
    ),
    ("bio", "Genetics", "DNA is copied before a cell divides."),
    (
        "cs130",
        "Heaps",
        "A binary heap keeps the minimum at the root.",
    ),
    (
        "cs130",
        "Graph traversals",
        "BFS uses a queue; DFS uses a stack.",
    ),
    (
        "cs130",
        "Hash tables",
        "Open addressing probes for a free slot.",
    ),
    (
        "cs130",
        "Sorting",
        "Merge sort is stable; quicksort is not.",
    ),
    (
        "history",
        "French Revolution",
        "1789: the Estates-General meets.",
    ),
    (
        "history",
        "Industrial Revolution",
        "Steam power changes factories.",
    ),
    (
        "",
        "Exam review",
        "Review mitochondria, heaps and the French Revolution.",
    ),
    (
        "",
        "Reading list",
        "Finish the chapter on graph traversals.",
    ),
];

const TASKS: [(&str, &[&str]); 3] = [
    (
        "Which of my notes mention mitochondria? Give each note's exact title.",
        &["Cell biology", "Energy in cells", "Exam review"],
    ),
    (
        "List the exact titles of every note in my cs130 folder.",
        &["Heaps", "Graph traversals", "Hash tables", "Sorting"],
    ),
    (
        "Find my notes about heaps, graph traversals and the French Revolution and say which folder each is in.",
        &["Heaps", "Graph traversals", "French Revolution"],
    ),
];

struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn engine(home: &Path, scripts: bool) -> (Server, u16) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let mut command = Command::new(env!("CARGO_BIN_EXE_leo-test-server"));
    command
        .args(["--port", &port.to_string()])
        .env("LEO_HOME", home)
        .env("LEO_INSTALL_NO_MODEL", "1")
        .env("LEO_NO_MICROPHONE", "1")
        .env("LEO_NO_UPDATE_CHECK", "1")
        .env("LEO_NO_OPEN", "1")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if !scripts {
        command.env("LEO_TEST_NO_SCRIPTS", "1");
    }
    let mut server = Server(command.spawn().unwrap());
    let deadline = Instant::now() + START_LIMIT;
    while TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).is_err() {
        assert!(server.0.try_wait().unwrap().is_none(), "engine exited");
        assert!(Instant::now() < deadline, "engine did not start");
        std::thread::sleep(Duration::from_millis(20));
    }
    (server, port)
}

fn request(port: u16, head: &str, body: &str) -> String {
    let mut stream = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).unwrap();
    stream.set_read_timeout(Some(ANSWER_LIMIT)).unwrap();
    write!(
        stream,
        "{head}\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).unwrap();
    let at = response
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map_or(response.len(), |at| at + 4);
    let head = String::from_utf8_lossy(&response[..at]).to_string();
    let body = if head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        unchunked(&response[at..])
    } else {
        response[at..].to_vec()
    };
    format!("{head}{}", String::from_utf8_lossy(&body))
}

fn unchunked(mut rest: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(end) = rest.windows(2).position(|w| w == b"\r\n") {
        let Ok(size) = usize::from_str_radix(String::from_utf8_lossy(&rest[..end]).trim(), 16)
        else {
            break;
        };
        let after = &rest[end + 2..];
        if size == 0 || after.len() < size {
            break;
        }
        out.extend_from_slice(&after[..size]);
        rest = after[size..]
            .strip_prefix(b"\r\n")
            .unwrap_or(&after[size..]);
    }
    out
}

struct Measured {
    steps: usize,
    input: u64,
    output: u64,
    took: Duration,
    found: usize,
    answered: bool,
}

fn ask(port: u16, cookie: &str, question: &str, expected: &[&str]) -> Measured {
    let body =
        serde_json::json!({ "messages": [{ "role": "user", "text": question }], "access": "read" })
            .to_string();
    let started = Instant::now();
    let response = request(
        port,
        &format!("POST /api/chat HTTP/1.1\r\nCookie: {cookie}"),
        &body,
    );
    let took = started.elapsed();
    let body = response.split_once("\r\n\r\n").map_or("", |(_, body)| body);
    let mut measured = Measured {
        steps: 0,
        input: 0,
        output: 0,
        took,
        found: 0,
        answered: false,
    };
    let mut answer = String::new();
    for line in body
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
    {
        if line.get("step").is_some() {
            measured.steps += 1;
        }
        if let Some(text) = line["t"].as_str() {
            answer.push_str(text);
        }
        if let Some(spent) = line.get("spent") {
            measured.input += spent["input"].as_u64().unwrap_or(0);
            measured.output += spent["output"].as_u64().unwrap_or(0);
        }
    }
    measured.answered = !answer.trim().is_empty();
    measured.found = expected
        .iter()
        .filter(|title| answer.contains(**title))
        .count();
    measured
}

fn home_with_notes(config: &Path) -> tempfile::TempDir {
    let home = tempfile::tempdir().unwrap();
    std::fs::copy(config, home.path().join("config.toml")).unwrap();
    for (folder, title, body) in NOTES {
        let dir = home.path().join("notes").join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{title}.md")), body).unwrap();
    }
    home
}

fn signed_in(home: &Path, port: u16) -> String {
    let token = std::fs::read_to_string(home.join("serve-token")).unwrap();
    let response = request(port, &format!("GET /?token={} HTTP/1.1", token.trim()), "");
    response
        .lines()
        .find_map(|l| {
            l.strip_prefix("set-cookie: ")
                .or_else(|| l.strip_prefix("Set-Cookie: "))
        })
        .and_then(|c| c.split(';').next())
        .expect("the engine gave no session cookie")
        .to_string()
}

#[test]
#[ignore = "asks the writing AI chosen in this computer's leo config; run by hand: cargo test -p leo-host --test felix_bench -- --ignored --nocapture"]
fn code_mode_against_direct_tools() {
    let config = leo_core::paths::config_dir()
        .unwrap()
        .join(leo_core::paths::own::CONFIG);
    assert!(
        config.exists(),
        "choose a writing AI in leo first: {}",
        config.display()
    );
    println!("mode\ttask\tsteps\tinput\toutput\tseconds\tfound\tanswered");
    for scripts in [true, false] {
        let home = home_with_notes(&config);
        let (_server, port) = engine(home.path(), scripts);
        let cookie = signed_in(home.path(), port);
        for (n, (question, expected)) in TASKS.iter().enumerate() {
            let m = ask(port, &cookie, question, expected);
            println!(
                "{}\t{}\t{}\t{}\t{}\t{:.1}\t{}/{}\t{}",
                if scripts { "code" } else { "direct" },
                n + 1,
                m.steps,
                m.input,
                m.output,
                m.took.as_secs_f32(),
                m.found,
                expected.len(),
                m.answered
            );
        }
    }
}

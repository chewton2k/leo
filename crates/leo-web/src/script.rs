use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Ctx, Exception, Function, Runtime, Value};

pub(crate) struct Limits {
    pub(crate) time: Duration,
    pub(crate) memory: usize,
    pub(crate) calls: usize,
    pub(crate) output: usize,
}

pub(crate) const LIMITS: Limits = Limits {
    time: Duration::from_secs(5),
    memory: 32 << 20,
    calls: 40,
    output: 12_000,
};

const STACK: usize = 512 << 10;
const POLL: Duration = Duration::from_millis(50);

#[derive(Debug)]
pub(crate) struct Ran {
    pub(crate) text: String,
    pub(crate) calls: usize,
}

type Ask = (String, serde_json::Value, mpsc::Sender<String>);

pub(crate) fn run(
    code: &str,
    tools: &[&str],
    limits: &Limits,
    stopped: &dyn Fn() -> bool,
    call: &mut dyn FnMut(&str, serde_json::Value) -> String,
) -> Result<Ran, String> {
    let (asks, asked) = mpsc::channel::<Ask>();
    let stop = Arc::new(AtomicBool::new(false));
    std::thread::scope(|scope| {
        let flag = Arc::clone(&stop);
        let js = scope.spawn(move || evaluate(code, tools, limits, flag, asks));
        let mut calls = 0;
        let mut open = true;
        while !js.is_finished() {
            if open {
                match asked.recv_timeout(POLL) {
                    Ok((name, args, answer)) => {
                        if stopped() {
                            stop.store(true, Ordering::Relaxed);
                            let _ = answer.send("That did not work: the reply was stopped.".into());
                            continue;
                        }
                        calls += 1;
                        let _ = answer.send(call(&name, args));
                        continue;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => open = false,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            } else {
                std::thread::sleep(POLL);
            }
            if stopped() {
                stop.store(true, Ordering::Relaxed);
            }
        }
        let text = js
            .join()
            .unwrap_or_else(|_| Err("the script stopped unexpectedly".into()))?;
        Ok(Ran { text, calls })
    })
}

fn evaluate(
    code: &str,
    tools: &[&str],
    limits: &Limits,
    stop: Arc<AtomicBool>,
    asks: mpsc::Sender<Ask>,
) -> Result<String, String> {
    let runtime = Runtime::new().map_err(|e| e.to_string())?;
    runtime.set_memory_limit(limits.memory);
    runtime.set_max_stack_size(STACK);
    let waited = Arc::new(AtomicU64::new(0));
    let started = Instant::now();
    let budget = limits.time;
    let (late, timed_out) = (Arc::clone(&waited), Arc::new(AtomicBool::new(false)));
    let marked = Arc::clone(&timed_out);
    runtime.set_interrupt_handler(Some(Box::new(move || {
        let busy = started
            .elapsed()
            .saturating_sub(Duration::from_nanos(late.load(Ordering::Relaxed)));
        let over = busy > budget;
        if over {
            marked.store(true, Ordering::Relaxed);
        }
        over || stop.load(Ordering::Relaxed)
    })));
    let context = Context::full(&runtime).map_err(|e| e.to_string())?;
    let result = context.with(|ctx| -> Result<String, String> {
        let printed = std::rc::Rc::new(std::cell::RefCell::new(String::new()));
        let made = std::rc::Rc::new(std::cell::Cell::new(0usize));
        let most = limits.calls;
        let names: std::collections::HashSet<String> =
            tools.iter().map(|t| t.to_string()).collect();
        let reach = Function::new(
            ctx.clone(),
            move |ctx: Ctx<'_>, name: String, args: String| -> rquickjs::Result<String> {
                if !names.contains(&name) {
                    return Err(Exception::throw_message(
                        &ctx,
                        &format!("leo.{name} is not available in a script"),
                    ));
                }
                if made.get() >= most {
                    return Err(Exception::throw_message(
                        &ctx,
                        &format!("a script can make at most {most} reads"),
                    ));
                }
                made.set(made.get() + 1);
                let args = serde_json::from_str(&args).unwrap_or(serde_json::Value::Null);
                let (answer, answered) = mpsc::channel();
                let asked = Instant::now();
                let reply = asks
                    .send((name, args, answer))
                    .ok()
                    .and_then(|_| answered.recv().ok());
                waited.fetch_add(asked.elapsed().as_nanos() as u64, Ordering::Relaxed);
                reply.ok_or_else(|| Exception::throw_message(&ctx, "the reply was stopped"))
            },
        )
        .map_err(|e| e.to_string())?;
        let out = std::rc::Rc::clone(&printed);
        let room = std::rc::Rc::new(std::cell::Cell::new(limits.output + 1));
        let print = Function::new(ctx.clone(), move |line: String| {
            let left = room.get();
            if left == 0 {
                return;
            }
            let mut out = out.borrow_mut();
            if !out.is_empty() {
                out.push('\n');
            }
            let kept: String = line.chars().take(left).collect();
            room.set(left - kept.chars().count().min(left));
            out.push_str(&kept);
        })
        .map_err(|e| e.to_string())?;
        let globals = ctx.globals();
        globals.set("__leo_call", reach).map_err(|e| e.to_string())?;
        globals.set("__leo_print", print).map_err(|e| e.to_string())?;
        let listed = serde_json::to_string(tools).unwrap_or_else(|_| "[]".into());
        ctx.eval::<(), _>(format!(
            "((call, print) => {{\
               const tools = Object.freeze(Object.fromEntries({listed}.map((n) => [n, (a) => call(n, JSON.stringify(a ?? {{}}))])));\
               globalThis.leo = new Proxy(tools, {{ get: (t, k) => k in t ? t[k] : () => {{ throw new Error(`leo.${{String(k)}} is not available in a script; use ${{Object.keys(t).join(', ')}}`); }} }});\
               globalThis.console = Object.freeze({{ log: (...a) => print(a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')) }});\
             }})(__leo_call, __leo_print); delete globalThis.__leo_call; delete globalThis.__leo_print;"
        ))
        .map_err(|e| e.to_string())?;
        let value = ctx
            .eval::<Value, _>(format!("(function () {{\n{code}\n}})()"))
            .catch(&ctx)
            .map_err(|e| match &e {
                rquickjs::CaughtError::Value(thrown) if thrown.is_null() => {
                    format!("the script used more than {} MB", limits.memory >> 20)
                }
                _ => e.to_string(),
            })?;
        let returned = if value.is_undefined() {
            None
        } else if let Some(text) = value.as_string() {
            Some(text.to_string().map_err(|e| e.to_string())?)
        } else {
            ctx.json_stringify(value)
                .map_err(|e| e.to_string())?
                .map(|s| s.to_string())
                .transpose()
                .map_err(|e| e.to_string())?
        };
        let mut text = printed.borrow().clone();
        if let Some(returned) = returned {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(&returned);
        }
        Ok(text)
    });
    let result = result.map_err(|e| {
        if timed_out.load(Ordering::Relaxed) {
            format!(
                "the script ran longer than {} seconds",
                limits.time.as_secs_f32()
            )
        } else {
            e
        }
    })?;
    Ok(cut(result, limits.output))
}

fn cut(text: String, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((at, _)) => format!(
            "{}\n…the output was cut at {most} characters; print less.",
            &text[..at]
        ),
        None => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn small() -> Limits {
        Limits {
            time: Duration::from_millis(200),
            memory: 4 << 20,
            calls: 3,
            output: 40,
        }
    }

    fn quiet(code: &str, limits: &Limits) -> Result<Ran, String> {
        run(code, &[], limits, &|| false, &mut |_, _| String::new())
    }

    #[test]
    fn a_script_returns_its_value_and_what_it_printed() {
        let ran = quiet("console.log('a', {b: 1}); return 1 + 1;", &LIMITS).unwrap();
        assert_eq!(ran.text, "a {\"b\":1}\n2");
        assert_eq!(ran.calls, 0);
        assert_eq!(quiet("return 'plain';", &LIMITS).unwrap().text, "plain");
        assert_eq!(quiet("let x = 1;", &LIMITS).unwrap().text, "");
    }

    #[test]
    fn a_script_reaches_only_the_tools_it_was_given() {
        let mut seen = Vec::new();
        let ran = run(
            "const a = leo.search_notes({query: 'cells'}); try { leo.edit_note({}); } catch (e) { return a + '|' + e.message; }",
            &["search_notes"],
            &LIMITS,
            &|| false,
            &mut |name, args| {
                seen.push((name.to_string(), args));
                "found".into()
            },
        )
        .unwrap();
        assert_eq!(
            ran.text,
            "found|leo.edit_note is not available in a script; use search_notes"
        );
        assert_eq!(ran.calls, 1);
        assert_eq!(
            seen,
            vec![("search_notes".into(), serde_json::json!({"query": "cells"}))]
        );
        let reached = run(
            "return __leo_call('edit_note', '{}');",
            &["search_notes"],
            &LIMITS,
            &|| false,
            &mut |_, _| "changed".into(),
        );
        assert!(reached.is_err());
    }

    #[test]
    fn a_script_has_no_files_network_or_process() {
        let ran = quiet(
            "return [typeof require, typeof fetch, typeof process, typeof std, typeof os, typeof XMLHttpRequest].join();",
            &LIMITS,
        )
        .unwrap();
        assert_eq!(
            ran.text,
            "undefined,undefined,undefined,undefined,undefined,undefined"
        );
    }

    #[test]
    fn a_script_that_runs_too_long_is_stopped() {
        let started = Instant::now();
        let err = quiet("for (;;) {}", &small()).unwrap_err();
        assert!(err.contains("ran longer than"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn time_spent_in_reads_does_not_count_against_the_script() {
        let ran = run(
            "return leo.slow({});",
            &["slow"],
            &small(),
            &|| false,
            &mut |_, _| {
                std::thread::sleep(Duration::from_millis(300));
                "done".into()
            },
        )
        .unwrap();
        assert_eq!(ran.text, "done");
    }

    #[test]
    fn a_script_that_uses_too_much_memory_is_stopped() {
        let err = quiet("const a = []; for (;;) a.push('x'.repeat(1000));", &small()).unwrap_err();
        assert!(err.contains("MB") || err.contains("memory"), "{err}");
    }

    #[test]
    fn a_script_makes_a_bounded_number_of_reads() {
        let err = run(
            "for (let i = 0; i < 10; i++) leo.search_notes({});",
            &["search_notes"],
            &small(),
            &|| false,
            &mut |_, _| "x".into(),
        )
        .unwrap_err();
        assert!(err.contains("at most 3 reads"), "{err}");
    }

    #[test]
    fn long_output_is_cut_and_says_so() {
        let ran = quiet("return 'é'.repeat(100);", &small()).unwrap();
        assert!(ran.text.starts_with(&"é".repeat(40)));
        assert!(ran.text.contains("cut at 40 characters"));
    }

    #[test]
    fn printing_without_end_is_held_to_the_output_limit() {
        let limits = Limits {
            time: Duration::from_secs(5),
            ..small()
        };
        let ran = quiet(
            "const s = 'x'.repeat(1000); for (let i = 0; i < 500; i++) console.log(s); return 'end';",
            &limits,
        )
        .unwrap();
        assert!(ran.text.len() < 200, "{}", ran.text.len());
        assert!(ran.text.contains("cut at 40 characters"));
    }

    #[test]
    fn a_broken_script_says_what_went_wrong() {
        let err = quiet("return (;", &LIMITS).unwrap_err();
        assert!(err.contains("unexpected token"), "{err}");
        let err = quiet("throw new Error('no such note')", &LIMITS).unwrap_err();
        assert!(err.contains("no such note"), "{err}");
    }

    #[test]
    fn a_stopped_reply_stops_the_script() {
        let started = Instant::now();
        let err = run(
            "for (;;) {}",
            &[],
            &LIMITS,
            &|| started.elapsed() > Duration::from_millis(100),
            &mut |_, _| String::new(),
        )
        .unwrap_err();
        assert!(!err.is_empty());
        assert!(started.elapsed() < Duration::from_secs(4));
    }
}

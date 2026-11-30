use super::*;
use crate::routes::boards::{create_board, create_card};
use crate::routes::filters::understand;

const CARD_TEXT: &str = "Quarterly secret lab numbers";

fn asked(
    reply: Option<Result<&'static str, &'static str>>,
    body: serde_json::Value,
) -> (Response, Vec<String>) {
    let (mut state, _dir, _) = state_with(&[]);
    let board = json_of(run(create_board(
        State(state.clone()),
        Json(serde_json::from_value(serde_json::json!({ "name": "Work" })).unwrap()),
    )));
    run(create_card(
        State(state.clone()),
        Path(board["id"].as_str().unwrap().to_string()),
        Json(
            serde_json::from_value(
                serde_json::json!({ "title": CARD_TEXT, "subheading": CARD_TEXT }),
            )
            .unwrap(),
        ),
    ));
    let seen = Arc::new(Mutex::new(Vec::new()));
    if let Some(reply) = reply {
        let log = Arc::clone(&seen);
        state.powers.quick = Some(Arc::new(move |system: &str, user: &str, _| {
            log.lock().unwrap().push(format!("{system}\n{user}"));
            reply.map(String::from).map_err(|e| anyhow::anyhow!(e))
        }));
    }
    let response = run(understand(
        State(state),
        Json(serde_json::from_value(body).unwrap()),
    ));
    let prompts = seen.lock().unwrap().clone();
    (response, prompts)
}

fn cards(sentence: &str) -> serde_json::Value {
    serde_json::json!({
        "sentence": sentence,
        "kind": "cards",
        "choices": { "priority": ["high", "low"], "column": ["To do", "Done"] }
    })
}

#[test]
fn a_valid_answer_becomes_a_filter_and_only_the_sentence_and_names_are_sent() {
    let (response, prompts) = asked(
        Some(Ok(
            r#"{"words": " essay ", "priority": "high", "column": "Done"}"#,
        )),
        cards("urgent essay cards that are finished"),
    );
    assert_eq!(response.status(), 200);
    assert_eq!(
        json_of(response),
        serde_json::json!({ "filter": { "words": "essay", "priority": "high", "column": "Done" } })
    );
    let prompt = prompts.concat();
    assert!(prompt.contains("urgent essay cards that are finished"));
    assert!(prompt.contains("To do") && prompt.contains("Done") && prompt.contains("high"));
    assert!(!prompt.contains(CARD_TEXT));
}

#[test]
fn a_value_that_was_not_offered_is_dropped() {
    let (response, _) = asked(
        Some(Ok(
            r#"{"words": "", "priority": "urgent", "column": "Done"}"#,
        )),
        cards("everything finished and urgent"),
    );
    assert_eq!(
        json_of(response),
        serde_json::json!({ "filter": { "column": "Done" } })
    );
    let tasks = serde_json::json!({
        "sentence": "tasks from my notes due earlier",
        "kind": "tasks",
        "choices": { "from": ["From notes"], "priority": ["high"] }
    });
    let (response, _) = asked(
        Some(Ok(
            r#"{"from": "From notes", "priority": "high", "time": "Earlier"}"#,
        )),
        tasks,
    );
    assert_eq!(
        json_of(response),
        serde_json::json!({ "filter": { "from": "From notes" } })
    );
}

#[test]
fn a_fenced_answer_is_read_and_long_words_are_cut() {
    let long = "w".repeat(150);
    let reply: &'static str =
        Box::leak(format!("```json\n{{\"words\": \"{long}\"}}\n```").into_boxed_str());
    let (response, _) = asked(Some(Ok(reply)), cards("lots of words about nothing"));
    assert_eq!(json_of(response)["filter"]["words"], "w".repeat(100));
}

#[test]
fn an_answer_with_nothing_usable_is_refused() {
    for reply in [
        "I cannot do that",
        r#"{"words": "", "priority": "", "column": "Nowhere"}"#,
    ] {
        let (response, _) = asked(Some(Ok(reply)), cards("show me something odd please"));
        assert_eq!(response.status(), 422);
        assert_eq!(
            json_of(response)["error"],
            "Couldn't turn that into filters."
        );
    }
}

#[test]
fn a_bad_request_never_reaches_the_writer() {
    for body in [
        cards(&"a ".repeat(151)),
        cards("   "),
        serde_json::json!({ "sentence": "one two three", "kind": "notes" }),
    ] {
        let (response, prompts) = asked(Some(Ok("{}")), body);
        assert_eq!(response.status(), 400);
        assert!(json_of(response)["error"].is_string());
        assert!(prompts.is_empty());
    }
}

#[test]
fn no_writer_is_the_usual_refusal_and_a_failed_writer_says_why() {
    let (response, _) = asked(None, cards("urgent essay cards please"));
    assert_eq!(response.status(), 503);
    assert_eq!(json_of(response)["error"], crate::no_writer());
    let (response, _) = asked(Some(Err("boom")), cards("urgent essay cards please"));
    assert_eq!(response.status(), 502);
    assert!(!json_of(response)["error"].as_str().unwrap().is_empty());
}

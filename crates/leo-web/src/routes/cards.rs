use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;

use crate::cards::{self, Card, Grade};
use crate::reply::error;
use crate::routes::off;
use crate::AppState;

#[derive(Deserialize)]
pub(crate) struct Graded {
    front: String,
    back: String,
    grade: String,
}

const BROKEN: &str = "leo could not keep your flashcards. Try again.";

pub(crate) async fn grade(State(state): State<AppState>, Json(body): Json<Graded>) -> Response {
    let card = Card {
        front: body.front.trim().to_string(),
        back: body.back.trim().to_string(),
    };
    let Some(grade) = Grade::named(&body.grade) else {
        return error(
            StatusCode::BAD_REQUEST,
            "Grade a card again, hard, good or easy.",
        );
    };
    if [&card.front, &card.back]
        .iter()
        .any(|side| side.is_empty() || side.chars().count() > cards::MOST_SIDE)
    {
        return error(StatusCode::BAD_REQUEST, "That card is empty or too long.");
    }
    let now = chrono::Utc::now().timestamp();
    match off(move || cards::grade(&state.chats, &card, grade, now)).await {
        Ok(Ok(due)) => Json(serde_json::json!({ "due": due })).into_response(),
        _ => error(StatusCode::INTERNAL_SERVER_ERROR, BROKEN),
    }
}

pub(crate) async fn due(State(state): State<AppState>) -> Response {
    let now = chrono::Utc::now().timestamp();
    match off(move || cards::due(&state.chats, now)).await {
        Ok(Ok(cards)) => Json(serde_json::json!({ "cards": cards })).into_response(),
        _ => error(StatusCode::INTERNAL_SERVER_ERROR, BROKEN),
    }
}

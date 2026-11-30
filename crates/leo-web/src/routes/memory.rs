use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;

use crate::memory::{self, Put};
use crate::reply::error;
use crate::routes::off;
use crate::AppState;

#[derive(Deserialize)]
pub(crate) struct Said {
    line: String,
}

const BROKEN: &str = "leo could not use what Felix remembers. Try again.";

fn answered(done: Result<anyhow::Result<Put>, StatusCode>, ok: StatusCode) -> Response {
    match done {
        Ok(Ok(Put::Done(line))) => (ok, Json(line)).into_response(),
        Ok(Ok(Put::Empty)) => error(
            StatusCode::BAD_REQUEST,
            "Write something for Felix to remember.",
        ),
        Ok(Ok(Put::Twice)) => error(StatusCode::BAD_REQUEST, "Felix already remembers that."),
        Ok(Ok(Put::Gone)) => error(StatusCode::NOT_FOUND, "That line is gone."),
        Ok(Err(_)) | Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, BROKEN),
    }
}

pub(crate) async fn list(State(state): State<AppState>) -> Response {
    match off(move || memory::list(&state.chats)).await {
        Ok(Ok(lines)) => {
            Json(serde_json::json!({ "lines": lines, "reads": memory::MEMORY_READ_CHARS }))
                .into_response()
        }
        _ => error(StatusCode::INTERNAL_SERVER_ERROR, BROKEN),
    }
}

pub(crate) async fn add(State(state): State<AppState>, Json(body): Json<Said>) -> Response {
    answered(
        off(move || memory::add(&state.chats, &body.line)).await,
        StatusCode::CREATED,
    )
}

pub(crate) async fn edit(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(body): Json<Said>,
) -> Response {
    answered(
        off(move || memory::edit(&state.chats, id, &body.line)).await,
        StatusCode::OK,
    )
}

pub(crate) async fn remove(State(state): State<AppState>, Path(id): Path<i64>) -> Response {
    match off(move || memory::remove(&state.chats, id)).await {
        Ok(Ok(true)) => StatusCode::NO_CONTENT.into_response(),
        Ok(Ok(false)) => error(StatusCode::NOT_FOUND, "That line is gone."),
        _ => error(StatusCode::INTERNAL_SERVER_ERROR, BROKEN),
    }
}

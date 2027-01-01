pub(crate) mod activity;
pub(crate) mod assets;
pub(crate) mod auth;
pub(crate) mod boards;
pub(crate) mod cards;
pub(crate) mod combine;
pub(crate) mod downloads;
pub(crate) mod felix;
pub(crate) mod filters;
pub(crate) mod housekeeping;
pub(crate) mod insert;
pub(crate) mod margin;
pub(crate) mod mcp;
pub(crate) mod memory;
pub(crate) mod notes;
pub(crate) mod organize;
pub(crate) mod pictures;
pub(crate) mod processes;
pub(crate) mod related;
pub(crate) mod settings;
pub(crate) mod sources;
pub(crate) mod tasks;
pub(crate) mod trash;
pub(crate) mod uploads;

use axum::{
    routing::{get, post},
    Router,
};

use crate::routes::activity::{activity, page_visible};
use crate::routes::assets::{favicon, index, script};
use crate::routes::auth::{auth_middleware, note_peer, security_headers};
use crate::routes::downloads::{export_zip, originals_zip};
use crate::routes::felix::{
    apply_suggestion, change_answer_access, chat_reply, delete_chat, drop_last_messages, get_chat,
    get_review, list_chat_files, list_chats, mark_reviewed, pin_chat, put_chat, put_chat_file,
    remove_chat_file, steer_answer,
};
use crate::routes::housekeeping::{get_keep, set_keep};
use crate::routes::notes::{
    create_dir, create_note, delete_note, get_note, get_rev, list_folders, list_notes,
    list_unopened, move_dir, move_note, note_opened, rename_dir, search_notes, update_note,
};
use crate::routes::pictures::{get_picture, get_picture_text, put_picture};
use crate::routes::settings::{change_setting, get_settings, test_setting};
use crate::routes::trash::{
    delete_from_trash, list_trash, move_to_trash, restore_many, restore_note,
};
use crate::routes::uploads::{
    get_original, import_status, list_originals, put_file, start_import, IMPORT_JSON_BYTES,
};
use crate::AppState;

pub(crate) async fn off<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, axum::http::StatusCode> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| axum::http::StatusCode::INTERNAL_SERVER_ERROR)
}

pub(crate) const TEXT_BYTES: usize = 512 * 1024 * 1024;

fn text_limit() -> axum::extract::DefaultBodyLimit {
    axum::extract::DefaultBodyLimit::max(TEXT_BYTES)
}

pub(crate) fn router(state: AppState) -> Router {
    Router::new()
        .route("/", get(index))
        .route(
            "/api/notes",
            get(list_notes).post(create_note).layer(text_limit()),
        )
        .route(
            "/api/notes/{id}",
            get(get_note)
                .patch(update_note)
                .delete(delete_note)
                .layer(text_limit()),
        )
        .route(
            "/api/calendar",
            get(crate::calendar::get)
                .post(crate::calendar::add)
                .patch(crate::calendar::change),
        )
        .route("/api/calendar/refresh", post(crate::calendar::refresh_now))
        .route("/api/calendar/last", get(crate::calendar::last))
        .route("/api/calendar/mentions", get(crate::calendar::mentions))
        .route(
            "/api/briefing",
            get(crate::briefing::get).post(crate::briefing::make),
        )
        .route(
            "/api/calendar/{id}",
            axum::routing::delete(crate::calendar::remove),
        )
        .route(
            "/api/notes/{id}/recording",
            get(sources::sources).put(sources::edit_sources),
        )
        .route("/api/notes/{id}/regenerate", post(sources::regenerate))
        .route("/api/notes/{id}/move", post(move_note))
        .route("/api/notes/{id}/combine", post(combine::start))
        .route(
            "/api/notes/{id}/combined",
            post(combine::keep).layer(text_limit()),
        )
        .route("/api/notes/{id}/uncombine", post(combine::uncombine))
        .route(
            "/api/combines/{job}",
            get(combine::job).delete(combine::forget),
        )
        .route(
            "/api/notes/{id}/suggestion",
            post(apply_suggestion).layer(text_limit()),
        )
        .route(
            "/api/felix/act",
            post(organize::act_route).layer(text_limit()),
        )
        .route(
            "/api/notes/{id}/insert",
            post(insert::insert_into_note).layer(text_limit()),
        )
        .route(
            "/api/notes/{id}/margin",
            get(margin::note_margin).post(margin::set_note_mode),
        )
        .route(
            "/api/notes/{id}/margin/read",
            post(margin::read).layer(axum::extract::DefaultBodyLimit::max(
                crate::margin::BODY_BYTES,
            )),
        )
        .route(
            "/api/notes/{id}/margin/analyze",
            post(margin::analyze).layer(axum::extract::DefaultBodyLimit::max(
                crate::margin::BODY_BYTES,
            )),
        )
        .route("/api/notes/{id}/margin/threads", post(margin::ask))
        .route(
            "/api/notes/{id}/margin/threads/{thread}",
            post(margin::set_status)
                .patch(margin::change_thread)
                .delete(margin::forget),
        )
        .route(
            "/api/notes/{id}/margin/threads/{thread}/reply",
            post(margin::reply),
        )
        .route(
            "/api/notes/{id}/margin/threads/{thread}/closing",
            post(margin::closing),
        )
        .route(
            "/api/notes/{id}/margin/threads/{thread}/weave",
            post(margin::weave).layer(axum::extract::DefaultBodyLimit::max(
                crate::margin::BODY_BYTES,
            )),
        )
        .route(
            "/api/margin",
            get(margin::settings).post(margin::change_settings),
        )
        .route("/api/memory", get(memory::list).post(memory::add))
        .route("/api/cards/due", get(cards::due))
        .route("/api/cards/grade", post(cards::grade))
        .route(
            "/api/memory/{id}",
            axum::routing::patch(memory::edit).delete(memory::remove),
        )
        .route("/api/notes/{id}/related", get(related::related_notes))
        .route("/api/notes/unopened", get(list_unopened))
        .route(
            "/api/notes/{id}/unopened",
            axum::routing::delete(note_opened),
        )
        .route(
            "/api/notes/{id}/reading",
            get(related::get_reading).put(related::put_reading),
        )
        .route(
            "/api/tasks",
            get(tasks::list_tasks).post(tasks::create_task),
        )
        .route("/api/tasks/promote", post(tasks::promote_task))
        .route(
            "/api/tasks/import",
            post(tasks::import_tasks).layer(text_limit()),
        )
        .route(
            "/api/tasks/{id}",
            axum::routing::patch(tasks::change_task).delete(tasks::delete_task),
        )
        .route("/api/tasks/{id}/ics", get(tasks::task_ics))
        .route(
            "/api/boards",
            get(boards::list_boards).post(boards::create_board),
        )
        .route("/api/boards/restore", post(boards::restore_board))
        .route("/api/boards/{id}/undelete", post(boards::undelete_board))
        .route(
            "/api/boards/{id}/undo/{undo}",
            post(boards::undo_board_change),
        )
        .route(
            "/api/boards/{id}",
            get(boards::get_board)
                .patch(boards::change_board)
                .delete(boards::delete_board),
        )
        .route("/api/boards/{id}/cards", post(boards::create_card))
        .route(
            "/api/cards/{id}",
            get(boards::get_card)
                .patch(boards::change_card)
                .delete(boards::delete_card),
        )
        .route("/api/cards/{id}/move", post(boards::move_card))
        .route("/api/cards/{id}/undelete", post(boards::undelete_card))
        .route("/api/schedule", get(crate::calendar::schedule))
        .route("/api/search", get(search_notes))
        .route(
            "/api/dirs",
            post(|state, body| async {
                crate::reply::folder_worded(create_dir(state, body).await)
            }),
        )
        .route(
            "/api/dirs/move",
            post(|state, body| async { crate::reply::folder_worded(move_dir(state, body).await) }),
        )
        .route(
            "/api/dirs/rename",
            post(|state, body| async {
                crate::reply::folder_worded(rename_dir(state, body).await)
            }),
        )
        .route("/api/folders", get(list_folders))
        .route("/api/rev", get(get_rev))
        .route("/api/trash", get(list_trash))
        .route("/api/trash/{id}/restore", post(restore_note))
        .route("/api/trash/delete", post(delete_from_trash))
        .route("/api/trash/move", post(move_to_trash))
        .route("/api/trash/restore", post(restore_many))
        .route("/app.js", script(assets::APP_JS))
        .route("/markdown.js", script(assets::MARKDOWN_JS))
        .route(assets::MERMAID_PATH, get(assets::mermaid_js))
        .route("/vendor/katex-0.19.6/{*path}", get(assets::katex_file))
        .route("/vendor/fonts-5.3.0/{*path}", get(assets::font_file))
        .route("/editing.js", script(assets::EDITING_JS))
        .route("/doc.js", script(assets::DOC_JS))
        .route("/saving.js", script(assets::SAVING_JS))
        .route("/schedule.js", script(assets::SCHEDULE_JS))
        .route("/margin.js", script(assets::MARGIN_JS))
        .route("/prefs.js", get(crate::prefs::script))
        .route("/theme.js", script(assets::THEME_JS))
        .route(
            "/api/ui-prefs",
            axum::routing::put(crate::prefs::change).layer(axum::extract::DefaultBodyLimit::max(
                crate::prefs::BODY_BYTES,
            )),
        )
        .route("/chat.js", script(assets::CHAT_JS))
        .route("/pane-resize.js", script(assets::PANE_RESIZE_JS))
        .route("/api/chat", post(chat_reply).layer(text_limit()))
        .route("/api/quiz/mark", post(felix::mark_quiz))
        .route("/api/filters/understand", post(filters::understand))
        .route(
            "/api/chat/compact",
            post(felix::compact_chat).layer(axum::extract::DefaultBodyLimit::max(
                crate::chats::CHAT_BYTES,
            )),
        )
        .route("/api/chat/{answer}/steer", post(steer_answer))
        .route("/api/chat/{answer}/access", post(change_answer_access))
        .route("/api/chats", get(list_chats))
        .route("/api/review", get(get_review).post(mark_reviewed))
        .route("/api/chats/{id}/files", get(list_chat_files))
        .route(
            "/api/chats/{id}/files/{doc}",
            axum::routing::delete(remove_chat_file)
                .put(put_chat_file)
                .layer(axum::extract::DefaultBodyLimit::disable()),
        )
        .route("/api/keep", get(get_keep).post(set_keep))
        .route("/api/keep/preview", post(housekeeping::preview_keep))
        .route("/api/export", get(export_zip))
        .route("/api/chats/{id}/drop", post(drop_last_messages))
        .route(
            "/api/chats/{id}",
            get(get_chat)
                .put(put_chat)
                .patch(pin_chat)
                .delete(delete_chat)
                .layer(axum::extract::DefaultBodyLimit::max(
                    crate::chats::CHAT_BYTES,
                )),
        )
        .route("/api/settings", get(get_settings).post(change_setting))
        .route("/api/settings/test", post(test_setting))
        .route("/api/settings/usage", post(settings::refresh_usage))
        .route("/api/writing", get(settings::writing))
        .route("/api/mcp", get(mcp::get_access).post(mcp::change_access))
        .route("/api/processes", get(processes::list))
        .route(
            "/api/import",
            post(start_import).layer(axum::extract::DefaultBodyLimit::max(IMPORT_JSON_BYTES)),
        )
        .route(
            "/api/import/files/{upload}/{item}",
            axum::routing::put(put_file).layer(axum::extract::DefaultBodyLimit::disable()),
        )
        .route("/api/import/{id}", get(import_status))
        .route("/api/activity", get(activity))
        .route("/api/visible", post(page_visible))
        .route("/api/image", get(get_picture))
        .route("/api/image/text", get(get_picture_text))
        .route(
            "/api/pictures/{name}",
            axum::routing::put(put_picture).layer(axum::extract::DefaultBodyLimit::disable()),
        )
        .route(
            "/api/app",
            get(crate::app_settings::get)
                .post(crate::app_settings::change)
                .layer(axum::extract::DefaultBodyLimit::max(16_384)),
        )
        .route("/api/health", get(crate::app_settings::health))
        .route(
            "/api/dictation",
            get(crate::dictation::get)
                .post(crate::dictation::change)
                .layer(axum::extract::DefaultBodyLimit::max(
                    crate::dictation::MOST_BODY,
                )),
        )
        .route(
            "/api/speech",
            get(crate::speech::get)
                .post(crate::speech::change)
                .layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route(
            "/api/writing/ollama",
            get(crate::ollama::get)
                .post(crate::ollama::change)
                .layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route(
            "/api/record",
            get(crate::record::overview).post(crate::record::start),
        )
        .route(
            "/api/record/{id}",
            get(crate::record::status).delete(crate::record::discard),
        )
        .route("/api/record/{id}/pause", post(crate::record::pause))
        .route("/api/record/{id}/point", post(crate::record::point))
        .route(
            "/api/record/{id}/points",
            get(crate::record::earlier_points),
        )
        .route("/api/record/{id}/wants", post(crate::record::wants))
        .route(
            "/api/record/{id}/snapshot",
            post(crate::record::snapshot).layer(text_limit()),
        )
        .route("/api/record/{id}/stop", post(crate::record::stop))
        .route(
            "/api/record/{id}/finish",
            post(crate::record::finish_available),
        )
        .route("/api/record/{id}/recover", post(crate::record::recover))
        .route("/recording.js", script(assets::RECORDING_JS))
        .route("/api/notes/{id}/originals", get(list_originals))
        .route(
            "/api/notes/{id}/originals/{name}/passage",
            get(felix::original_passage),
        )
        .route("/api/notes/{id}/originals.zip", get(originals_zip))
        .route("/api/notes/{id}/originals/{name}", get(get_original))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth_middleware,
        ))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            crate::note_activity,
        ))
        .route("/favicon.svg", get(favicon))
        .route(
            "/mcp",
            post(mcp::serve).get(mcp::not_here).delete(mcp::not_here),
        )
        .layer(axum::middleware::from_fn(crate::reply::worded))
        .layer(axum::middleware::from_fn(security_headers))
        .layer(axum::middleware::from_fn(note_peer))
        .with_state(state)
}

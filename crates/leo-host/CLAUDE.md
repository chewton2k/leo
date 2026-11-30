# leo-host

The service wiring between leo-web and leo-services. `powers()` supplies AI,
speech, settings, imports and the recording `Housekeeper`; web keeps its core-only dependency.
`leo-test-server` runs the same engine for targeted browser checks. It stores "When you ask" as its
disposable home's default reading mode at startup, so browser suites don't depend on when the
Read along default's `since` was first set (2026-11-08); the product default is covered by leo-web's unit tests. Every worker
entry point dispatches `--leo-speech-worker` before normal startup.

`health::scan` converts the local doctor checks (`leo_services::doctor::scan`;
there are no probes: no network or AI requests, and the microphone is never
opened) to the native Health view; the notes rows come from the engine's loaded store (`Facts`), never from a fresh parse. Writing CLI sign-in status is bounded and parsed to a boolean, and a signed-in answer is reused for 20 s unless the request says `fresh`; its
raw output never reaches the page. The host exposes no backup setup or push
capability; existing user repositories are never changed by app lifecycle events.
The browser-test engine has a real startup/session-gate integration test, so
Cargo tests also produce the executable used by browser checks.
`tests/felix_bench.rs` (ignored, run by hand with `-- --ignored --nocapture`) compares
code mode with direct tools (2026-11-30, the user's call: the numbers decide whether
the direct read tools go): it copies this computer's `config.toml` into a disposable
`LEO_HOME`, writes twelve fixture notes, runs `leo-test-server` with and without
`LEO_TEST_NO_SCRIPTS` (read only there; sets `Powers.no_scripts`) and prints steps,
tokens, seconds and expected titles found for three read tasks.

The Usage sheet receives both coding accounts and their saved usage windows;
detecting a signed-in CLI never changes the user's selected writer. Codex limit
refresh does not depend on which writing provider is selected. General Settings
loads only saved limits; the explicit Usage action performs the bounded CLI
refresh and preserves saved readings when that CLI cannot return limits.

Lecture listeners pass the engine's shared preview-visibility flag into recorder
controls, including both call tracks. This flag never pauses capture or final
transcription, and recovery continues while the main window is hidden.

`housekeeping.rs` holds `Housekeeping`, leo-web's `record::Housekeeper`: `pending_page`
(unfinished native sessions, unlocked ones only, each with its manifest's `started`, newest first a
page at a time, every folder reachable; metadata is remembered until its file changes),
`pending_recording` (one by id), `old_recordings` (older than the Keeping cutoff) and
`discard_recording` (validated id, contained paths, refuses a locked session). Settings →
Keeping's audio expiry calls it, so a recording that is running or being recovered (its
session is locked) is never discarded. `discard_recordings` deletes a batch, finding each recording by id and rereading its metadata before removing it (expiry uses it). A saved session that kept audio names its note (`Manifest.note`);
the hold records its folder, session ID, start time and a digest of the session
folder (its `lock` left out, at most 1 GiB). `verify_held_audio` hashes it again outside
the notes lock and returns the files' stamps; `discard_held_audio`, under the lock,
rereads the fields, the saved status and note owner and deletes only when the stamps
are unchanged. Purge checks each file again as it unlinks it and removes only empty
directories, so an arrival during deletion remains on disk. Combine persists the
audio plan and previous manifest owners before applying it so startup can
replay a saved combine and Undo can restore the same sessions. Ambiguous combine
intents protect affected audio from automatic expiry. Held cleanup inventories
recordings outside the notes lock. The Storage page, its areas and actions were removed
on 2026-11-05; files they managed stay on disk.

use std::cell::RefCell;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use anyhow::{anyhow, Result};

use leo_core::call_names::Names;
use leo_services::ai::chat::Jotted;
use leo_services::session::capture::Source;
use leo_services::session::recorder::{self, Controls, Event, Request};
use leo_services::session::recording_id;
use leo_web::record::{Heard, Listener, Listening, Recorded};

type Usage = Arc<leo_web::usage::Usage>;

pub fn listener(usage: Usage, names: Option<Names>) -> Listener {
    Arc::new(move |listening, heard| listen(&usage, names.as_ref(), listening, heard))
}

fn listen(
    usage: &Usage,
    names: Option<&Names>,
    listening: Listening,
    heard: &mut dyn FnMut(Heard),
) -> Result<Recorded> {
    if listening.recover.is_some() {
        return recover(usage, listening, heard);
    }
    if listening.call {
        return listen_call(usage, names, listening, heard);
    }
    let Listening {
        preview,
        recover: _,
        id,
        profile,
        call: _,
        finish_now,
        screen,
        directory,
        title,
        stop,
        pause,
        points,
        saved_points,
        wants,
    } = listening;
    let controls = Controls {
        preview: Some(preview),
        finish_now,
        stop,
        pause,
        points: Default::default(),
        saved_points,
        wants,
    };
    let input = Source::from_env(screen);
    let heard = RefCell::new(heard);
    let failed = RefCell::new(None);
    let finished = RefCell::new(None);
    let mirror = || {
        let (Ok(from), Ok(mut to)) = (points.lock(), controls.points.lock()) else {
            return;
        };
        let start = to.len();
        to.extend(from.iter().skip(start).map(|(at_secs, text)| Jotted {
            at_secs: *at_secs,
            text: text.clone(),
        }));
    };
    recorder::record(
        Request {
            id: Some(id),
            profile: Some(profile),
            title,
            append_to: None,
            dir: directory,
            screen,
            input,
            draft: draft_fn(usage),
            turns: true,
            names: None,
        },
        &controls,
        &|event| {
            mirror();
            let mut tell = heard.borrow_mut();
            match event {
                Event::Started(_) => {}
                Event::Clock {
                    secs,
                    paused,
                    level,
                } => tell(Heard::Clock {
                    secs,
                    paused,
                    level,
                }),
                Event::Progress { label, steps } => tell(Heard::Step { label, steps }),
                Event::Transcript(text) => tell(Heard::Transcript(text)),
                Event::Fallback { from, to } => tell(Heard::Warning(format!("{from}: {to}"))),
                Event::Warning(text) => tell(Heard::Warning(text)),
                Event::Failed(text) => *failed.borrow_mut() = Some(text),
                Event::Finished { session, .. } => *finished.borrow_mut() = Some(session),
            }
        },
    );
    let heard = heard.into_inner();
    if let Some(problem) = failed.into_inner() {
        return Err(anyhow!(problem));
    }
    let dir = finished
        .into_inner()
        .ok_or_else(|| anyhow!("The recording ended without any audio."))?;
    heard(Heard::Step {
        label: "Writing the notes".into(),
        steps: None,
    });
    let (tx, rx) = std::sync::mpsc::channel::<(usize, usize)>();
    let work_dir = dir.clone();
    let written = std::thread::scope(|scope| {
        let work = scope.spawn(move || {
            recorder::write_up(
                &work_dir,
                None,
                &|prompt, max| {
                    crate::felix::counted(usage, leo_web::usage::Purpose::Recording, || {
                        leo_services::ai::chat_outcome(prompt, max)
                    })
                },
                &move |done, total| {
                    let _ = tx.send((done, total));
                },
            )
        });
        for (done, total) in rx {
            heard(Heard::Step {
                label: "Writing the notes".into(),
                steps: (total > 1).then_some((done, total)),
            });
        }
        work.join()
            .map_err(|_| anyhow!("leo hit an internal error while writing the notes."))?
    })?;
    for problem in written.problems {
        heard(Heard::Warning(problem));
    }
    let source = leo_services::session::Session::open(&dir)?.archive();
    Ok(Recorded {
        title: written.title,
        body: written.body,
        writer_failed: written.writer_failed,
        source: Some(source),
        commit: Some(Arc::new(move |notes, note| {
            leo_services::session::Session::open(&dir)?.commit(notes, note)
        })),
        into: None,
    })
}

pub fn regenerator(usage: Usage) -> leo_web::record::Regenerator {
    Arc::new(move |sources, profile| {
        let written = parts_of(&sources)?.write(&usage, &profile);
        if !written.problems.is_empty() {
            anyhow::bail!(written.problems.join("; "));
        }
        Ok((written.title, written.body))
    })
}

#[derive(Debug, PartialEq)]
struct Parts {
    named: bool,
    joins: Option<String>,
    offset: u64,
    end: u64,
    parts: Vec<leo_services::session::Part>,
    points: Vec<Jotted>,
}

impl Parts {
    fn new<'a>(speakers: impl Iterator<Item = &'a str>) -> Parts {
        Parts {
            named: speakers.collect::<std::collections::HashSet<_>>().len() > 1,
            joins: None,
            offset: 0,
            end: 0,
            parts: Vec::new(),
            points: Vec::new(),
        }
    }

    fn passage(&mut self, p: leo_core::recording::Passage) {
        self.end = self.end.max(p.end_secs);
        if p.echo {
            return;
        }
        let start_secs = self.offset + p.start_secs;
        let end_secs = self.offset + p.end_secs;
        if let Some(last) = self.parts.last_mut().filter(|last| {
            self.joins.as_ref() == Some(&p.speaker)
                && end_secs.saturating_sub(last.start_secs) <= leo_services::session::SEGMENT_SECS
        }) {
            last.end_secs = last.end_secs.max(end_secs);
            last.text = leo_services::speech::chunking::join_transcripts(&[&last.text, &p.text]);
            return;
        }
        self.joins = Some(p.speaker.clone());
        self.parts.push(leo_services::session::Part {
            index: self.parts.len() as u32,
            start_secs,
            end_secs,
            text: if self.named && !p.speaker.is_empty() {
                format!("[{}] {}", p.speaker, p.text)
            } else {
                p.text
            },
        });
    }

    fn point(&mut self, p: leo_core::recording::Point) {
        self.points.push(Jotted {
            at_secs: self.offset + p.at_secs,
            text: p.text,
        });
    }

    fn next_source(&mut self) {
        self.offset += self.end;
        self.end = 0;
        self.joins = None;
    }

    fn write(
        &self,
        usage: &leo_web::usage::Usage,
        profile: &leo_core::recording::Profile,
    ) -> leo_services::ai::long::Structured {
        leo_services::ai::long::structure_recording(
            &self.parts,
            &self.points,
            None,
            None,
            "Recording",
            &|prompt, max| {
                crate::felix::counted(usage, leo_web::usage::Purpose::Recording, || {
                    leo_services::ai::chat_outcome(
                        leo_services::ai::long::with_profile(prompt, profile),
                        max,
                    )
                })
                .map(|o| o.value)
            },
            &|_, _| {},
            leo_services::ai::writing_budget(),
        )
    }
}

fn parts_of(sources: &leo_core::recording::Sources) -> Result<Parts> {
    let mut parts = Parts::new(
        sources
            .heads
            .iter()
            .flat_map(|h| h.speakers.iter().map(String::as_str)),
    );
    for head in &sources.heads {
        let mut typed = Vec::new();
        sources.rows(
            head,
            |_, p| {
                parts.passage(p);
                Ok(true)
            },
            |_, p| {
                typed.push(p);
                Ok(true)
            },
        )?;
        for p in typed {
            parts.point(p);
        }
        parts.next_source();
    }
    Ok(parts)
}

fn parts_of_archive(source: &leo_core::recording::Archive) -> Parts {
    let mut parts = Parts::new(source.passages.iter().map(|p| p.speaker.as_str()));
    for p in source.passages.iter().cloned() {
        parts.passage(p);
    }
    for p in source.points.iter().cloned() {
        parts.point(p);
    }
    parts
}

fn listen_call(
    usage: &Usage,
    names: Option<&Names>,
    listening: Listening,
    heard: &mut dyn FnMut(Heard),
) -> Result<Recorded> {
    let Listening {
        preview,
        id,
        profile,
        directory,
        title,
        stop,
        pause,
        finish_now,
        points,
        saved_points,
        wants,
        ..
    } = listening;
    let tracks = ["You", "Others"];
    let (tx, rx) = std::sync::mpsc::channel();
    let mut dirs = Vec::new();
    let mut warnings = Vec::new();
    std::thread::scope(|scope| {
        for speaker in tracks {
            let input = Source::from_env(speaker == "Others");
            let tx = tx.clone();
            let id = id.clone();
            let profile = leo_core::recording::Profile {
                speakers: profile.speakers && speaker == "Others",
                ..profile.clone()
            };
            let title = title.clone();
            let directory = directory.clone();
            let controls = Controls {
                preview: Some(preview.clone()),
                finish_now: finish_now.clone(),
                stop: stop.clone(),
                pause: pause.clone(),
                points: Default::default(),
                saved_points: if speaker == "You" {
                    saved_points.clone()
                } else {
                    Default::default()
                },
                wants: wants.clone(),
            };
            let points = points.clone();
            let names = names.filter(|_| speaker == "Others").cloned();
            scope.spawn(move || {
                recorder::record(
                    Request {
                        id: Some(format!("{id}-{}", speaker.to_lowercase())),
                        profile: Some(profile),
                        title,
                        append_to: None,
                        dir: directory,
                        screen: speaker == "Others",
                        input,
                        draft: None,
                        turns: true,
                        names,
                    },
                    &controls,
                    &|event| {
                        if speaker == "You" {
                            if let (Ok(from), Ok(mut to)) = (points.lock(), controls.points.lock())
                            {
                                let start = to.len();
                                to.extend(from.iter().skip(start).map(|(at_secs, text)| Jotted {
                                    at_secs: *at_secs,
                                    text: text.clone(),
                                }));
                            }
                        }
                        let _ = tx.send((speaker, event));
                    },
                );
            });
        }
        drop(tx);
        let mut last_others = 0.0;
        for (speaker, event) in rx {
            if let Some(clock) = clock_of(speaker, &event, &mut last_others) {
                heard(clock);
                continue;
            }
            match event {
                Event::Transcript(text) => heard(Heard::Said { speaker, text }),
                Event::Warning(text) | Event::Failed(text) => {
                    warnings.push(format!("{speaker}: {text}"))
                }
                Event::Progress { label, steps } => heard(Heard::Step {
                    label: format!("{speaker}: {label}"),
                    steps,
                }),
                Event::Finished { session, .. } => dirs.push((speaker, session)),
                _ => {}
            }
        }
    });
    finish_tracks(
        usage,
        dirs,
        warnings,
        id,
        profile,
        wants,
        &finish_now,
        heard,
    )
}

fn clock_of(speaker: &str, event: &Event, last_others: &mut f32) -> Option<Heard> {
    let Event::Clock {
        secs,
        paused,
        level,
    } = *event
    else {
        return None;
    };
    if speaker == "Others" {
        *last_others = level;
        return None;
    }
    Some(Heard::Clock {
        secs,
        paused,
        level: level.max(*last_others),
    })
}

#[allow(clippy::too_many_arguments)]
fn finish_tracks(
    usage: &Usage,
    dirs: Vec<(&'static str, std::path::PathBuf)>,
    warnings: Vec<String>,
    id: String,
    mut profile: leo_core::recording::Profile,
    wants: Arc<std::sync::Mutex<Option<String>>>,
    finish_now: &AtomicBool,
    heard: &mut dyn FnMut(Heard),
) -> Result<Recorded> {
    if dirs.is_empty() {
        anyhow::bail!(warnings.join("; "));
    }
    let mut source = merged(&dirs, finish_now)?;
    source.id = id;
    source.warnings.extend(warnings);
    for warning in &source.warnings {
        heard(Heard::Warning(warning.clone()));
    }
    heard(Heard::Step {
        label: "Writing the call notes".into(),
        steps: None,
    });
    if let Some(latest) = wants.lock().ok().and_then(|w| w.clone()) {
        profile.wants = latest;
    }
    source.wants = profile.wants.clone();
    let written = parts_of_archive(&source).write(usage, &profile);
    for problem in &written.problems {
        heard(Heard::Warning(problem.clone()));
    }
    let (title, body) = (written.title, written.body);
    let committed = source.clone();
    Ok(Recorded {
        title,
        body,
        writer_failed: written.writer_failed,
        source: Some(source),
        into: None,
        commit: Some(Arc::new(move |notes, note| {
            leo_core::recording::merge_into(notes, note, &committed)?;
            for (_, dir) in &dirs {
                leo_services::session::Session::open(dir)?.finish(note)?;
            }
            Ok(())
        })),
    })
}

fn merged(
    dirs: &[(&str, std::path::PathBuf)],
    finish_now: &AtomicBool,
) -> Result<leo_core::recording::Archive> {
    let sessions = dirs
        .iter()
        .map(|(speaker, dir)| Ok((*speaker, leo_services::session::Session::open(dir)?)))
        .collect::<Result<Vec<_>>>()?;
    let first = sessions
        .first()
        .ok_or_else(|| anyhow!("This recording cannot be recovered."))?;
    let earliest = sessions
        .iter()
        .map(|(_, session)| session.manifest.started)
        .min()
        .unwrap_or(first.1.manifest.started);
    let mut source = first.1.archive();
    source.started = earliest;
    source.passages.clear();
    source.points.clear();
    let side = |name: &str| {
        sessions
            .iter()
            .find(|(speaker, _)| *speaker == name)
            .map(|(_, session)| session)
    };
    let echo = match (side("You"), side("Others")) {
        (Some(you), Some(others)) => leo_services::session::echo::marks(you, others, finish_now),
        _ => Vec::new(),
    };
    let mut said: Vec<(u64, leo_core::recording::Passage)> = Vec::new();
    for (speaker, session) in &sessions {
        let late = session.manifest.started - earliest;
        let offset = late.num_seconds().max(0) as u64;
        let late_ms = late.num_milliseconds().max(0) as u64;
        let archive = session.archive();
        let spans = session.spans_ms();
        let heard = if *speaker == "You" {
            echo.as_slice()
        } else {
            &[]
        };
        said.extend(archive.passages.into_iter().enumerate().map(|(i, p)| {
            let at = spans.get(i).map_or(p.start_secs * 1000, |(from, _)| *from) + late_ms;
            let mut p = labelled(speaker, session.label(), p);
            p.echo = heard.get(i).copied().unwrap_or(false);
            for turn in &mut p.turns {
                turn.track = (*speaker).into();
            }
            p.start_secs += offset;
            p.end_secs += offset;
            (at, p)
        }));
        source.points.extend(archive.points);
        source.warnings.extend(archive.warnings);
    }
    said.sort_by_key(|(at, _)| *at);
    source.passages = said.into_iter().map(|(_, p)| p).collect();
    Ok(source)
}

fn labelled(
    speaker: &str,
    plain: &str,
    mut passage: leo_core::recording::Passage,
) -> leo_core::recording::Passage {
    let voice = passage
        .speaker
        .strip_prefix("Speaker ")
        .filter(|n| n.parse::<u8>().is_ok())
        .map(str::to_owned);
    if !speaker.is_empty() && (passage.speaker == plain || voice.is_some()) {
        passage.speaker = match (speaker, voice) {
            ("Others", Some(voice)) => format!("Others {voice}"),
            _ => speaker.into(),
        };
    }
    passage
}

pub(crate) fn recordings_root() -> Result<Option<std::path::PathBuf>> {
    let root = leo_services::session::root()?;
    if !root.exists() {
        return Ok(None);
    }
    anyhow::ensure!(
        std::fs::symlink_metadata(&root)?.is_dir(),
        "Recording recovery cannot use a symbolic link."
    );
    Ok(Some(root))
}

fn waiting(session: &leo_services::session::Session) -> bool {
    (!session.manifest.saved || leo_services::session::has_retry(&session.dir))
        && !leo_services::session::locked(&session.dir)
}

fn grouped(sessions: Vec<leo_services::session::Session>) -> Vec<leo_web::record::Pending> {
    let mut out: Vec<leo_web::record::Pending> = Vec::new();
    for session in sessions {
        let id = &session.manifest.id;
        let call = id.ends_with("-you") || id.ends_with("-others");
        let id = recording_id(id).to_owned();
        if let Some(seen) = out.iter_mut().find(|p| p.id == id) {
            seen.profile.speakers |= session.manifest.profile.speakers;
            continue;
        }
        out.push(leo_web::record::Pending {
            id,
            note: session.owner(),
            title: session.manifest.title,
            directory: session.manifest.dir,
            profile: session.manifest.profile,
            started: Some(session.manifest.started),
            source: if call {
                leo_web::record::Source::Nativecall
            } else if session.manifest.screen {
                leo_web::record::Source::Screen
            } else {
                leo_web::record::Source::Microphone
            },
        });
    }
    out
}

pub fn pending(
    root: &std::path::Path,
    after: Option<&str>,
    limit: usize,
) -> (Vec<leo_web::record::Pending>, Option<String>) {
    let (sessions, after) =
        leo_services::session::Session::unfinished_page(root, after.map(String::from), limit);
    (grouped(sessions), after)
}

pub fn pending_one(root: &std::path::Path, id: &str) -> Option<leo_web::record::Pending> {
    if !leo_core::recording::valid_id(id) {
        return None;
    }
    let found = leo_services::session::find(root, id);
    grouped(found.into_iter().filter(waiting).collect())
        .into_iter()
        .next()
}

pub fn pending_before(
    root: &std::path::Path,
    before: chrono::DateTime<chrono::Utc>,
) -> Vec<leo_web::record::Pending> {
    let sessions =
        leo_services::session::scan(root, leo_services::session::Walk::OlderThan(before))
            .sessions
            .into_iter()
            .filter(|b| {
                (!b.saved || leo_services::session::has_retry(&b.dir)) && b.started < before
            })
            .filter_map(|b| leo_services::session::Session::open(&b.dir).ok())
            .filter(|s| waiting(s) && s.manifest.started < before)
            .collect();
    grouped(sessions)
}

fn recover(usage: &Usage, listening: Listening, heard: &mut dyn FnMut(Heard)) -> Result<Recorded> {
    let id = listening
        .recover
        .as_deref()
        .ok_or_else(|| anyhow!("Choose an interrupted recording."))?;
    let root = recordings_root()?.ok_or_else(|| anyhow!("This recording cannot be recovered."))?;
    let mut found: Vec<_> = leo_services::session::find(&root, id)
        .into_iter()
        .filter(waiting)
        .collect();
    let into = found
        .iter()
        .find_map(|session| session.owner())
        .or_else(|| {
            found
                .iter()
                .any(|session| session.manifest.saved)
                .then(|| id.to_owned())
        });
    for session in found.iter_mut().filter(|session| session.manifest.saved) {
        session.manifest.saved = false;
        session.manifest.profile.speakers = false;
        session.manifest.note = into.clone();
        session.save()?;
    }
    let selected: Vec<_> = found
        .into_iter()
        .map(|session| (session.manifest.id, session.dir))
        .collect();
    anyhow::ensure!(
        !selected.is_empty() && selected.len() <= 2,
        "This recording cannot be recovered."
    );
    let mut dirs = Vec::new();
    let mut warnings = Vec::new();
    for (saved, dir) in selected {
        let speaker = if saved.ends_with("-you") {
            "You"
        } else if saved.ends_with("-others") {
            "Others"
        } else {
            ""
        };
        let controls = Controls {
            preview: Some(listening.preview.clone()),
            finish_now: listening.finish_now.clone(),
            stop: listening.stop.clone(),
            pause: listening.pause.clone(),
            points: Default::default(),
            saved_points: Default::default(),
            wants: listening.wants.clone(),
        };
        match resume_retained(&dir, &controls, heard) {
            Ok(()) => dirs.push((speaker, dir)),
            Err(e) if !speaker.is_empty() => warnings.push(format!("{speaker}: {e}")),
            Err(e) => return Err(e),
        }
    }
    let mut recorded = finish_tracks(
        usage,
        dirs,
        warnings,
        id.to_owned(),
        listening.profile,
        listening.wants,
        &listening.finish_now,
        heard,
    )?;
    recorded.into = into;
    Ok(recorded)
}

fn resume_retained(
    dir: &std::path::Path,
    controls: &Controls,
    heard: &mut dyn FnMut(Heard),
) -> Result<()> {
    let failed = RefCell::new(None);
    let finished = std::cell::Cell::new(false);
    let heard = RefCell::new(heard);
    leo_services::session::recorder::resume_with_controls(dir, controls, &|event| match event {
        Event::Progress { label, steps } => heard.borrow_mut()(Heard::Step { label, steps }),
        Event::Transcript(text) => heard.borrow_mut()(Heard::Transcript(text)),
        Event::Warning(text) => heard.borrow_mut()(Heard::Warning(text)),
        Event::Failed(text) => *failed.borrow_mut() = Some(text),
        Event::Finished { .. } => finished.set(true),
        _ => {}
    });
    if let Some(problem) = failed.into_inner() {
        let kept = if dir.exists() {
            " Its available audio is kept until Settings → Keeping says it can go."
        } else {
            ""
        };
        anyhow::bail!(
            "This recording could not be recovered: {}.{kept}",
            problem.trim_end_matches('.')
        );
    }
    anyhow::ensure!(
        finished.get(),
        "This recording is still incomplete. Try recovering it again."
    );
    Ok(())
}

fn draft_fn(usage: &Usage) -> Option<recorder::DraftFn> {
    let usage = Arc::clone(usage);
    leo_services::ai::writing_ready().then(|| -> recorder::DraftFn {
        Arc::new(move |prompt, max, stopped| {
            crate::felix::counted_until(&usage, leo_web::usage::Purpose::Recording, stopped, || {
                leo_services::ai::chat_outcome_until(prompt, max, stopped)
            })
        })
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicBool;

    #[test]
    fn write_sources_gives_the_same_parts_from_saved_recordings_as_from_the_archives() {
        use leo_core::recording::{save, Archive, Passage, Point, Sources};
        let temp = tempfile::tempdir().unwrap();
        let notes = temp.path().join("notes");
        let source = |id: &str, at: i64, speaker: &str, end: u64| Archive {
            id: id.into(),
            started: chrono::Utc::now() + chrono::Duration::seconds(at),
            passages: vec![Passage {
                start_secs: 1,
                end_secs: end,
                text: format!("said in {id}"),
                speaker: speaker.into(),
                echo: false,
                turns: Vec::new(),
            }],
            points: vec![Point {
                at_secs: 2,
                text: format!("typed in {id}"),
            }],
            context: String::new(),
            wants: String::new(),
            warnings: vec![],
            trace: vec![],
            from: String::new(),
        };
        save(&notes, "note-0001", &source("rec-first1", 0, "You", 30)).unwrap();
        let old = source("rec-second", 5, "Others", 10);
        let dir = leo_core::recording::folder(&notes, "note-0001").unwrap();
        std::fs::write(
            dir.join("rec-second.json"),
            serde_json::to_vec(&old).unwrap(),
        )
        .unwrap();
        let parts = super::parts_of(&Sources::of(&notes, "note-0001").unwrap()).unwrap();
        assert_eq!(
            parts
                .parts
                .iter()
                .map(|p| (p.index, p.start_secs, p.end_secs, p.text.as_str()))
                .collect::<Vec<_>>(),
            [
                (0, 1, 30, "[You] said in rec-first1"),
                (1, 31, 40, "[Others] said in rec-second")
            ]
        );
        assert_eq!(
            parts
                .points
                .iter()
                .map(|p| (p.at_secs, p.text.as_str()))
                .collect::<Vec<_>>(),
            [(2, "typed in rec-first1"), (32, "typed in rec-second")]
        );
        let one = super::parts_of_archive(&old);
        assert_eq!(one.parts[0].text, "said in rec-second");
    }
    #[test]
    fn a_single_recording_keeps_its_own_speaker_and_a_call_track_takes_its_side() {
        let passage = leo_core::recording::Passage {
            start_secs: 0,
            end_secs: 5,
            text: "hello".into(),
            speaker: "Microphone".into(),
            echo: false,
            turns: Vec::new(),
        };
        let mic = "Microphone";
        let far = "Computer audio";
        assert_eq!(super::labelled("", mic, passage.clone()).speaker, mic);
        assert_eq!(super::labelled("You", mic, passage.clone()).speaker, "You");
        let voice = leo_core::recording::Passage {
            speaker: "Speaker 2".into(),
            ..passage.clone()
        };
        assert_eq!(
            super::labelled("Others", far, voice.clone()).speaker,
            "Others 2"
        );
        assert_eq!(super::labelled("", far, voice.clone()).speaker, "Speaker 2");
        assert_eq!(super::labelled("You", mic, voice).speaker, "You");
        let named = leo_core::recording::Passage {
            speaker: "Rowan Ellery".into(),
            ..passage
        };
        assert_eq!(
            super::labelled("Others", far, named).speaker,
            "Rowan Ellery"
        );
    }

    #[test]
    fn lines_within_one_second_stay_in_the_order_they_were_said() {
        use leo_services::session::{turns_name, Manifest, Session};
        let root = tempfile::tempdir().unwrap();
        let track = |rows: &str| {
            let mut manifest = Manifest::new(None, None, "", true);
            manifest.duration_secs = Some(60);
            manifest.turns = true;
            manifest.started = "2026-11-25T06:00:00Z".parse().unwrap();
            let session = Session::create(root.path(), manifest).unwrap();
            std::fs::write(session.dir.join("seg-00000.txt"), "said").unwrap();
            std::fs::write(session.dir.join(turns_name(0)), rows).unwrap();
            session.dir
        };
        let you = track(r#"[[5900,6100,"Yes."]]"#);
        let others = track(r#"[[5100,5700,"Is it done?"],[6200,6900,"Good."]]"#);
        let merged =
            super::merged(&[("You", you), ("Others", others)], &AtomicBool::new(false)).unwrap();
        let said: Vec<&str> = merged.passages.iter().map(|p| p.text.as_str()).collect();
        assert_eq!(said, ["Is it done?", "Yes.", "Good."]);
    }

    #[test]
    fn call_app_names_win_over_told_apart_voices_and_plain_others() {
        use leo_services::session::{speakers, turns_name, Manifest, Session};
        type Voice<'a> = (u64, u64, u8, &'a str);
        let heard = |rows: &str, voices: &[Voice], names: &str| -> Vec<String> {
            let root = tempfile::tempdir().unwrap();
            let mut manifest = Manifest::new(None, None, "", true);
            manifest.duration_secs = Some(60);
            manifest.turns = true;
            let session = Session::create(root.path(), manifest).unwrap();
            std::fs::write(session.dir.join("seg-00000.txt"), "said").unwrap();
            std::fs::write(session.dir.join(turns_name(0)), rows).unwrap();
            let spoken: Vec<speakers::Spoken> = voices
                .iter()
                .map(|&(start_ms, end_ms, speaker, text)| speakers::Spoken {
                    start_ms,
                    end_ms,
                    speaker,
                    text: text.into(),
                })
                .collect();
            speakers::write(&session.dir, &spoken).unwrap();
            std::fs::write(session.dir.join(leo_core::call_names::FILE), names).unwrap();
            super::merged(&[("Others", session.dir.clone())], &AtomicBool::new(false))
                .unwrap()
                .passages
                .into_iter()
                .map(|p| p.speaker)
                .collect()
        };
        let rows = r#"[[0,4000,"a"],[5000,9000,"b"],[10000,14000,"c"]]"#;
        let voices: &[Voice] = &[
            (0, 4_000, 1, "a"),
            (5_000, 9_000, 2, "b"),
            (10_000, 14_000, 1, "c"),
        ];
        let rowan = "{\"from\":5.0,\"to\":9.0,\"who\":\"Rowan Ellery\"}\n";
        assert_eq!(
            heard(rows, voices, rowan),
            ["Others 1", "Rowan Ellery", "Others 1"]
        );
        assert_eq!(
            heard(rows, voices, ""),
            ["Others 1", "Others 2", "Others 1"]
        );
        assert_eq!(
            heard(rows, &[], rowan),
            ["Others", "Rowan Ellery", "Others"]
        );
        assert_eq!(heard(rows, &[], ""), ["Others", "Others", "Others"]);
        let quiet = r#"[[1000,6000,"a"],[35000,40000,"b"]]"#;
        let wide: &[Voice] = &[(0, 20_000, 1, "a"), (20_000, 40_000, 2, "b")];
        let both = concat!(
            "{\"from\":0.5,\"to\":6.5,\"who\":\"Rowan Ellery\"}\n",
            "{\"from\":34.5,\"to\":40.5,\"who\":\"Tamsin Okafor\"}\n",
        );
        assert_eq!(heard(quiet, wide, both), ["Rowan Ellery", "Tamsin Okafor"]);
    }

    #[test]
    fn a_call_marks_the_echo_of_the_other_side_and_the_notes_leave_it_out() {
        use leo_services::session::{echo::levels_name, turns_name, Manifest, Session};
        let root = tempfile::tempdir().unwrap();
        let mut seed = 7u64;
        let mut next = move || {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            seed >> 33
        };
        let mut speech = |blocks: usize| {
            let mut out = Vec::new();
            while out.len() < blocks {
                let loud = 55 + next() % 12;
                for _ in 0..15 + next() % 30 {
                    out.push((loud + next() % 6) as u8);
                }
                let gap = 5 + next() % 25;
                out.extend(std::iter::repeat_n(12u8, gap as usize));
            }
            out.truncate(blocks);
            out
        };
        let (own, far_talk) = (speech(2_000), speech(4_000));
        let far: Vec<u8> = std::iter::repeat_n(0, 2_000).chain(far_talk).collect();
        let mic: Vec<u8> = (0..6_000)
            .map(|t| match t {
                0..2_000 => own[t],
                _ => far[t - 18].saturating_sub(25).max(12),
            })
            .collect();
        let started = chrono::Utc::now();
        let mut dirs = Vec::new();
        for (speaker, screen, levels, turns) in [
            (
                "You",
                false,
                &mic,
                vec![(0u64, "Hello there."), (20_000, "Our plan holds.")],
            ),
            ("Others", true, &far, vec![(20_000, "Our plan holds.")]),
        ] {
            let mut manifest = Manifest::new(None, None, "", screen);
            manifest.started = started;
            manifest.duration_secs = Some(60);
            manifest.turns = true;
            let session = Session::create(&root.path().join(speaker), manifest).unwrap();
            let text: Vec<&str> = turns.iter().map(|(_, text)| *text).collect();
            std::fs::write(session.dir.join("seg-00000.txt"), text.join(" ")).unwrap();
            std::fs::write(
                session.dir.join(turns_name(0)),
                serde_json::to_string(&turns).unwrap(),
            )
            .unwrap();
            std::fs::write(session.dir.join(levels_name(0)), levels).unwrap();
            dirs.push((speaker, session.dir.clone()));
        }
        let source = super::merged(&dirs, &AtomicBool::new(false)).unwrap();
        let said: Vec<(&str, &str, bool)> = source
            .passages
            .iter()
            .map(|p| (p.speaker.as_str(), p.text.as_str(), p.echo))
            .collect();
        assert_eq!(
            said,
            [
                ("You", "Hello there.", false),
                ("You", "Our plan holds.", true),
                ("Others", "Our plan holds.", false),
            ]
        );
        let read: Vec<String> = super::parts_of_archive(&source)
            .parts
            .into_iter()
            .map(|p| p.text)
            .collect();
        assert_eq!(read, ["[You] Hello there.", "[Others] Our plan holds."]);

        std::fs::remove_file(dirs[1].1.join(levels_name(0))).unwrap();
        let unheard = super::merged(&dirs, &AtomicBool::new(false)).unwrap();
        assert!(unheard.passages.iter().all(|p| !p.echo));
    }

    #[test]
    fn the_call_meter_keeps_one_reading() {
        use leo_services::session::recorder::Event;
        let clock = |secs, level| Event::Clock {
            secs,
            paused: false,
            level,
        };
        let mut last_others = 0.0;
        let mut shown = Vec::new();
        for (speaker, event) in [
            ("You", clock(1, 0.2)),
            ("Others", clock(1, 0.7)),
            ("You", clock(2, 0.1)),
            ("Others", clock(2, 0.05)),
            ("You", clock(3, 0.4)),
            ("You", Event::Transcript("hello".into())),
        ] {
            if let Some(leo_web::record::Heard::Clock { secs, level, .. }) =
                super::clock_of(speaker, &event, &mut last_others)
            {
                shown.push((secs, level));
            }
        }
        assert_eq!(shown, [(1, 0.2), (2, 0.7), (3, 0.4)]);
    }

    #[test]
    fn a_call_keeps_who_spoke_when() {
        use leo_services::session::{turns_name, Manifest, Session};
        let root = tempfile::tempdir().unwrap();
        let mut dirs = Vec::new();
        for (speaker, screen, first) in [("You", false, 0u64), ("Others", true, 20)] {
            let mut manifest = Manifest::new(None, None, "", screen);
            manifest.duration_secs = Some(120);
            manifest.turns = true;
            let session = Session::create(&root.path().join(speaker), manifest).unwrap();
            let turns: Vec<(u64, String)> = (0..3)
                .map(|n| {
                    let at = first + n * 40;
                    (at * 1000, format!("{speaker} at {at}s."))
                })
                .collect();
            let text: Vec<&str> = turns.iter().map(|(_, text)| text.as_str()).collect();
            std::fs::write(session.dir.join("seg-00000.txt"), text.join(" ")).unwrap();
            std::fs::write(
                session.dir.join(turns_name(0)),
                serde_json::to_string(&turns).unwrap(),
            )
            .unwrap();
            dirs.push((speaker, session.dir.clone()));
        }
        let source = super::merged(&dirs, &AtomicBool::new(false)).unwrap();
        let order: Vec<String> = source
            .passages
            .iter()
            .map(|p| format!("{}@{}-{}s", p.speaker, p.start_secs, p.end_secs))
            .collect();
        assert_eq!(
            order,
            [
                "You@0-40s",
                "Others@20-60s",
                "You@40-80s",
                "Others@60-100s",
                "You@80-120s",
                "Others@100-120s"
            ]
        );
        assert_eq!(source.passages[3].text, "Others at 60s.");

        let mut manifest = Manifest::new(None, None, "", false);
        manifest.duration_secs = Some(600);
        let single = Session::create(&root.path().join("single"), manifest).unwrap();
        std::fs::write(single.dir.join("seg-00000.txt"), "First part.").unwrap();
        std::fs::write(single.dir.join("seg-00001.txt"), "Second part.").unwrap();
        let kept = super::merged(&[("", single.dir.clone())], &AtomicBool::new(false)).unwrap();
        assert_eq!(kept.passages.len(), 2, "a single recording keeps its parts");
    }

    #[test]
    fn the_writing_ai_reads_a_side_s_consecutive_call_turns_as_one_part() {
        let line = |at: u64, speaker: &str, track: &str, echo: bool| leo_core::recording::Passage {
            start_secs: at,
            end_secs: at + 4,
            text: format!("{speaker} at {at}."),
            speaker: speaker.into(),
            echo,
            turns: vec![leo_core::recording::Turn {
                track: track.into(),
                part: 0,
                ms: at * 1000,
            }],
        };
        let mut source = leo_core::recording::Archive {
            id: "call-0005".into(),
            started: chrono::Utc::now(),
            passages: vec![
                line(0, "Others", "Others", false),
                line(5, "Others", "Others", false),
                line(9, "You", "You", true),
                line(12, "Others", "Others", false),
                line(20, "You", "You", false),
                line(400, "Others", "Others", false),
            ],
            points: vec![],
            context: String::new(),
            wants: String::new(),
            warnings: vec![],
            trace: vec![],
            from: String::new(),
        };
        let parts = super::parts_of_archive(&source);
        let said: Vec<&str> = parts.parts.iter().map(|p| p.text.as_str()).collect();
        assert_eq!(
            said,
            [
                "[Others] Others at 0. Others at 5. Others at 12.",
                "[You] You at 20.",
                "[Others] Others at 400."
            ]
        );
        for p in &mut source.passages {
            p.turns[0].track.clear();
        }
        assert_eq!(super::parts_of_archive(&source).parts.len(), 3);
    }

    #[test]
    fn the_writing_ai_reads_microphone_lines_as_parts_and_old_parts_apart() {
        let line = |at: u64, end: u64| leo_core::recording::Passage {
            start_secs: at,
            end_secs: end,
            text: format!("At {at}."),
            speaker: "Microphone".into(),
            echo: false,
            turns: Vec::new(),
        };
        let source = |passages| leo_core::recording::Archive {
            id: "rec-0006".into(),
            started: chrono::Utc::now(),
            passages,
            points: vec![],
            context: String::new(),
            wants: String::new(),
            warnings: vec![],
            trace: vec![],
            from: String::new(),
        };
        let lines = super::parts_of_archive(&source(vec![
            line(0, 4),
            line(5, 9),
            line(200, 290),
            line(296, 310),
        ]));
        let read: Vec<(u64, u64, &str)> = lines
            .parts
            .iter()
            .map(|p| (p.start_secs, p.end_secs, p.text.as_str()))
            .collect();
        assert_eq!(
            read,
            [(0, 290, "At 0. At 5. At 200."), (296, 310, "At 296.")]
        );
        let old =
            super::parts_of_archive(&source(vec![line(0, 300), line(300, 600), line(600, 700)]));
        assert_eq!(old.parts.len(), 3);
    }

    #[test]
    fn recovering_one_track_of_a_saved_call_adds_only_its_new_speech() {
        use leo_services::session::{turns_name, Manifest, Session};
        let root = tempfile::tempdir().unwrap();
        let notes = root.path().join("notes");
        let mut dirs = Vec::new();
        for (speaker, screen, rows) in [
            ("You", false, r#"[[8000,9000,"mine"]]"#),
            (
                "Others",
                true,
                r#"[[3000,4000,"first"],[14000,15000,"second"]]"#,
            ),
        ] {
            let mut manifest = Manifest::new(None, None, "", screen);
            manifest.duration_secs = Some(600);
            manifest.turns = true;
            let session = Session::create(&root.path().join(speaker), manifest).unwrap();
            std::fs::write(session.dir.join("seg-00000.txt"), "said").unwrap();
            std::fs::write(session.dir.join(turns_name(0)), rows).unwrap();
            dirs.push((speaker, session.dir.clone()));
        }
        let mut first = super::merged(&dirs, &AtomicBool::new(false)).unwrap();
        first.id = "call-0004".into();
        leo_core::recording::save(&notes, "note-0001", &first).unwrap();
        let revision = leo_core::recording::list(&notes, "note-0001").unwrap()[0].revision;
        leo_core::recording::rename_speaker(
            &notes,
            "note-0001",
            "call-0004",
            revision,
            "Others",
            "Rowan Ellery",
        )
        .unwrap();
        std::fs::remove_dir_all(&dirs[0].1).unwrap();
        let others = dirs[1].1.clone();
        std::fs::write(others.join("seg-00001.txt"), "late").unwrap();
        std::fs::write(others.join(turns_name(1)), r#"[[10000,11000,"late"]]"#).unwrap();
        let mut again = super::merged(&[("Others", others)], &AtomicBool::new(false)).unwrap();
        again.id = "call-0004".into();
        leo_core::recording::merge_into(&notes, "note-0001", &again).unwrap();
        let mut kept = Vec::new();
        leo_core::recording::each_passage(&notes, "note-0001", |_, _, p| {
            kept.push(format!("{}@{} {}", p.speaker, p.start_secs, p.text));
            Ok(())
        })
        .unwrap();
        assert_eq!(
            kept,
            [
                "Rowan Ellery@3 first",
                "You@8 mine",
                "Rowan Ellery@14 second",
                "Others@310 late"
            ]
        );
    }

    #[test]
    fn one_side_talking_through_a_call_is_not_one_passage() {
        use leo_services::session::{turns_name, Manifest, Session, SEGMENT_SECS};
        let root = tempfile::tempdir().unwrap();
        let mut dirs = Vec::new();
        for (speaker, screen, parts) in [("You", false, 3u32), ("Others", true, 0)] {
            let mut manifest = Manifest::new(None, None, "", screen);
            manifest.duration_secs = Some(900);
            manifest.turns = true;
            let session = Session::create(&root.path().join(speaker), manifest).unwrap();
            for part in 0..parts {
                let turns: Vec<(u64, String)> = (0..3)
                    .map(|n| (n * 100_000, format!("Part {part} turn {n}.")))
                    .collect();
                let text: Vec<&str> = turns.iter().map(|(_, text)| text.as_str()).collect();
                std::fs::write(
                    session.dir.join(format!("seg-{part:05}.txt")),
                    text.join(" "),
                )
                .unwrap();
                std::fs::write(
                    session.dir.join(turns_name(part)),
                    serde_json::to_string(&turns).unwrap(),
                )
                .unwrap();
            }
            dirs.push((speaker, session.dir.clone()));
        }
        let source = super::merged(&dirs, &AtomicBool::new(false)).unwrap();
        assert!(source.passages.len() >= 3, "{:?}", source.passages.len());
        assert!(source
            .passages
            .iter()
            .all(|p| p.end_secs - p.start_secs <= SEGMENT_SECS));
        let said: Vec<&str> = source.passages.iter().map(|p| p.text.as_str()).collect();
        assert!(said.join(" ").contains("Part 2 turn 2."));
    }

    #[test]
    fn unreadable_recovery_audio_is_an_error_before_any_note_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let result = super::resume_retained(
            dir.path(),
            &leo_services::session::recorder::Controls::default(),
            &mut |_| {},
        );
        assert!(result.is_err());
    }

    #[test]
    fn the_call_commit_keeps_both_sides() {
        use leo_core::recording::{each_point, rows, save, Archive, Passage, Point, Sources};
        use leo_services::session::{Manifest, Session};
        if let Some(order) = std::env::var_os("LEO_CALL_COMMIT_CHILD") {
            let (first, second) = if order == "you" {
                ("You", "Others")
            } else {
                ("Others", "You")
            };
            let home = std::path::PathBuf::from(std::env::var_os("LEO_HOME").unwrap());
            let notes = home.join("notes");
            let point = Point {
                at_secs: 2,
                text: "ask about the budget".into(),
            };
            save(
                &notes,
                "call-0001",
                &Archive {
                    id: "call-0001".into(),
                    started: chrono::Utc::now(),
                    passages: vec![Passage {
                        start_secs: 0,
                        end_secs: 5,
                        text: "the first side".into(),
                        speaker: first.into(),
                        echo: false,
                        turns: Vec::new(),
                    }],
                    points: vec![point.clone()],
                    context: String::new(),
                    wants: String::new(),
                    warnings: vec![],
                    trace: vec![],
                    from: String::new(),
                },
            )
            .unwrap();
            let commit_once = || {
                let mut manifest = Manifest::new(None, None, "", second == "Others");
                manifest.id = format!("call-0001-{}", second.to_lowercase());
                let dir = Session::create(&home.join("recordings"), manifest)
                    .unwrap()
                    .dir;
                std::fs::write(dir.join("seg-00000.txt"), "the second side").unwrap();
                let recorded = super::finish_tracks(
                    &Default::default(),
                    vec![(second, dir)],
                    vec![],
                    "call-0001".into(),
                    Default::default(),
                    Default::default(),
                    &Default::default(),
                    &mut |_| {},
                )
                .unwrap();
                (recorded.commit.unwrap())(&notes, "call-0001").unwrap();
                let saved = Sources::of(&notes, "call-0001").unwrap();
                assert_eq!(saved.heads.len(), 1);
                let mut passages = Vec::new();
                rows(
                    &notes,
                    "call-0001",
                    &saved.heads[0],
                    |_, p| {
                        passages.push(p);
                        Ok(true)
                    },
                    |_, _| Ok(false),
                )
                .unwrap();
                let mut points = Vec::new();
                each_point(&notes, "call-0001", |_, _, p| {
                    points.push(p.clone());
                    Ok(())
                })
                .unwrap();
                (passages, points)
            };
            let (passages, points) = commit_once();
            assert_eq!(
                passages
                    .iter()
                    .map(|p| (p.speaker.as_str(), p.text.as_str()))
                    .collect::<Vec<_>>(),
                [(first, "the first side"), (second, "the second side")]
            );
            assert_eq!(points, [point]);
            assert_eq!(
                commit_once(),
                (passages, points),
                "recovering the same side again changes nothing"
            );
            return;
        }
        for order in ["you", "others"] {
            let home = tempfile::tempdir().unwrap();
            let missing = home.path().join("missing");
            std::fs::write(
                home.path().join("config.toml"),
                format!(
                    "[chat]\nchain = [\"ollama\"]\n[providers.codex]\nbin = {0}\n[providers.claude_code]\nbin = {0}\n[providers.ollama]\nbase_url = \"\"\n",
                    serde_json::to_string(&missing).unwrap()
                ),
            )
            .unwrap();
            let output = leo_core::children::quiet_command(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "record::tests::the_call_commit_keeps_both_sides",
                    "--nocapture",
                ])
                .env("LEO_CALL_COMMIT_CHILD", order)
                .env("LEO_HOME", home.path())
                .env("LEO_NO_MICROPHONE", "1")
                .env_remove("LEO_USE_KEYCHAIN")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{order} first: {}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }

    fn in_scratch_home(test: &str, check: impl FnOnce()) {
        if std::env::var_os("LEO_SCRATCH_HOME_CHILD").is_some() {
            check();
            return;
        }
        let home = tempfile::tempdir().unwrap();
        let missing = home.path().join("missing");
        std::fs::write(
            home.path().join("config.toml"),
            format!(
                "[chat]\nchain = [\"ollama\"]\n[providers.codex]\nbin = {0}\n[providers.claude_code]\nbin = {0}\n[providers.ollama]\nbase_url = \"\"\n",
                serde_json::to_string(&missing).unwrap()
            ),
        )
        .unwrap();
        let output = leo_core::children::quiet_command(std::env::current_exe().unwrap())
            .args(["--exact", test, "--nocapture"])
            .env("LEO_SCRATCH_HOME_CHILD", "1")
            .env("LEO_HOME", home.path())
            .env("LEO_NO_MICROPHONE", "1")
            .env_remove("LEO_USE_KEYCHAIN")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn listening(recover: &str) -> leo_web::record::Listening {
        leo_web::record::Listening {
            preview: Default::default(),
            recover: Some(recover.into()),
            id: recover.into(),
            profile: Default::default(),
            call: false,
            screen: false,
            directory: String::new(),
            title: None,
            stop: Default::default(),
            finish_now: Default::default(),
            pause: Default::default(),
            points: Default::default(),
            saved_points: Default::default(),
            wants: Default::default(),
        }
    }

    fn track(id: &str, screen: bool) -> std::path::PathBuf {
        use leo_services::session::{Manifest, Session};
        let mut manifest = Manifest::new(None, None, "", screen);
        manifest.id = id.into();
        Session::create(&leo_services::session::root().unwrap(), manifest)
            .unwrap()
            .dir
    }

    fn silent_part(dir: &std::path::Path) {
        leo_services::session::wav::write(&dir.join("seg-00000.wav"), &vec![0i16; 16_000 * 2])
            .unwrap();
    }

    #[test]
    fn a_call_names_its_note_on_both_tracks() {
        in_scratch_home(
            "record::tests::a_call_names_its_note_on_both_tracks",
            || {
                let tracks = [
                    ("You", track("call-named-you", false)),
                    ("Others", track("call-named-others", true)),
                ];
                for (_, dir) in &tracks {
                    std::fs::write(dir.join("seg-00000.err"), "failed").unwrap();
                    leo_services::session::wav::write(&dir.join("seg-00000.wav"), &[1, 2, 3])
                        .unwrap();
                }
                let dirs: Vec<_> = tracks.iter().map(|(s, d)| (*s, d.clone())).collect();
                let recorded = super::finish_tracks(
                    &Default::default(),
                    dirs,
                    vec![],
                    "call-named".into(),
                    Default::default(),
                    Default::default(),
                    &Default::default(),
                    &mut |_| {},
                )
                .unwrap();
                let notes = leo_core::paths::data_dir().unwrap().join("notes");
                (recorded.commit.unwrap())(&notes, "call-note-01").unwrap();
                for (_, dir) in &tracks {
                    let kept = leo_services::session::Session::open(dir).unwrap().manifest;
                    assert!(kept.saved);
                    assert_eq!(kept.note.as_deref(), Some("call-note-01"));
                }
            },
        );
    }

    #[test]
    fn a_saved_recording_recovers_into_its_note() {
        in_scratch_home(
            "record::tests::a_saved_recording_recovers_into_its_note",
            || {
                let dir = track("kept-retry-01", false);
                let mut kept = leo_services::session::Session::open(&dir).unwrap();
                kept.manifest.saved = true;
                kept.manifest.note = Some("note-owner-1".into());
                kept.save().unwrap();
                std::fs::write(dir.join("seg-00000.txt"), "the first part").unwrap();
                std::fs::write(dir.join("seg-00001.err"), "failed").unwrap();
                silent_part(&dir);
                std::fs::rename(dir.join("seg-00000.wav"), dir.join("seg-00001.wav")).unwrap();
                assert!(super::pending_one(
                    &leo_services::session::root().unwrap(),
                    "kept-retry-01"
                )
                .is_some());
                let recorded =
                    super::recover(&Default::default(), listening("kept-retry-01"), &mut |_| {})
                        .unwrap();
                assert_eq!(recorded.into.as_deref(), Some("note-owner-1"));
                assert_eq!(recorded.source.unwrap().id, "kept-retry-01");
                let listed =
                    super::pending_one(&leo_services::session::root().unwrap(), "kept-retry-01")
                        .expect("a recovery that is never committed stays recoverable");
                assert_eq!(listed.note.as_deref(), Some("note-owner-1"));
            },
        );
    }

    #[test]
    fn a_saved_recording_without_an_owner_recovers_into_its_own_id() {
        in_scratch_home(
            "record::tests::a_saved_recording_without_an_owner_recovers_into_its_own_id",
            || {
                let dir = track("kept-old-0001", false);
                let mut kept = leo_services::session::Session::open(&dir).unwrap();
                kept.manifest.saved = true;
                kept.save().unwrap();
                std::fs::write(dir.join("seg-00000.txt"), "the first part").unwrap();
                silent_part(&dir);
                std::fs::rename(dir.join("seg-00000.wav"), dir.join("seg-00001.wav")).unwrap();
                let recorded =
                    super::recover(&Default::default(), listening("kept-old-0001"), &mut |_| {})
                        .unwrap();
                assert_eq!(recorded.into.as_deref(), Some("kept-old-0001"));
                let again = leo_services::session::Session::open(&dir).unwrap().manifest;
                assert!(!again.saved);
                assert_eq!(again.note.as_deref(), Some("kept-old-0001"));
            },
        );
    }

    #[test]
    fn a_call_with_a_silent_side_recovers_the_other_side_at_once() {
        in_scratch_home(
            "record::tests::a_call_with_a_silent_side_recovers_the_other_side_at_once",
            || {
                let you = track("x-you", false);
                std::fs::write(you.join("seg-00000.txt"), "hello from my side").unwrap();
                silent_part(&track("x-others", true));
                let mut warnings = Vec::new();
                let first = super::recover(&Default::default(), listening("x"), &mut |heard| {
                    if let leo_web::record::Heard::Warning(w) = heard {
                        warnings.push(w)
                    }
                });
                let source = first.unwrap().source.unwrap();
                assert_eq!(source.passages.len(), 1);
                assert_eq!(source.passages[0].speaker, "You");
                let others: Vec<&String> = warnings
                    .iter()
                    .filter(|w| w.starts_with("Others: "))
                    .collect();
                assert_eq!(others.len(), 1, "{warnings:?}");
                assert!(others[0].contains("No sound was recorded from the computer"));
            },
        );
    }

    #[test]
    fn a_failed_recovery_says_audio_is_kept_only_when_it_is() {
        in_scratch_home(
            "record::tests::a_failed_recovery_says_audio_is_kept_only_when_it_is",
            || {
                let dir = track("y", false);
                silent_part(&dir);
                let error = super::recover(&Default::default(), listening("y"), &mut |_| {})
                    .err()
                    .unwrap()
                    .to_string();
                assert!(!dir.exists());
                assert!(
                    error.starts_with(
                        "This recording could not be recovered: No sound was recorded."
                    ),
                    "{error}"
                );
                assert!(!error.contains("kept"), "{error}");
                assert!(!error.contains(".."), "{error}");
                assert!(error.ends_with('.'), "{error}");
            },
        );
    }
}

use std::time::Duration;

use leo_core::call_names::{self, Kind, Seat, Titles};

use crate::AppState;

const EVERY: Duration = Duration::from_secs(8);
const GONE_AFTER: u8 = 3;
pub(crate) const ROUTE: &str = "#/record?kind=call&offer=call";

#[derive(Debug, Clone, PartialEq)]
enum Heard {
    Call(Seat, Kind),
    Gone,
    Unsure,
}

#[derive(Default)]
struct Offers {
    offered: Option<Seat>,
    missed: u8,
    quiet: bool,
}

impl Offers {
    fn resting(&mut self) {
        self.quiet = true;
        self.missed = 0;
    }

    fn heard(&mut self, heard: &Heard) -> bool {
        match heard {
            Heard::Unsure => false,
            Heard::Gone => {
                self.quiet = false;
                self.missed = self.missed.saturating_add(1);
                if self.missed >= GONE_AFTER {
                    self.offered = None;
                }
                false
            }
            Heard::Call(seat, _) => {
                let quiet = std::mem::take(&mut self.quiet);
                self.missed = 0;
                let same = self
                    .offered
                    .as_ref()
                    .is_some_and(|o| o.pid == seat.pid && o.app == seat.app);
                self.offered = Some(seat.clone());
                !same && !quiet
            }
        }
    }
}

fn said(kind: Kind) -> String {
    let call = match kind {
        Kind::Zoom => "A Zoom call",
        Kind::Teams => "A Teams call",
        Kind::Meet => "A Meet call",
    };
    format!("{call} started. If you record it, let everyone on it know first.")
}

fn look(titles: &Titles) -> Heard {
    match titles() {
        None => Heard::Unsure,
        Some(windows) => match call_names::titled_call(&windows) {
            Some((seat, kind)) => Heard::Call(seat, kind),
            None => Heard::Gone,
        },
    }
}

pub(crate) async fn offer_calls(state: AppState) {
    let (Some(titles), Some(api)) = (state.calls.clone(), state.app_settings.clone()) else {
        return;
    };
    let mut offers = Offers::default();
    let mut every = tokio::time::interval(EVERY);
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        every.tick().await;
        let notes = state.notes_dir.clone();
        let on = tokio::task::spawn_blocking(move || crate::calendar::offers_calls(&notes))
            .await
            .unwrap_or(false);
        if !on || crate::record::live(&state.recording) {
            offers.resting();
            continue;
        }
        let titles = titles.clone();
        let heard = tokio::task::spawn_blocking(move || look(&titles))
            .await
            .unwrap_or(Heard::Unsure);
        if !offers.heard(&heard) {
            continue;
        }
        let Heard::Call(_, kind) = heard else {
            continue;
        };
        let api = std::sync::Arc::clone(&api);
        let _ = tokio::task::spawn_blocking(move || {
            api.notify(crate::app_settings::Reminder {
                title: "Record this call?".into(),
                body: said(kind),
                route: ROUTE.into(),
            })
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use leo_core::call_names::Seen;

    fn seat(pid: u32) -> Seat {
        Seat {
            pid,
            app: "us.zoom.xos".into(),
            title: None,
        }
    }

    #[test]
    fn a_call_is_offered_once_and_again_only_after_it_has_ended() {
        let mut offers = Offers::default();
        let zoom = Heard::Call(seat(41), Kind::Zoom);
        assert!(offers.heard(&zoom));
        assert!(!offers.heard(&zoom));
        assert!(!offers.heard(&Heard::Unsure));
        assert!(!offers.heard(&Heard::Gone));
        assert!(!offers.heard(&Heard::Gone));
        assert!(!offers.heard(&zoom), "a short gap is the same call");
        for _ in 0..GONE_AFTER {
            offers.heard(&Heard::Gone);
        }
        assert!(offers.heard(&zoom), "a call after the last one ended");
        assert!(
            offers.heard(&Heard::Call(seat(42), Kind::Zoom)),
            "another app"
        );
    }

    #[test]
    fn a_call_already_on_when_recording_stops_is_not_offered() {
        let mut offers = Offers::default();
        offers.resting();
        assert!(!offers.heard(&Heard::Call(seat(41), Kind::Zoom)));
        assert!(!offers.heard(&Heard::Call(seat(41), Kind::Zoom)));
        let mut offers = Offers::default();
        offers.resting();
        offers.heard(&Heard::Gone);
        assert!(offers.heard(&Heard::Call(seat(41), Kind::Meet)));
    }

    #[test]
    fn window_titles_alone_offer_a_call() {
        let listed = |list: Option<Vec<(&str, &str)>>| -> Titles {
            let list: Option<Vec<Seen>> = list.map(|l| {
                l.into_iter()
                    .map(|(app, title)| Seen {
                        pid: 7,
                        app: app.into(),
                        title: title.into(),
                        ..Seen::default()
                    })
                    .collect()
            });
            std::sync::Arc::new(move || list.clone())
        };
        let mut offers = Offers::default();
        let meet = look(&listed(Some(vec![
            ("com.google.Chrome", "Inbox - Gmail"),
            ("com.google.Chrome", "Meet – abc-defg-hij"),
        ])));
        assert_eq!(
            meet,
            Heard::Call(
                Seat {
                    pid: 7,
                    app: "com.google.Chrome".into(),
                    title: None
                },
                Kind::Meet
            )
        );
        assert!(offers.heard(&meet));
        assert_eq!(
            look(&listed(Some(vec![("us.zoom.xos", "Zoom Workplace")]))),
            Heard::Gone
        );
        assert_eq!(look(&listed(None)), Heard::Unsure, "no permission");
        assert_eq!(
            said(Kind::Zoom),
            "A Zoom call started. If you record it, let everyone on it know first."
        );
    }
}

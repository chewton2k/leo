pub mod activation;
pub mod audio_gate;
pub mod capture;
pub mod generation;
pub mod pieces;
pub mod polish;
pub mod settings;
pub mod text;
pub mod visualizer;

const MODEL_WORDS_CHARS: usize = 4_000;
const WORD_SEPARATOR: &str = ", ";

pub(crate) fn model_words(words: &[String]) -> Vec<&str> {
    let mut room = MODEL_WORDS_CHARS + WORD_SEPARATOR.len();
    words
        .iter()
        .filter(|word| !word.contains('\0'))
        .map(String::as_str)
        .take_while(|word| {
            let size = word.chars().take(room + 1).count() + WORD_SEPARATOR.len();
            if size > room {
                return false;
            }
            room -= size;
            true
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::text;
    use super::{
        activation::{Action, Activation},
        settings::{Mode, Settings},
    };
    use std::time::{Duration, Instant};

    #[test]
    fn defaults_are_local() {
        let s = Settings::default();
        assert!(!s.sounds);
        assert_eq!(s.mode, Mode::Both);
        assert!(s.validate().is_ok());
    }

    #[test]
    fn hold_and_tap_both_stop_in_the_right_order() {
        let now = Instant::now();
        let mut a = Activation::default();
        assert_eq!(a.input(true, now, Mode::Both), Action::Start);
        assert_eq!(a.input(true, now, Mode::Both), Action::None);
        assert_eq!(
            a.input(false, now + Duration::from_millis(100), Mode::Both),
            Action::None
        );
        assert_eq!(
            a.input(true, now + Duration::from_secs(1), Mode::Both),
            Action::Stop
        );
        a.reset();
        assert_eq!(a.input(true, now, Mode::Both), Action::Start);
        assert_eq!(
            a.input(false, now + Duration::from_secs(1), Mode::Both),
            Action::Stop
        );
        assert_eq!(
            a.input(false, now + Duration::from_secs(2), Mode::Both),
            Action::None
        );
    }

    #[test]
    fn hold_or_tap_uses_the_reference_300_millisecond_threshold() {
        let mut activation = Activation::default();
        let now = Instant::now();
        assert_eq!(activation.input(true, now, Mode::Both), Action::Start);
        assert_eq!(
            activation.input(false, now + Duration::from_millis(400), Mode::Both),
            Action::Stop
        );
    }
    #[test]
    fn custom_words_then_filler_rules_preserve_unicode() {
        let s = Settings {
            custom_words: vec!["Charlton".into()],
            ..Default::default()
        };
        assert_eq!(
            text::clean("Um, Charlten visits 東京.", &s, Some("en")),
            "Charlton visits 東京."
        );
        assert_eq!(text::clean("um livro", &s, Some("pt")), "um livro");
    }

    #[test]
    fn ha_long_bay_and_a_lone_no_pass_through_the_text_rules() {
        let s = Settings::default();
        for lang in ["en", "de", "fr", "pt"] {
            assert_eq!(
                text::clean("Ha Long Bay is lovely.", &s, Some(lang)),
                "Ha Long Bay is lovely."
            );
            assert_eq!(text::clean("No", &s, Some(lang)), "No");
            assert_eq!(text::clean("no.", &s, Some(lang)), "no.");
        }
        assert_eq!(text::clean("No, I don't.", &s, Some("en")), "No, I don't.");
    }

    #[test]
    fn preferences_are_bounded_and_round_trip_privately() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dictation.json");
        let mut s = Settings::default();
        s.save(&path).unwrap();
        assert_eq!(Settings::load(&path).unwrap(), s);
        for words in [
            vec!["x".repeat(201)],
            (0..201).map(|n| format!("word {n}")).collect(),
            vec!["語".repeat(80_000)],
        ] {
            s.custom_words = words;
            s.commit(&path, || Ok(())).unwrap();
            assert_eq!(Settings::load(&path).unwrap(), s);
        }
        s.custom_words.clear();
        s.commit(&path, || Ok(())).unwrap();
        assert_eq!(Settings::load(&path).unwrap(), s);
        assert!(serde_json::from_str::<Settings>(r#"{"popup":"unknown"}"#).is_err());
    }
}

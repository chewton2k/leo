use std::path::Path;

use anyhow::Result;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

pub(crate) const MOST_SIDE: usize = 4_000;
const DAY: f64 = 86_400.0;
const AGAIN_DAYS: f64 = 10.0 / 1_440.0;
const START_EASE: f64 = 2.5;
const LEAST_EASE: f64 = 1.3;

pub(crate) const ASKED: &str = r#"<flashcards>
The user's message asks for flashcards. Give them as one fenced ```flashcards block, which the chat shows as cards to flip and grade: each card is a line starting "Q: " with the front (one question or cue), then a line starting "A: " with the back (the short answer), and a blank line between cards. Make one card for each idea worth remembering in what they named (a note, a transcript, a document, the selected passage or a topic), reading it first when you have not; usually 5 to 20 cards, never trivia. Maths uses $...$. Write one short sentence before the block and nothing after it. Do not use the quiz tool or start a study session for this. When they want to review the cards that are due, write only this block and leo fills in their due cards:
```flashcards
due
```
</flashcards>
"#;

pub(crate) fn asked_for(message: &str) -> bool {
    let lower = message.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).collect();
    let has = |word: &str| words.contains(&word);
    lower.contains("flashcard")
        || lower.contains("flash card")
        || ((has("cards") || has("card")) && (has("due") || has("review")))
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Grade {
    Again,
    Hard,
    Good,
    Easy,
}

impl Grade {
    pub(crate) fn named(name: &str) -> Option<Grade> {
        match name {
            "again" => Some(Grade::Again),
            "hard" => Some(Grade::Hard),
            "good" => Some(Grade::Good),
            "easy" => Some(Grade::Easy),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Schedule {
    pub(crate) days: f64,
    pub(crate) ease: f64,
    pub(crate) lapses: i64,
}

impl Default for Schedule {
    fn default() -> Self {
        Schedule {
            days: 0.0,
            ease: START_EASE,
            lapses: 0,
        }
    }
}

pub(crate) fn next(was: Schedule, grade: Grade) -> Schedule {
    let hard = (was.days * 1.2).max(1.0);
    let good = (was.days * was.ease).max(hard + 1.0);
    let easy = (was.days * was.ease * 1.3).max(good + 1.0);
    let ease = |by: f64| (was.ease + by).max(LEAST_EASE);
    match grade {
        Grade::Again => Schedule {
            days: AGAIN_DAYS,
            ease: ease(-0.2),
            lapses: was.lapses + 1,
        },
        Grade::Hard => Schedule {
            days: hard,
            ease: ease(-0.15),
            ..was
        },
        Grade::Good => Schedule { days: good, ..was },
        Grade::Easy => Schedule {
            days: easy,
            ease: ease(0.15),
            ..was
        },
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Card {
    pub(crate) front: String,
    pub(crate) back: String,
}

fn id_of(front: &str, back: &str) -> String {
    let digest = Sha256::digest(format!("{front}\u{0}{back}").as_bytes());
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn grade(chats_dir: &Path, card: &Card, grade: Grade, now: i64) -> Result<i64> {
    let id = id_of(&card.front, &card.back);
    crate::db::try_for_chats(chats_dir)?.with(|db| {
        let tx = db.transaction()?;
        let was = tx
            .query_row(
                "SELECT days, ease, lapses FROM felix_cards WHERE id = ?1",
                [&id],
                |r| {
                    Ok(Schedule {
                        days: r.get(0)?,
                        ease: r.get(1)?,
                        lapses: r.get(2)?,
                    })
                },
            )
            .optional()?
            .unwrap_or_default();
        let fresh = next(was, grade);
        let due = now + (fresh.days * DAY).round() as i64;
        tx.execute(
            "INSERT INTO felix_cards(id, front, back, days, ease, lapses, due, made) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET days = excluded.days, ease = excluded.ease, lapses = excluded.lapses, due = excluded.due",
            params![id, card.front, card.back, fresh.days, fresh.ease, fresh.lapses, due, now],
        )?;
        tx.commit()?;
        Ok(due)
    })
}

pub(crate) fn due(chats_dir: &Path, now: i64) -> Result<Vec<Card>> {
    crate::db::try_for_chats(chats_dir)?.with(|db| {
        db.prepare("SELECT front, back FROM felix_cards WHERE due <= ?1 ORDER BY due, made")?
            .query_map([now], |r| {
                Ok(Card {
                    front: r.get(0)?,
                    back: r.get(1)?,
                })
            })?
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_message_about_flashcards_gets_the_flashcard_rule() {
        for asked in [
            "Make me flashcards from this note",
            "flash cards on the Krebs cycle please",
            "Review my due cards",
            "which cards are due?",
        ] {
            assert!(asked_for(asked), "{asked}");
        }
        for not in [
            "Quiz me on heaps",
            "Summarise this transcript",
            "Review my essay",
            "a deck of cards",
        ] {
            assert!(!asked_for(not), "{not}");
        }
        assert!(ASKED.contains("```flashcards\ndue\n```"));
    }

    #[test]
    fn a_better_grade_never_comes_back_sooner_and_again_is_ten_minutes() {
        let mut was = Schedule::default();
        for _ in 0..6 {
            let [again, hard, good, easy] =
                [Grade::Again, Grade::Hard, Grade::Good, Grade::Easy].map(|g| next(was, g));
            assert!((again.days - AGAIN_DAYS).abs() < 1e-9);
            assert!(again.days < hard.days && hard.days < good.days && good.days < easy.days);
            assert!(good.days > was.days);
            assert_eq!(again.lapses, was.lapses + 1);
            was = good;
        }
        let new = Schedule::default();
        assert_eq!(
            [Grade::Hard, Grade::Good, Grade::Easy].map(|g| next(new, g).days),
            [1.0, 2.0, 3.0]
        );
        let mut low = new;
        for _ in 0..20 {
            low = next(low, Grade::Again);
        }
        assert_eq!(low.ease, LEAST_EASE);
    }

    #[test]
    fn graded_cards_come_back_when_due_and_one_card_is_one_row() {
        let dir = tempfile::tempdir().unwrap();
        let chats = dir.path();
        let card = Card {
            front: "What does BFS use?".into(),
            back: "A queue.".into(),
        };
        let other = Card {
            front: "What does DFS use?".into(),
            back: "A stack.".into(),
        };
        assert_eq!(
            grade(chats, &card, Grade::Good, 1_000).unwrap(),
            1_000 + 2 * 86_400
        );
        assert_eq!(grade(chats, &other, Grade::Again, 1_000).unwrap(), 1_600);
        assert_eq!(due(chats, 1_599).unwrap(), Vec::<Card>::new());
        assert_eq!(due(chats, 1_600).unwrap(), vec![other.clone()]);
        assert_eq!(
            due(chats, 1_000 + 2 * 86_400).unwrap(),
            vec![other.clone(), card.clone()]
        );
        let later = grade(chats, &card, Grade::Good, 1_000 + 2 * 86_400).unwrap();
        assert_eq!(later, 1_000 + 2 * 86_400 + 5 * 86_400);
        assert_eq!(due(chats, later - 1).unwrap(), vec![other]);
    }
}

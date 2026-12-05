use std::path::Path;

use anyhow::Result;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;

pub(crate) const MEMORY_READ_CHARS: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Line {
    pub(crate) id: i64,
    pub(crate) line: String,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Put {
    Done(Line),
    Empty,
    Twice,
    Gone,
}

const PRIVATE_STEMS: &[&str] = &[
    "health",
    "diagnos",
    "disease",
    "illness",
    "disabilit",
    "depress",
    "anxiety",
    "cancer",
    "diabet",
    "adhd",
    "autis",
    "pregnan",
    "allerg",
    "religio",
    "church",
    "mosque",
    "synagogue",
    "christian",
    "muslim",
    "jewish",
    "hindu",
    "buddhis",
    "atheis",
    "politic",
    "democrat",
    "republican",
    "election",
    "financ",
    "salary",
    "income",
    "mortgage",
    "savings",
    "paycheck",
    "wealth",
    "gay",
    "lesbian",
    "bisexual",
    "queer",
    "transgender",
    "sexual",
    "porn",
    "ethnic",
    "immigra",
    "citizenship",
    "criminal",
    "convict",
];

const PRIVATE_WORDS: &[&str] = &[
    "sick",
    "mental",
    "doctor",
    "therapy",
    "therapist",
    "medication",
    "medications",
    "invest",
    "investing",
    "investment",
    "investments",
    "god",
    "faith",
    "pray",
    "temple",
    "party",
    "vote",
    "voting",
    "money",
    "debt",
    "loan",
    "bank",
    "credit",
    "tax",
    "taxes",
    "rent",
    "poor",
    "rich",
    "sex",
    "race",
    "racial",
    "visa",
    "arrest",
    "arrested",
    "ill",
    "pill",
    "pills",
    "meds",
];

pub(crate) fn private(line: &str) -> bool {
    line.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .any(|word| {
            PRIVATE_WORDS.contains(&word) || PRIVATE_STEMS.iter().any(|stem| word.starts_with(stem))
        })
}

fn same(line: &str) -> String {
    line.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

pub(crate) fn list(chats_dir: &Path) -> Result<Vec<Line>> {
    crate::db::try_for_chats(chats_dir)?.with(|db| {
        db.prepare("SELECT id, line FROM felix_memory ORDER BY id")?
            .query_map([], |r| {
                Ok(Line {
                    id: r.get(0)?,
                    line: r.get(1)?,
                })
            })?
            .collect()
    })
}

pub(crate) fn has(chats_dir: &Path, text: &str) -> Result<bool> {
    let wanted = same(text);
    Ok(list(chats_dir)?.iter().any(|l| same(&l.line) == wanted))
}

pub(crate) fn add(chats_dir: &Path, text: &str) -> Result<Put> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(Put::Empty);
    }
    let wanted = same(text);
    crate::db::try_for_chats(chats_dir)?.with(|db| {
        let tx = db.transaction()?;
        let lines = tx
            .prepare("SELECT line FROM felix_memory")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if lines.iter().any(|line| same(line) == wanted) {
            return Ok(Put::Twice);
        }
        tx.execute(
            "INSERT INTO felix_memory(line, made) VALUES (?1, ?2)",
            params![text, chrono::Utc::now().timestamp()],
        )?;
        let id = tx.last_insert_rowid();
        tx.commit()?;
        Ok(Put::Done(Line {
            id,
            line: text.into(),
        }))
    })
}

pub(crate) fn edit(chats_dir: &Path, id: i64, text: &str) -> Result<Put> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(Put::Empty);
    }
    let wanted = same(text);
    crate::db::try_for_chats(chats_dir)?.with(|db| {
        let tx = db.transaction()?;
        if tx
            .query_row("SELECT 1 FROM felix_memory WHERE id = ?1", [id], |_| Ok(()))
            .optional()?
            .is_none()
        {
            return Ok(Put::Gone);
        }
        let lines = tx
            .prepare("SELECT line FROM felix_memory WHERE id != ?1")?
            .query_map([id], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if lines.iter().any(|line| same(line) == wanted) {
            return Ok(Put::Twice);
        }
        tx.execute(
            "UPDATE felix_memory SET line = ?1 WHERE id = ?2",
            params![text, id],
        )?;
        tx.commit()?;
        Ok(Put::Done(Line {
            id,
            line: text.into(),
        }))
    })
}

pub(crate) fn remove(chats_dir: &Path, id: i64) -> Result<bool> {
    Ok(crate::db::try_for_chats(chats_dir)?
        .with(|db| db.execute("DELETE FROM felix_memory WHERE id = ?1", [id]))?
        > 0)
}

pub(crate) fn forget(chats_dir: &Path, id: i64, line: &str) -> Result<bool> {
    Ok(crate::db::try_for_chats(chats_dir)?.with(|db| {
        db.execute(
            "DELETE FROM felix_memory WHERE id = ?1 AND line = ?2",
            params![id, line],
        )
    })? > 0)
}

pub(crate) fn hash(lines: &[Line]) -> u64 {
    crate::warm::hash_of(&lines.iter().map(|l| &l.line).collect::<Vec<_>>())
}

pub(crate) fn prompt_block(lines: &[Line]) -> String {
    let mut block = String::new();
    let mut used = 0;
    for (taken, line) in lines.iter().enumerate() {
        let row = format!("- {}\n", line.line.replace(['\n', '\r'], " "));
        let room = MEMORY_READ_CHARS.saturating_sub(used);
        used += row.chars().count();
        if used > MEMORY_READ_CHARS {
            let mut left = lines.len() - taken;
            if room > 3 {
                let part: String = row.chars().take(room - 2).collect();
                block.push_str(&format!("{}…\n", part.trim_end()));
                left -= 1;
            }
            if left > 0 {
                block.push_str(&format!("({left} more not shown here.)\n"));
            }
            break;
        }
        block.push_str(&row);
    }
    block
}

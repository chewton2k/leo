pub(crate) const CONDENSED: [&str; 4] = [
    "search_notes",
    "connected_notes",
    "list_boards",
    "list_trash",
];

pub(crate) fn condense(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut held: Option<(&str, usize)> = None;
    let mut blank = false;
    let flush = |out: &mut String, held: &mut Option<(&str, usize)>| {
        let Some((line, times)) = held.take() else {
            return;
        };
        let folded = format!("{line} (×{times})");
        let fold = times > 1 && folded.chars().count() < (line.chars().count() + 1) * times - 1;
        let lines = if fold {
            vec![folded.as_str()]
        } else {
            vec![line; times]
        };
        for line in lines {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(line);
        }
    };
    for raw in text.lines() {
        let line = raw.trim_end();
        if line.is_empty() {
            blank = true;
            continue;
        }
        if blank {
            flush(&mut out, &mut held);
            if !out.is_empty() {
                out.push('\n');
            }
            blank = false;
        }
        match held.as_mut() {
            Some((same, times)) if *same == line => *times += 1,
            _ => {
                flush(&mut out, &mut held);
                held = Some((line, 1));
            }
        }
    }
    flush(&mut out, &mut held);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_trailing_spaces_go_and_text_inside_a_line_stays_exact() {
        assert_eq!(
            condense("  [n1] \"A  B\" in cs:   text   "),
            "  [n1] \"A  B\" in cs:   text"
        );
        assert_eq!(condense("\tx\t\ty\t"), "\tx\t\ty");
    }

    #[test]
    fn blank_runs_become_one_blank_line() {
        assert_eq!(condense("a\n\n\n\nb\n\n"), "a\n\nb");
        assert_eq!(condense("\n\na"), "a");
    }

    #[test]
    fn repeated_lines_are_counted_only_when_that_is_shorter() {
        let long = "a line long enough to fold";
        assert_eq!(
            condense(&format!("{long}\n{long}\n{long}\ny")),
            format!("{long} (×3)\ny")
        );
        assert_eq!(condense("ab\nab"), "ab\nab");
        for text in ["ab\nab", "x\nx\nx", "q\n\n\nq"] {
            assert!(
                condense(text).chars().count() <= text.chars().count(),
                "{text:?}"
            );
        }
    }

    #[test]
    fn condensing_twice_changes_nothing_more() {
        for text in ["", "a", "a  b\n\n\nc\nc", "  x\n  x\n\ty  z  "] {
            let once = condense(text);
            assert_eq!(condense(&once), once, "{text:?}");
        }
        assert_eq!(condense(""), "");
    }

    #[test]
    fn only_listings_leo_writes_itself_are_condensed() {
        for name in CONDENSED {
            assert!(crate::tools::spec_of(name).is_some(), "{name}");
        }
        for exact in [
            "open_note",
            "read_document",
            "read_transcript",
            "open_board",
            "list_schedule",
            "search_chats",
            "run_script",
        ] {
            assert!(!CONDENSED.contains(&exact), "{exact}");
        }
    }
}

pub(crate) const CONDENSED: [&str; 4] = [
    "search_notes",
    "connected_notes",
    "list_boards",
    "list_trash",
];

pub(crate) fn condense(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut held: Option<(String, usize)> = None;
    let mut blank = false;
    let flush = |out: &mut String, held: &mut Option<(String, usize)>| {
        if let Some((line, times)) = held.take() {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&line);
            if times > 1 {
                out.push_str(&format!(" (×{times})"));
            }
        }
    };
    for raw in text.lines() {
        let line = squeezed(raw);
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

fn squeezed(line: &str) -> String {
    let body = line.trim_start();
    let mut out = line[..line.len() - body.len()].to_string();
    let mut space = false;
    for c in body.trim_end().chars() {
        if c == ' ' || c == '\t' {
            space = true;
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spaces_inside_a_line_and_at_its_end_shrink_but_indentation_stays() {
        assert_eq!(
            condense("  [n1] \"A\"  in  cs:   text   "),
            "  [n1] \"A\" in cs: text"
        );
        assert_eq!(condense("\tx\t\ty"), "\tx y");
    }

    #[test]
    fn blank_runs_become_one_blank_line() {
        assert_eq!(condense("a\n\n\n\nb\n\n"), "a\n\nb");
        assert_eq!(condense("\n\na"), "a");
    }

    #[test]
    fn repeated_lines_are_counted() {
        assert_eq!(condense("x\nx\nx\ny\nx"), "x (×3)\ny\nx");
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

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex};

use leo_core::notes::Note;
use leo_core::store::{Changed, Store};

pub(crate) type Table = Arc<HashMap<String, Vec<usize>>>;

#[derive(Default)]
pub(crate) struct Titles(Mutex<Option<(u64, usize, Table)>>, Mutex<Links>);

#[derive(Default)]
struct Links {
    looked: u64,
    from: HashMap<String, Vec<String>>,
    to: HashMap<String, BTreeSet<String>>,
}

impl Links {
    fn put(&mut self, id: &str, targets: Vec<String>) {
        for title in self.from.remove(id).unwrap_or_default() {
            if let Some(ids) = self.to.get_mut(&title) {
                ids.remove(id);
                if ids.is_empty() {
                    self.to.remove(&title);
                }
            }
        }
        for title in &targets {
            self.to
                .entry(title.clone())
                .or_default()
                .insert(id.to_string());
        }
        if !targets.is_empty() {
            self.from.insert(id.to_string(), targets);
        }
    }
}

pub(crate) fn linked_titles(body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        let title = inner.split(['|', '#']).next().unwrap_or("").trim();
        if !title.is_empty() && !inner.contains('\n') {
            out.push(title.to_lowercase());
        }
        rest = &after[end + 2..];
    }
    out
}

impl Titles {
    pub(crate) fn of(&self, store: &Store) -> Table {
        let mut kept = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((fingerprint, count, table)) = kept.as_ref() {
            if *fingerprint == store.fingerprint() && *count == store.notes.len() {
                return Arc::clone(table);
            }
        }
        let table = Arc::new(table_of(store));
        *kept = Some((store.fingerprint(), store.notes.len(), Arc::clone(&table)));
        table
    }

    fn rebuilt(&self, store: &Store) -> Table {
        let table = Arc::new(table_of(store));
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) =
            Some((store.fingerprint(), store.notes.len(), Arc::clone(&table)));
        table
    }

    pub(crate) fn exact<'a>(&self, store: &'a Store, title: &str) -> Option<&'a Note> {
        let lower = title.to_lowercase();
        exact_in(store, &self.of(store), &lower)
            .unwrap_or_else(|| exact_in(store, &self.rebuilt(store), &lower).flatten())
    }

    pub(crate) fn linking<'a>(&self, store: &'a Store, title: &str) -> Vec<&'a Note> {
        let mut links = self.1.lock().unwrap_or_else(|e| e.into_inner());
        let (now, changed) = store.changes_since(links.looked);
        match changed {
            Changed::Everything => {
                *links = Links::default();
                for note in &store.notes {
                    links.put(&note.id, linked_titles(&note.body));
                }
            }
            Changed::Ids(ids) if !ids.is_empty() => {
                let mut gone: HashSet<&str> = ids.iter().map(String::as_str).collect();
                for note in &store.notes {
                    if gone.remove(note.id.as_str()) {
                        links.put(&note.id, linked_titles(&note.body));
                    }
                }
                for id in gone {
                    links.put(id, Vec::new());
                }
            }
            Changed::Ids(_) => {}
        }
        links.looked = now;
        let Some(ids) = links.to.get(&title.to_lowercase()) else {
            return Vec::new();
        };
        let mut found: Vec<&Note> = store.notes.iter().filter(|n| ids.contains(&n.id)).collect();
        found.sort_by_cached_key(|n| (n.title.to_lowercase(), n.id.clone()));
        found
    }
}

fn table_of(store: &Store) -> HashMap<String, Vec<usize>> {
    let mut table: HashMap<String, Vec<usize>> = HashMap::with_capacity(store.notes.len());
    for (i, note) in store.notes.iter().enumerate() {
        table.entry(note.title.to_lowercase()).or_default().push(i);
    }
    table
}

fn at<'a>(store: &'a Store, i: usize, lower: &str) -> Option<&'a Note> {
    store
        .notes
        .get(i)
        .filter(|note| note.title.to_lowercase() == lower)
}

pub(crate) fn exact_in<'a>(
    store: &'a Store,
    table: &HashMap<String, Vec<usize>>,
    lower: &str,
) -> Option<Option<&'a Note>> {
    match table.get(lower).and_then(|places| places.first()) {
        None => Some(None),
        Some(&i) => at(store, i, lower).map(Some),
    }
}

pub(crate) fn containing<'a>(
    store: &'a Store,
    table: &HashMap<String, Vec<usize>>,
    lower: &str,
) -> Option<Vec<&'a Note>> {
    let mut found: Vec<(usize, &str)> = table
        .iter()
        .filter(|(title, _)| title.contains(lower))
        .flat_map(|(title, places)| places.iter().map(move |&i| (i, title.as_str())))
        .collect();
    found.sort_unstable_by_key(|(i, _)| *i);
    found
        .into_iter()
        .map(|(i, title)| at(store, i, title))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_renamed_note_is_found_by_its_new_title_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::load_from(&dir.path().join("notes")).unwrap();
        let id = store.create_note("Graphs", "", "").unwrap().id.clone();
        store.create_note("Trees", "", "").unwrap();
        store.save().unwrap();
        let titles = Titles::default();
        assert_eq!(titles.exact(&store, "graphs").unwrap().id, id);
        store.find_note_mut(&id).unwrap().title = "Networks".into();
        store.save().unwrap();
        assert!(titles.exact(&store, "Graphs").is_none());
        assert_eq!(titles.exact(&store, "NETWORKS").unwrap().id, id);
    }

    #[test]
    fn two_notes_with_one_title_give_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::load_from(&dir.path().join("notes")).unwrap();
        store.create_note("Week one", "a", "A").unwrap();
        store.create_note("week ONE", "b", "B").unwrap();
        store.save().unwrap();
        let scanned = store
            .notes
            .iter()
            .find(|n| n.title.to_lowercase() == "week one")
            .unwrap()
            .id
            .clone();
        assert_eq!(
            Titles::default().exact(&store, "Week One").unwrap().id,
            scanned
        );
    }

    #[test]
    fn linking_notes_follow_edits_renames_and_deletes() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::load_from(&dir.path().join("notes")).unwrap();
        store.create_note("Heaps", "", "").unwrap();
        let b = store
            .create_note("Bins", "See [[heaps]].", "")
            .unwrap()
            .id
            .clone();
        let c = store
            .create_note("Cups", "[[Heaps#top|the heap]] and [[Heaps]]", "x")
            .unwrap()
            .id
            .clone();
        store
            .create_note("Dots", "[[Heap]] [[Heaps\nno]]", "")
            .unwrap();
        store.save().unwrap();
        let titles = Titles::default();
        let ids = |found: Vec<&Note>| found.into_iter().map(|n| n.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(titles.linking(&store, "Heaps")), [b.clone(), c.clone()]);
        store.find_note_mut(&b).unwrap().body = "No link now.".into();
        store.save().unwrap();
        assert_eq!(
            ids(titles.linking(&store, "HEAPS")),
            std::slice::from_ref(&c)
        );
        store.find_note_mut(&c).unwrap().title = "Aces".into();
        store.save().unwrap();
        assert_eq!(
            ids(titles.linking(&store, "heaps")),
            std::slice::from_ref(&c)
        );
        store.delete_notes(std::slice::from_ref(&c));
        store.save().unwrap();
        assert!(titles.linking(&store, "Heaps").is_empty());
        assert_eq!(
            ids(Titles::default().linking(&store, "Heaps")),
            Vec::<String>::new()
        );
    }

    #[test]
    fn a_table_out_of_step_with_the_notes_is_never_believed() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::load_from(&dir.path().join("notes")).unwrap();
        let id = store.create_note("Old", "", "").unwrap().id.clone();
        store.save().unwrap();
        let titles = Titles::default();
        let table = titles.of(&store);
        store.find_note_mut(&id).unwrap().title = "New".into();
        assert!(exact_in(&store, &table, "old").is_none());
        assert!(containing(&store, &table, "ol").is_none());
        assert!(titles.exact(&store, "old").is_none());
    }
}

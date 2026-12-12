//! `oculus grep`.

use crate::*;

impl Ctx {
    /// Pattern search across both halves of the library.
    ///
    /// Scans in path order and stops at the limit, so PDF text and markdown
    /// interleave instead of one half crowding out the other. With `-l` the
    /// limit counts files, as grep's does. A cut-short list always says so:
    /// a caller reads a silent one as everything there is.
    pub(crate) fn grep(&self, args: &GrepArgs) -> Result<(), String> {
        let pool = self.db().ok_or("the library index lives in the database")?;
        let ids = self.subject_ids(&pool, &args.subject)?;
        let files = files_within(
            self.library_files(&pool, &ids)?,
            &self.data_dir,
            &args.within,
        )?;
        let files = filter_categories(files, &args.category)?;
        if !args.within.is_empty() {
            if let Some(note) = unparsed_note(&files) {
                // With nothing else to scan, "no matches" would be a lie.
                if files.iter().all(unparsed) {
                    return Err(note);
                }
                eprintln!("{note}");
            }
        }
        let pages = self.page_text(&pool, &ids)?;
        let re = build_regex(&args.pattern, args.fixed, args.case_sensitive)?;
        let limit = args.limit.max(1);

        #[derive(Serialize)]
        struct Match {
            subject: String,
            path: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            page_no: Option<i64>,
            #[serde(skip_serializing_if = "Option::is_none")]
            line_no: Option<usize>,
            line: String,
        }

        let mut hits: Vec<Match> = Vec::new();
        let mut truncated = false;

        'files: for f in &files {
            // PDF markdown lives in pages; other text lives on disk. Feed
            // both through the same limit and matching rules in file order.
            let disk = if pages.contains_key(&f.id) || !is_text_file(&f.relative_path) {
                None
            } else {
                std::fs::read_to_string(self.data_dir.join(&f.relative_path)).ok()
            };
            let chunks = pages
                .get(&f.id)
                .into_iter()
                .flatten()
                .map(|(page, text)| (Some(*page), text.as_str()))
                .chain(disk.as_deref().map(|text| (None, text)));
            for (page_no, text) in chunks {
                for (i, line) in text.lines().enumerate() {
                    if !re.is_match(line) {
                        continue;
                    }
                    if hits.len() >= limit {
                        truncated = true;
                        break 'files;
                    }
                    hits.push(Match {
                        subject: f.code.clone(),
                        path: f.relative_path.clone(),
                        page_no,
                        line_no: page_no.is_none().then_some(i + 1),
                        line: line.trim().to_string(),
                    });
                    if args.files_with_matches {
                        continue 'files;
                    }
                }
            }
        }

        let unit = if args.files_with_matches {
            "files"
        } else {
            "matches"
        };
        let stopped = format!("stopped at {limit} {unit} — raise it with -n");
        // `-l` and `--json` keep stdout a bare list, so their notes go to stderr.
        if truncated && (self.json || args.files_with_matches) {
            eprintln!("{stopped}");
        }

        if args.files_with_matches {
            if self.json {
                let paths: Vec<&str> = hits.iter().map(|h| h.path.as_str()).collect();
                return self.emit(&paths);
            }
            if hits.is_empty() {
                eprintln!("no matches");
            }
            for h in &hits {
                println!("{}", h.path);
            }
            return Ok(());
        }

        if self.json {
            return self.emit(&hits);
        }
        if hits.is_empty() {
            println!("{}", paint("no matches", DIM));
            return Ok(());
        }
        for h in &hits {
            let at = match (h.page_no, h.line_no) {
                (Some(p), _) => format!("p{p}"),
                (_, Some(l)) => format!("L{l}"),
                _ => String::new(),
            };
            println!(
                "{}{} {}",
                h.path,
                paint(&format!(":{at}:"), DIM),
                truncate(&h.line, 140)
            );
        }
        if truncated {
            println!();
            println!("{}", paint(&stopped, DIM));
        }
        Ok(())
    }
}

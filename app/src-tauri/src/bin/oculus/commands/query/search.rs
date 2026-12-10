//! `oculus search`.

use super::super::lecture_text::short_id;
use crate::*;
use app_lib::lectures::search::clock;
use app_lib::pages::retrieval::Ranked;

impl Ctx {
    /// Rank pages by meaning.
    ///
    /// An empty result must say why, or a caller concludes the library has no
    /// answer: an empty index names `index`, and a retired model's vectors are
    /// named as such. Both are errors, never a silent zero-hit success.
    pub(crate) fn search(&self, args: &SearchArgs) -> Result<(), String> {
        let pool = self
            .db()
            .ok_or("the retrieval index lives in the database")?;
        let subjects = self.rt.block_on(store::subjects(&pool))?;
        let ids = subject_ids(&subjects, args.subject.as_slice())?;
        // A top-level file's page has no subject; it is labelled as its row is.
        let top = (
            store::TOP_LEVEL_SUBJECT_ID,
            app_lib::library::layout::TOP_LEVEL_CODE.to_string(),
        );
        let codes: HashMap<i64, String> = subjects
            .iter()
            .map(|s| (s.id, s.code.clone()))
            .chain([top])
            .collect();

        let db_file = app_lib::library::paths::db_path(&self.data_dir);
        let stats = self
            .rt
            .block_on(app_lib::pages::retrieval::stats(&db_file))?;
        if stats.pages_embedded == 0 {
            // "Nothing searchable" and "nothing stored" both count zero but need
            // different actions.
            if stats.pages_stale > 0 {
                return Err(format!(
                    "{} page(s) are stored, but they were embedded by {} and cannot be\n       \
                     compared against a query from {}. Re-run `oculus index` to rebuild them.",
                    stats.pages_stale,
                    if stats.stale_models.is_empty() {
                        "a retired model".to_string()
                    } else {
                        stats.stale_models.join(", ")
                    },
                    stats.model.as_deref().unwrap_or("the current model"),
                ));
            }
            return Err(
                "nothing is indexed yet, so there is nothing to rank.\n       \
                 Run `oculus index` over PDFs already on record, or `oculus run -s` to scrape."
                    .to_string(),
            );
        }

        // Resolved before the query is embedded, so a mistyped path costs nothing.
        let file_ids = if args.within.is_empty() {
            Vec::new()
        } else {
            let files = files_within(
                self.library_files(&pool, &ids)?,
                &self.data_dir,
                &args.within,
            )?;
            for note in [unparsed_note(&files), unranked_note(&files)]
                .into_iter()
                .flatten()
            {
                eprintln!("{note}");
            }
            files.iter().map(|f| f.id).collect()
        };

        let hits = self.rt.block_on(app_lib::pages::retrieval::search_in(
            &db_file,
            args.query.clone(),
            args.limit,
            &ids,
            &file_ids,
        ))?;
        if hits.is_empty() && !file_ids.is_empty() {
            return Err(
                "none of the files --in names has pages to rank. `search` covers parsed and\n       \
                 embedded PDF and Office pages; use `oculus grep --in` for other files."
                    .to_string(),
            );
        }

        // Tagged as the ranking is: a page, or a lecture moment in lecture
        // time with the reference a reply cites it by.
        #[derive(Serialize)]
        #[serde(tag = "kind", rename_all = "snake_case")]
        enum Hit {
            Page {
                score: f32,
                subject: String,
                path: String,
                filename: String,
                page_no: i64,
                markdown: String,
            },
            Moment {
                score: f32,
                subject: String,
                lecture: String,
                date: String,
                /// The lecture's start as stored (ISO), as `lecture search` gives it.
                at: String,
                title: String,
                from: u32,
                to: u32,
                reference: Option<String>,
            },
        }
        let subject = |id: i64| codes.get(&id).cloned().unwrap_or_default();
        let hits: Vec<Hit> = hits
            .into_iter()
            .map(|h| match h {
                Ranked::Page(p) => Hit::Page {
                    score: p.score,
                    subject: subject(p.subject_id),
                    path: p.relative_path,
                    filename: p.filename,
                    page_no: p.page_no,
                    markdown: p.markdown,
                },
                Ranked::Moment(m) => Hit::Moment {
                    score: m.score,
                    subject: subject(m.subject_id),
                    reference: m
                        .folder
                        .map(|f| format!("{f}#t={}-{}", m.start_seconds, m.end_seconds)),
                    lecture: m.lecture_id,
                    date: m.date.get(..10).unwrap_or(&m.date).to_string(),
                    at: m.date,
                    title: m.title,
                    from: m.start_seconds,
                    to: m.end_seconds,
                },
            })
            .collect();

        if self.json {
            return self.emit(&hits);
        }
        if hits.is_empty() {
            println!("{}", paint("no matching pages", DIM));
            return Ok(());
        }
        for h in &hits {
            match h {
                Hit::Page {
                    score,
                    subject,
                    path,
                    page_no,
                    markdown,
                    ..
                } => {
                    // Subject plus in-course path: a filename is not unique across courses.
                    let short = app_lib::library::layout::within_course(path);
                    println!(
                        "{} {} {} {}",
                        paint(&format!("{score:.3}"), BOLD),
                        paint(&format!("{:<20}", truncate(subject, 20)), DIM),
                        truncate(short, 44),
                        paint(&format!("p{page_no}"), DIM)
                    );
                    if args.full {
                        println!("{markdown}\n");
                    } else {
                        println!("      {}", snippet(markdown, 96));
                    }
                }
                Hit::Moment {
                    score,
                    subject,
                    lecture,
                    date,
                    title,
                    from,
                    to,
                    reference,
                    ..
                } => {
                    println!(
                        "{} {} {} {}",
                        paint(&format!("{score:.3}"), BOLD),
                        paint(&format!("{:<20}", truncate(subject, 20)), DIM),
                        truncate(&format!("{date} {title}"), 44),
                        paint(&format!("{}-{}", clock(*from), clock(*to)), DIM)
                    );
                    println!(
                        "      {}",
                        paint(
                            &format!(
                                "lecture {} · {}",
                                short_id(lecture),
                                reference.as_deref().unwrap_or("")
                            ),
                            DIM
                        )
                    );
                }
            }
        }
        if !args.full {
            if let Some(Hit::Page { path, page_no, .. }) =
                hits.iter().find(|h| matches!(h, Hit::Page { .. }))
            {
                println!();
                println!(
                    "{} oculus read {} --pages {}",
                    paint("read one:", DIM),
                    shell_quote(path),
                    page_no
                );
            }
            if let Some(Hit::Moment {
                lecture, from, to, ..
            }) = hits.iter().find(|h| matches!(h, Hit::Moment { .. }))
            {
                println!(
                    "{} oculus lecture read {} --from {} --to {}",
                    paint("hear one:", DIM),
                    short_id(lecture),
                    clock(*from),
                    clock(*to)
                );
            }
        }
        Ok(())
    }
}

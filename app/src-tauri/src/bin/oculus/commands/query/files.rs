//! `oculus files`.

use crate::*;

impl Ctx {
    pub(crate) fn files(&self, args: &FilesArgs) -> Result<(), String> {
        let pool = self.db().ok_or("the library index lives in the database")?;
        let ids = self.subject_ids(&pool, &args.codes)?;

        let needle = args.r#match.as_ref().map(|m| m.to_lowercase());
        let all = filter_categories(self.library_files(&pool, &ids)?, &args.category)?;
        let mut rows: Vec<&LibFile> = all
            .iter()
            .filter(|f| {
                args.r#type
                    .as_ref()
                    .is_none_or(|t| f.file_type.eq_ignore_ascii_case(t))
                    && needle
                        .as_ref()
                        .is_none_or(|n| f.relative_path.to_lowercase().contains(n))
                    && (!args.indexed || f.indexed_pages > 0)
            })
            .collect();
        // Said on stderr, so `--json` stays a bare list; a silent cut reads as
        // "nothing else is there".
        let found = rows.len();
        rows.truncate(args.limit.max(1));
        if rows.len() < found {
            eprintln!(
                "listed {} of {found} files — raise it with -n, or narrow with -t, -c or -m",
                rows.len()
            );
        }

        if self.json {
            return self.emit(&rows);
        }

        if rows.is_empty() {
            println!("{}", paint("no matching files", DIM));
            return Ok(());
        }
        let mut current = "";
        for f in &rows {
            if f.code != current {
                current = &f.code;
                println!("{}", paint(current, BOLD));
            }
            let indexed = if f.indexed_pages > 0 {
                format!("{}p", f.indexed_pages)
            } else {
                "-".to_string()
            };
            // The whole path: `read`, attachments and citations take it as is.
            println!(
                "  {} {} {} {}",
                paint(&format!("{:<5}", truncate(&f.file_type, 5)), DIM),
                paint(&format!("{indexed:>5}"), DIM),
                paint(
                    &format!("{:>9}", human_bytes(f.size_bytes.unwrap_or(0) as u64)),
                    DIM
                ),
                f.relative_path
            );
        }
        Ok(())
    }
}

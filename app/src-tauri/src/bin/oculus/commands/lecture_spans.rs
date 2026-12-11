//! `oculus lecture spans`: cut a lecture at its slide changes (local) and,
//! with `--embed`, embed the frames (billed). The work is
//! `lectures::spans`, which the app's index run embeds through too.

use crate::*;
use app_lib::embed::estimate::image_files_cost;
use app_lib::embed::{EMBED_DIM, EMBED_MODEL};

impl Ctx {
    pub(crate) fn lecture_spans(&self, args: &LectureSpansArgs) -> Result<(), String> {
        let pool = self.db().ok_or("lectures live in the database")?;
        let (id, title, ..) = self.one_lecture(&pool, &args.id)?;

        let existing = self.rt.block_on(store::span_count(&pool, &id))?;
        if existing == 0 || args.recut {
            // No resource dir here: the dev copy in src-tauri/binaries, or the system's.
            let ffmpeg = app_lib::sources::echo360::find_ffmpeg(None)
                .ok_or("no ffmpeg found — install it, or run `bun run ffmpeg`")?;
            let quiet = self.json;
            let cut = app_lib::lectures::spans::cut(
                self.rt.handle(),
                &pool,
                &self.data_dir,
                &ffmpeg,
                &id,
                |done, total| {
                    if !quiet && (done == total || done % 10 == 0) {
                        println!("{}", paint(&format!("frame {done} / {total}"), DIM));
                    }
                },
            )?;
            if !quiet {
                println!(
                    "{}  {}  {} span(s) cut at {} changes, source {}, {} frame(s)",
                    paint(&cut.title, BOLD),
                    paint(&clock(cut.duration_seconds), DIM),
                    cut.spans,
                    cut.cut,
                    cut.source,
                    cut.frames
                );
            }
        } else if !self.json {
            println!(
                "{}  {existing} span(s) already cut — `--recut` cuts again",
                paint(&title, BOLD)
            );
        }

        // What waits, priced as the run bills it, before anything is sent.
        let pending = self.rt.block_on(store::pending_span_frames(
            &pool,
            &id,
            EMBED_MODEL,
            EMBED_DIM as i64,
        ))?;
        let frames: Vec<String> = pending.iter().map(|(_, frame)| frame.clone()).collect();
        let (pixels, usd) = image_files_cost(&self.data_dir, &frames);
        if !args.embed {
            if self.json {
                return self.emit(&serde_json::json!({
                    "lecture": id, "frames_pending": pending.len(), "pixels": pixels, "usd_before_free_grant": usd,
                }));
            }
            println!(
                "{} frame(s) to embed, {:.0}M px, about ${usd:.3} before the free grant — `--embed` sends them",
                pending.len(),
                pixels as f64 / 1e6
            );
            return Ok(());
        }

        let quiet = self.json;
        let outcome = app_lib::lectures::spans::embed(
            self.rt.handle(),
            &pool,
            &self.data_dir,
            &id,
            |done, total| {
                if !quiet {
                    println!("{}", paint(&format!("embedded {done} / {total}"), DIM));
                }
            },
        )?;
        if self.json {
            return self.emit(&outcome);
        }
        println!(
            "{} frame(s) embedded ({} {}d), about ${usd:.3} before the free grant",
            outcome.frames_embedded, outcome.model, outcome.dim
        );
        Ok(())
    }
}

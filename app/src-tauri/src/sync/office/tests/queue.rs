use super::super::convert::{convert, convert_files, in_turn};
use crate::test_support::Scratch;

/// Two documents converted at once run one after the other, each with its
/// own private profile.
#[test]
fn conversions_take_turns() {
    let dir = Scratch::new("office-queue");
    let soffice = dir.join("soffice");
    let log = dir.join("log");
    // Logs start and end, and writes a PDF for each input into `--outdir`.
    super::script(
        &soffice,
        &format!(
            r#"log='{}'
out=''; profile=''; prev=''
for a in "$@"; do
  [ "$prev" = "--outdir" ] && out="$a"
  case "$a" in -env:UserInstallation=file://*) profile="$a";; esac
  prev="$a"
done
[ -n "$profile" ] || exit 3
echo start >> "$log"
sleep 0.3
echo end >> "$log"
for a in "$@"; do
  case "$a" in *.docx) b=$(basename "$a" .docx); printf '%%PDF-fake' > "$out/$b.pdf";; esac
done"#,
            log.display()
        ),
    );
    std::thread::scope(|scope| {
        let runs: Vec<_> = (0..2)
            .map(|_| scope.spawn(|| in_turn(|| convert(&soffice, b"docx bytes", "docx"))))
            .collect();
        for run in runs {
            assert_eq!(run.join().unwrap().unwrap(), b"%PDF-fake");
        }
    });
    assert_eq!(
        std::fs::read_to_string(&log).unwrap(),
        "start\nend\nstart\nend\n"
    );
}

#[test]
fn a_converter_that_makes_no_pdf_says_so() {
    let dir = Scratch::new("office-no-pdf");
    let soffice = dir.join("soffice");
    super::script(&soffice, "exit 0");
    let error = in_turn(|| convert(&soffice, b"x", "odt")).unwrap_err();
    assert!(error.starts_with("no PDF produced"), "{error}");
    super::script(&soffice, "exit 2");
    let error = in_turn(|| convert(&soffice, b"x", "odt")).unwrap_err();
    assert!(error.starts_with("soffice exited with"), "{error}");
}

/// A stand-in `soffice` that converts by copying, prefixed `%PDF-`, logs
/// each run's inputs, and makes no PDF for a file that reads `bad`.
fn copying_soffice(path: &std::path::Path, log: &std::path::Path) {
    super::script(
        path,
        &format!(
            r#"out=''; prev=''
for a in "$@"; do [ "$prev" = "--outdir" ] && out="$a"; prev="$a"; done
echo "$#" >> '{}'
for a in "$@"; do
  case "$a" in
    *.docx|*.pptx)
      [ "$(cat "$a")" = bad ] && continue
      b=$(basename "$a"); {{ printf '%%PDF-'; cat "$a"; }} > "$out/${{b%.*}}.pdf";;
  esac
done"#,
            log.display()
        ),
    );
}

/// One run converts every input; same-named originals from two folders each
/// get their own PDF, and an input left without one fails alone.
#[test]
fn a_batch_converts_each_input_in_one_run() {
    let dir = Scratch::new("office-batch");
    let soffice = dir.join("soffice");
    let log = dir.join("log");
    copying_soffice(&soffice, &log);
    let a = dir.join("A/notes.docx");
    let b = dir.join("B/notes.docx");
    let bad = dir.join("C/broken.pptx");
    let deck = dir.join("C/deck.pptx");
    crate::test_support::write_creating(&a, "from A");
    crate::test_support::write_creating(&b, "from B");
    crate::test_support::write_creating(&bad, "bad");
    crate::test_support::write_creating(&deck, "slides");
    let missing = dir.join("gone.docx");

    let results = in_turn(|| {
        convert_files(
            &soffice,
            &[
                (a.as_path(), "docx"),
                (bad.as_path(), "pptx"),
                (missing.as_path(), "docx"),
                (b.as_path(), "docx"),
                (deck.as_path(), "pptx"),
            ],
        )
    });
    assert_eq!(results[0].as_deref(), Ok(&b"%PDF-from A"[..]));
    assert!(results[1]
        .as_ref()
        .unwrap_err()
        .starts_with("no PDF produced"));
    assert!(results[2]
        .as_ref()
        .unwrap_err()
        .starts_with("read original"));
    assert_eq!(results[3].as_deref(), Ok(&b"%PDF-from B"[..]));
    assert_eq!(results[4].as_deref(), Ok(&b"%PDF-slides"[..]));
    // One run: the profile, --headless, --norestore, --convert-to pdf,
    // --outdir <dir> and the four inputs that could be copied in.
    assert_eq!(std::fs::read_to_string(&log).unwrap(), "11\n");
    // Nothing is written beside the originals.
    assert!(!dir.join("A/notes.pdf").exists());
}

/// A run that fails leaves every input without a result, even one whose PDF
/// was written, so the caller converts each again alone.
#[test]
fn a_failed_batch_run_fails_every_input() {
    let dir = Scratch::new("office-batch-fail");
    let soffice = dir.join("soffice");
    super::script(
        &soffice,
        r#"out=''; prev=''
for a in "$@"; do [ "$prev" = "--outdir" ] && out="$a"; prev="$a"; done
printf '%PDF-partial' > "$out/0.pdf"
exit 9"#,
    );
    let a = dir.join("a.docx");
    let b = dir.join("b.docx");
    crate::test_support::write_creating(&a, "a");
    crate::test_support::write_creating(&b, "b");
    let results =
        in_turn(|| convert_files(&soffice, &[(a.as_path(), "docx"), (b.as_path(), "docx")]));
    for result in results {
        assert!(result.unwrap_err().starts_with("soffice exited with"));
    }
}

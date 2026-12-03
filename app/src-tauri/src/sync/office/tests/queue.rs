use super::super::convert::{convert, in_turn};
use crate::test_support::Scratch;

/// Two documents converted at once run one after the other, each with its
/// own private profile.
#[test]
fn conversions_take_turns() {
    let dir = Scratch::new("office-queue");
    let soffice = dir.join("soffice");
    let log = dir.join("log");
    // Logs start and end, and writes `input.pdf` into `--outdir`.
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
printf '%%PDF-fake' > "$out/input.pdf""#,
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

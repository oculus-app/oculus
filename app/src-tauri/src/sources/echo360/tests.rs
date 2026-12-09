use super::auth::{extract_section_id, first_launch, parse_lti_form, tool_candidates, LaunchForm};
use super::ffmpeg::{compress_args, sibling_gap};
use super::intro::{
    after_download, capture_secs, intro_from_classroom, iso_duration, leftover, IntroClip,
};
use super::syllabus::{download_restricted, duration_between, second_source_hint};
use super::NO_TOOL;

#[test]
fn reads_the_section_id_out_of_a_launch_url() {
    assert_eq!(
        extract_section_id("https://echo360.net.au/section/abc-123/home").unwrap(),
        "abc-123"
    );
    assert!(extract_section_id("https://echo360.net.au/home").is_err());
    assert!(extract_section_id("https://echo360.net.au/section/").is_err());
}

#[test]
fn pulls_hidden_fields_out_of_the_lti_form() {
    let html = r#"<div><form action="https://echo360.net.au/lti" method="POST">
            <input type="hidden" name="oauth_nonce" value="abc&amp;1"/>
            <input type="hidden" name="lti_version" value="LTI-1p0"/>
            <input type="submit" value="Go"/></form></div>"#;
    let (action, fields) = parse_lti_form(html).unwrap();
    assert_eq!(action, "https://echo360.net.au/lti");
    assert_eq!(
        fields,
        vec![
            ("oauth_nonce".to_string(), "abc&1".to_string()),
            ("lti_version".to_string(), "LTI-1p0".to_string()),
        ]
    );
}

/// The first launch form, taken as it is.
fn launch_form(
    canvas: &crate::sources::canvas::Canvas,
    course_id: i64,
) -> Result<LaunchForm, String> {
    first_launch(canvas, course_id, |form| Ok(form.clone()))
}

fn keyd_serving(
    pages: &'static [(&'static str, u16, &'static str, &'static str)],
) -> (crate::test_support::Scratch, crate::test_support::FakeKeyd) {
    let dir = crate::test_support::Scratch::new("echo360-lti");
    let unimelb = crate::sources::institution::unimelb();
    crate::sources::institution::save(&dir, &unimelb).unwrap();
    let keyd = crate::test_support::FakeKeyd::start(&dir, move |header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let (_, status, location, body) = pages
            .iter()
            .find(|(p, ..)| *p == path)
            .unwrap_or_else(|| panic!("unexpected {path}"));
        let headers = if location.is_empty() {
            serde_json::json!([])
        } else {
            serde_json::json!([["location", location]])
        };
        (
            serde_json::json!({"status": status, "headers": headers}),
            body.as_bytes().to_vec(),
        )
    });
    (dir, keyd)
}

#[test]
fn the_launch_page_comes_through_keyd_and_its_redirects_are_followed_there() {
    const FORM: &str = r#"<form action="https://echo360.net.au/lti"><input type="hidden" name="a" value="1"/></form>"#;
    let (dir, keyd) = keyd_serving(&[
        ("/api/v1/courses/5/tabs", 200, "", "[]"),
        (
            "/courses/5/external_tools/701",
            302,
            "/courses/5/launch",
            "",
        ),
        ("/courses/5/launch", 200, "", FORM),
    ]);
    let canvas = crate::sources::canvas::Canvas::open(&dir);
    let (lti_url, action, fields) = launch_form(&canvas, 5).unwrap();
    assert_eq!(
        lti_url,
        "https://canvas.lms.unimelb.edu.au/courses/5/external_tools/701"
    );
    assert_eq!(action, "https://echo360.net.au/lti");
    assert_eq!(fields, vec![("a".to_string(), "1".to_string())]);
    let requests = keyd.requests();
    assert_eq!(requests.len(), 3);
    for (header, _) in &requests {
        assert_eq!(header["secret"], "canvas");
        assert_eq!(header["headers"], serde_json::json!([]));
    }
}

#[test]
fn a_tab_labelled_for_lecture_capture_comes_before_the_profiles_tool() {
    const FORM: &str = r#"<form action="https://echo360.org/lti"><input type="hidden" name="a" value="1"/></form>"#;
    let (dir, _keyd) = keyd_serving(&[
        (
            "/api/v1/courses/5/tabs",
            200,
            "",
            r#"[{"label": "Echo360", "html_url": "/courses/5/external_tools/55"}]"#,
        ),
        ("/courses/5/external_tools/55", 200, "", FORM),
    ]);
    let canvas = crate::sources::canvas::Canvas::open(&dir);
    let (lti_url, action, _) = launch_form(&canvas, 5).unwrap();
    assert!(lti_url.ends_with("/courses/5/external_tools/55"));
    assert_eq!(action, "https://echo360.org/lti");
}

#[test]
fn a_tab_that_opens_no_section_falls_back_to_the_profiles_tool() {
    const TAB: &str = r#"<form action="https://echo360.org/lti/tab"><input type="hidden" name="a" value="1"/></form>"#;
    const PROFILE: &str = r#"<form action="https://echo360.org/lti/profile"><input type="hidden" name="a" value="1"/></form>"#;
    let (dir, _keyd) = keyd_serving(&[
        (
            "/api/v1/courses/5/tabs",
            200,
            "",
            r#"[{"label": "Echo360", "html_url": "/courses/5/external_tools/55"}]"#,
        ),
        ("/courses/5/external_tools/55", 200, "", TAB),
        ("/courses/5/external_tools/701", 200, "", PROFILE),
    ]);
    let canvas = crate::sources::canvas::Canvas::open(&dir);
    let landed = |(_, action, _): &LaunchForm| match action.as_str() {
        "https://echo360.org/lti/profile" => {
            extract_section_id("https://echo360.org/section/s-1/home")
        }
        _ => extract_section_id("https://echo360.org/home"),
    };
    assert_eq!(first_launch(&canvas, 5, landed).unwrap(), "s-1");

    // When every candidate fails, every failure surfaces.
    let err = first_launch(&canvas, 5, |_: &LaunchForm| -> Result<(), String> {
        Err("no section".to_string())
    })
    .unwrap_err();
    assert_eq!(
        err,
        "/courses/5/external_tools/55: no section; /courses/5/external_tools/701: no section"
    );
}

#[test]
fn a_course_whose_pages_carry_no_form_has_no_tool() {
    let (dir, _keyd) = keyd_serving(&[
        ("/api/v1/courses/5/tabs", 200, "", "[]"),
        (
            "/courses/5/external_tools/701",
            200,
            "",
            "<html>nothing</html>",
        ),
        ("/api/v1/courses/6/tabs", 200, "", "[]"),
        ("/courses/6/external_tools/701", 404, "", "{}"),
    ]);
    let canvas = crate::sources::canvas::Canvas::open(&dir);
    assert_eq!(launch_form(&canvas, 5).unwrap_err(), NO_TOOL);
    assert_eq!(launch_form(&canvas, 6).unwrap_err(), NO_TOOL);
}

#[test]
fn a_launch_page_canvas_fails_to_serve_is_an_error_not_no_tool() {
    let (dir, _keyd) = keyd_serving(&[
        ("/api/v1/courses/7/tabs", 200, "", "[]"),
        ("/courses/7/external_tools/701", 500, "", "{}"),
    ]);
    let canvas = crate::sources::canvas::Canvas::open(&dir);
    assert_eq!(
        launch_form(&canvas, 7).unwrap_err(),
        "Canvas LTI page /courses/7/external_tools/701: HTTP 500"
    );
}

#[test]
fn candidates_are_the_tabs_labelled_for_lecture_capture() {
    let tabs = serde_json::json!([
        {"label": "Home", "html_url": "/courses/9"},
        {"label": "Lecture Recordings", "html_url": "/courses/9/external_tools/701"},
        {"label": "Echo360", "html_url": "https://canvas.foo.edu/courses/9/external_tools/55"},
        {"label": "Ed Discussion", "html_url": "/courses/9/external_tools/12"},
        {"label": "Echo360 help", "html_url": "/courses/9/pages/echo"},
    ]);
    assert_eq!(
        tool_candidates(&tabs),
        [
            "/courses/9/external_tools/701",
            "/courses/9/external_tools/55"
        ]
    );
}

fn args(cut: f64) -> Vec<String> {
    compress_args(
        std::path::Path::new("raw.mp4"),
        std::path::Path::new("source1.mp4"),
        cut,
    )
    .into_iter()
    .map(|a| a.into_string().unwrap())
    .collect()
}

#[test]
fn a_download_keeps_its_video_and_gets_mono_64k_audio() {
    assert_eq!(
        args(10.07),
        [
            "-y",
            "-ss",
            "10.070",
            "-i",
            "raw.mp4",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "64k",
            "-ac",
            "1",
            "source1.mp4"
        ]
    );
}

#[test]
fn a_whole_download_is_not_cut_but_its_audio_is_still_compressed() {
    let args = args(0.0);
    assert!(!args.iter().any(|a| a == "-ss"));
    assert_eq!(args[..3], ["-y", "-i", "raw.mp4"]);
    assert!(args.windows(2).any(|w| w == ["-b:a", "64k"]));
}

#[test]
fn a_new_source_is_cut_only_to_match_a_trimmed_older_one() {
    // Two whole downloads of one capture differ by a fraction of a second.
    assert_eq!(sibling_gap(2832.0, 2831.6), 0.0);
    assert_eq!(sibling_gap(2831.6, 2832.0), 0.0);
    // The other source lost a lead-in cut on its keyframe at 10.07 s.
    assert!((sibling_gap(2842.0, 2831.93) - 10.07).abs() < 1e-9);
}

#[test]
fn no_echo360_form_means_no_launch() {
    assert!(parse_lti_form("<form action=\"https://elsewhere\"></form>").is_none());
}

#[test]
fn durations_handle_midnight_rollover() {
    assert_eq!(
        duration_between("2026-01-01T10:00:00Z", "2026-01-01T11:30:00Z"),
        5400
    );
    assert_eq!(
        duration_between("2026-01-01T23:30:00Z", "2026-01-02T00:30:00Z"),
        3600
    );
}

#[test]
fn a_camera_stream_is_found_wherever_echo360_nests_it() {
    let with_camera = serde_json::json!({
        "medias": [{ "media": { "current": {
            "primaryFiles": [{ "s3Url": "a" }],
            "secondaryFiles": [{ "s3Url": "b" }],
        }}}]
    });
    assert_eq!(second_source_hint(&with_camera), Some(true));

    let screen_only = serde_json::json!({
        "medias": [{ "media": { "current": {
            "primaryFiles": [{ "s3Url": "a" }],
            "secondaryFiles": [],
        }}}]
    });
    assert_eq!(second_source_hint(&screen_only), Some(false));

    let no_files = serde_json::json!({ "medias": [{ "id": "abc", "isAvailable": true }] });
    assert_eq!(second_source_hint(&no_files), None);
}

#[test]
fn durations_read_every_timestamp_shape_echo360_sends() {
    assert_eq!(
        duration_between("2026-01-01T10:00:00.000Z", "2026-01-01T10:50:00.000Z"),
        3000
    );
    assert_eq!(
        duration_between("2026-01-01T10:00:00+11:00", "2026-01-01T10:50:00+11:00"),
        3000
    );
    assert_eq!(
        duration_between("2026-01-01T10:00:00", "2026-01-01T10:50:00"),
        3000
    );
}

/// A classroom page whose player config is `config`, written the way the page
/// writes it: a JSON string literal handed to the player inside a script.
pub(super) fn classroom(config: serde_json::Value) -> String {
    let literal = serde_json::to_string(&config.to_string()).unwrap();
    format!(
        "<html><head><script>window.Echo = window.Echo || {{}};</script></head><body>\n\
         <script type=\"text/javascript\">\n  Echo[\"echoPlayerV2FullApp\"]({literal});\n</script>\n\
         </body></html>"
    )
}

pub(super) fn branding(entries: serde_json::Value) -> serde_json::Value {
    serde_json::json!({
        "video": { "duration": "PT2243.047S", "title": "Lecture \"one\" </script>" },
        "playerBranding": { "name": "Player", "branding": entries },
    })
}

#[test]
fn the_classroom_page_states_the_intro_and_its_smallest_clip() {
    let html = classroom(branding(serde_json::json!([
        {
            "brandingType": "Intro",
            "duration": "PT14S",
            "baseUri": "https://media.echo.example/branding/intro",
            "variants": [
                { "fileName": "Intro-1280x720.mp4", "sizeInBytes": 363759 },
                { "fileName": "Intro-320x180.mp4", "sizeInBytes": 254409 },
                { "fileName": "poster-320x180.jpg", "sizeInBytes": 1000 },
            ],
        },
        { "brandingType": "Logo", "duration": "PT0S", "variants": [] },
    ])));
    assert_eq!(
        intro_from_classroom(&html).unwrap(),
        Some(IntroClip {
            stated_secs: 14.0,
            clip_url: Some("https://media.echo.example/branding/intro/Intro-320x180.mp4".into()),
        })
    );
}

#[test]
fn a_base_with_a_trailing_slash_joins_once() {
    let html = classroom(branding(serde_json::json!([{
        "brandingType": "Intro",
        "duration": "PT14.08S",
        "baseUri": "https://media.echo.example/b/",
        "variants": [{ "fileName": "Intro-640x360.mp4" }],
    }])));
    let clip = intro_from_classroom(&html).unwrap().unwrap();
    assert_eq!(
        clip.clip_url.as_deref(),
        Some("https://media.echo.example/b/Intro-640x360.mp4")
    );
    assert!((clip.stated_secs - 14.08).abs() < 1e-9);
}

#[test]
fn a_player_with_no_intro_has_none() {
    let logo_only = classroom(branding(serde_json::json!([
        { "brandingType": "Logo", "duration": "PT0S", "variants": [] },
    ])));
    assert_eq!(intro_from_classroom(&logo_only).unwrap(), None);
    let no_branding = classroom(serde_json::json!({ "video": { "duration": "PT60S" } }));
    assert_eq!(intro_from_classroom(&no_branding).unwrap(), None);
    let null_branding = classroom(serde_json::json!({ "playerBranding": null }));
    assert_eq!(intro_from_classroom(&null_branding).unwrap(), None);
}

#[test]
fn a_page_without_a_player_config_is_an_error_not_a_zero() {
    assert!(intro_from_classroom("<html><body>Sign in</body></html>").is_err());
    assert!(intro_from_classroom("Echo[\"echoPlayerV2FullApp\"](\"{\\\"a\\\": ").is_err());
}

#[test]
fn iso_durations_in_seconds() {
    assert_eq!(iso_duration("PT14S"), Some(14.0));
    assert_eq!(iso_duration("PT14.08S"), Some(14.08));
    assert_eq!(iso_duration("PT1M2.5S"), Some(62.5));
    assert_eq!(iso_duration("PT1H"), Some(3600.0));
    assert_eq!(iso_duration("PT2243.047S"), Some(2243.047));
    assert_eq!(iso_duration("P1DT2S"), Some(86_402.0));
    assert_eq!(iso_duration("PT0S"), Some(0.0));
    for bad in ["", "14", "P", "PT", "PT14", "P1Y", "PTXS"] {
        assert_eq!(iso_duration(bad), None, "{bad}");
    }
}

#[test]
fn capture_length_keeps_its_milliseconds() {
    let secs = capture_secs("2026-07-27T12:05:00.009", "2026-07-27T12:56:04.114").unwrap();
    assert!((secs - 3064.105).abs() < 1e-9);
    let across_midnight = capture_secs("2026-01-01T23:30:00Z", "2026-01-02T00:30:00.5Z").unwrap();
    assert!((across_midnight - 3600.5).abs() < 1e-9);
    assert_eq!(capture_secs("", "2026-07-27T12:56:04.114"), None);
    assert_eq!(
        capture_secs("2026-07-27T12:56:04", "2026-07-27T12:05:00"),
        None
    );
}

#[test]
fn the_leftover_is_the_file_past_its_capture() {
    // A whole download keeps the whole intro.
    assert!((leftover(3078.18, 3064.105) - 14.075).abs() < 1e-9);
    // An older download cut on the keyframe before 14 s keeps the rest.
    assert!((leftover(3068.18, 3064.105) - 4.075).abs() < 1e-9);
    // Cut past the intro, or rounding the other way: never below 0.
    assert_eq!(leftover(3063.9, 3064.105), 0.0);
}

#[test]
fn a_download_takes_the_stated_intro_unless_it_was_cut_to_its_sibling() {
    // Whole: the stated intro, else what the file itself shows.
    assert_eq!(
        after_download(0.0, Some(14.03), None, Some(14.08)),
        Some(14.08)
    );
    assert_eq!(after_download(0.0, Some(14.03), None, None), Some(14.03));
    // Cut to match an older source: the leftover the pair shares.
    assert_eq!(
        after_download(10.07, Some(4.2), Some(4.01), Some(14.08)),
        Some(4.01)
    );
    assert_eq!(
        after_download(10.07, Some(4.2), None, Some(14.08)),
        Some(4.2)
    );
    assert_eq!(after_download(0.0, None, None, None), None);
}

#[test]
fn a_lesson_whose_copyright_data_restricts_download_is_found_wherever_it_nests() {
    let restricted = serde_json::json!({
        "medias": [{ "id": "m1", "media": { "copyrightData": { "restrictDownload": true } } }]
    });
    assert!(download_restricted(&restricted));

    let allowed = serde_json::json!({
        "copyrightData": { "restrictDownload": false }, "medias": [{ "id": "m1" }]
    });
    assert!(!download_restricted(&allowed));
    assert!(!download_restricted(
        &serde_json::json!({ "medias": [{ "id": "m1" }] })
    ));
    assert!(!download_restricted(
        &serde_json::json!({ "copyrightData": null })
    ));

    // Fails closed: one true anywhere wins over a false found first.
    let mixed = serde_json::json!({
        "copyrightData": { "restrictDownload": false },
        "medias": [{ "id": "m1", "copyrightData": { "restrictDownload": true } }]
    });
    assert!(download_restricted(&mixed));
}

//! The app: the window, the in-app browser and device sharing, over
//! `oculus-harness` and `oculus-core`, whose modules are re-exported whole so
//! `app_lib::db` and the rest resolve for the `oculus` CLI
//! (docs/development.md#the-rust-crates).

#[macro_use(elog)]
extern crate oculus_core;

pub use oculus_harness::*;

pub mod companion;
pub mod shell;

use std::sync::{Arc, Mutex};
use tauri::Manager;

use auth::AuthState;
use lectures::Echo360Cache;
use sync::scrape::ScrapeCancel;
use sync::subjects::SubjectsState;

/// Hand core the harness and shell functions it calls but cannot name
/// (`runtime::upper`). First thing in every entry point: the app's [`run`]
/// and the `oculus` CLI's `main`.
pub fn bind_layers() {
    runtime::upper::bind(runtime::upper::Upper {
        stop_agents: harness::app::shutdown,
        write_opencode_config: harness::write_opencode_config,
        clear_browser_sessions: |app, then| shell::browser::clear_sessions(app, then),
    });
}

mod commands {
    /// Returns the `tauri-plugin-sql` connection URL matching the migrations
    /// registered in [`crate::run`].
    #[tauri::command]
    pub fn get_db_url() -> String {
        crate::library::paths::db_url(&crate::library::paths::data_dir())
    }

    /// Returns the shared library/data root (`%USERPROFILE%\Oculus` on Windows,
    /// Tauri's `app_data_dir()` on Unix).
    #[tauri::command]
    pub fn get_data_dir() -> String {
        crate::library::paths::data_dir()
            .to_string_lossy()
            .into_owned()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    bind_layers();
    // Before anything opens a file in the data dir: the app's own files move
    // into the state folder, Start over finishes, and an old library moves
    // into the Drive tree (docs/library-move.md). A failure is said in
    // `setup` and the app closes.
    let library_move = library::at_launch(&library::paths::data_dir());
    if let Err(e) = &library_move {
        elog!("[oculus] library move failed: {e}");
    }
    // No credential goes through keyd until it serves the profile's university.
    keyd_core::client::bound::bind(sources::institution::bound);
    tauri::Builder::default()
        // ⌘T / ⌘W reach the app as menu events, not key events — see shell/menu.rs.
        .menu(shell::menu::build)
        .on_menu_event(shell::menu::handle)
        .manage(AuthState(Arc::new(Mutex::new(false))))
        .manage(SubjectsState(Arc::new(Mutex::new(vec![]))))
        .manage(Echo360Cache(Arc::new(Mutex::new(
            std::collections::HashMap::new(),
        ))))
        .manage(lectures::DownloadCancels::default())
        .manage(ScrapeCancel::default())
        .manage(sync::scrape::VideoCancels::default())
        .manage(sync::scrape::embeds::EmbedCancels::default())
        .manage(sync::scrape::embeds::EmbedBearer::default())
        .manage(shell::browser::BrowserState::default())
        .manage(shell::native_layer::PageTheme::default())
        .manage(shell::usage::UsageState::default())
        .setup(move |app| {
            if let Err(e) = &library_move {
                library::migrate::refuse_to_start(app, e);
                return Ok(());
            }
            // WebKit's WebCrypto master key comes from keyd. First, so the
            // default store has its delegate before any page can ask.
            #[cfg(target_os = "macos")]
            shell::webcrypto::install_default(app.handle());
            #[cfg(windows)]
            if let Err(error) = shell::window::fit_startup(app.handle()) {
                elog!("[oculus] could not fit the startup window to the monitor: {error}");
            }

            // Give the parse and embed seams a window to emit progress to;
            // headless (CLI) runs never bind, so their emits are no-ops.
            parse::events::bind(app.handle().clone());
            sync::doc_pdf::bind(app.handle().clone());
            // A delete's Undo toast hears when the delete is final.
            library::drive::ops::delete::bind(app.handle().clone());
            embed::events::bind(app.handle().clone());
            lectures::spans::auto::bind(app.handle().clone());
            // Calendar's change notice starts a sync of the Mac's calendars.
            #[cfg(target_os = "macos")]
            sources::mac_calendar::notice::bind(app.handle().clone());

            // WebKit won't play <video> from the asset protocol (see lectures/media.rs).
            app.manage(lectures::media::start_media_server(
                library::paths::data_dir(),
                widgets::kit::Kit::for_app(app.handle()),
            ));
            // Device sharing: off until a whiteboard is shared (docs/device-sharing.md).
            app.manage(companion::Companion::for_app(app.handle()));

            sources::echo360::cleanup_partial_downloads(&library::paths::data_dir());

            // How pages share the window with the app: under its transparent
            // webview on macOS, clipped to holes on Windows. Before any page.
            shell::native_layer::init(app.handle());
            // Seeds WebKit with the Canvas session and follows window resizes.
            shell::browser::init(app.handle());
            // A focused browser page gets ⌘-keys before the menu.
            #[cfg(target_os = "macos")]
            shell::keys::install(app.handle());

            app.manage(harness::app::init(app.handle()));
            harness::app::reconcile(app.handle());
            // opencode servers left behind by an app that was killed, not quit.
            harness::app::sweep_strays();
            // S1-mini servers whose watchdog was killed with the app.
            transcribe::cleanup::commands::sweep_strays();
            // Clear `running` markers left by lecture job runs cut short.
            lectures::chapters::app::reconcile(app.handle());
            lectures::lecture_end::app::reconcile(app.handle());
            lectures::spans::auto::reconcile();
            // Spreadsheets on record without their text (`docs/parsing.md`).
            pages::sheets::reconcile_in_background();
            // Subjects fetched before `term_sort` existed (`docs/sync.md`).
            sync::subjects::backfill_term_sort_in_background();

            // Open and active time per hour, from the window and the frontend's pings.
            shell::usage::start(app.handle());

            // The credential broker's LaunchAgent: a release reinstalls its
            // bundled keyd when it changed. Dev builds leave it to the
            // preflight. Before the session is restored, which asks keyd: on
            // the first launch after an update there is none to ask until now.
            let restore = app.handle().clone();
            std::thread::spawn(move || {
                auth::keyd::ensure_installed();
                // keyd sends the session only to the profile's university.
                sources::institution::tell_keyd();
                // An install that played Spotify: its keyd login and settings rows.
                shell::spotify_cleanup::run();
                // Replay the stored session with a server-side ping.
                auth::restore_session(&restore);
            });

            Ok(())
        })
        // No click handler: it would be injected into browser pages too,
        // cancel their `target=_blank` links and call IPC they cannot reach.
        // The app's own links go through `AppLayout`'s capture-phase handler.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // Native open panel: returns paths, so file bytes never cross IPC.
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::new()
                .add_migrations(
                    &library::paths::db_url(&library::paths::data_dir()),
                    db::migrations::all(),
                )
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            commands::get_db_url,
            commands::get_data_dir,
            proposals::proposal_open,
            proposals::proposal_edit,
            proposals::proposal_apply,
            proposals::proposal_discard,
            proposals::proposal_undo,
            proposals::proposal_inspect,
            harness::app::proposal_jobs::metadata::proposal_job_info,
            harness::app::proposal_jobs::lifecycle::proposal_job_start,
            harness::app::proposal_jobs::subagent::proposal_subagent_stop,
            auth::commands::get_auth_status,
            auth::commands::check_canvas_session,
            auth::commands::canvas_short_name,
            auth::commands::launch_canvas_auth,
            auth::commands::disconnect_canvas,
            sources::institution::commands::institution_get,
            sources::institution::commands::institution_configure,
            sources::ed::views::ed_mark_viewed,
            sources::ed::views::ed_slide_statuses,
            #[cfg(feature = "internal-okta")]
            auth::okta::commands::okta_credential_status,
            #[cfg(feature = "internal-okta")]
            auth::okta::commands::okta_save_credentials,
            #[cfg(feature = "internal-okta")]
            auth::okta::commands::okta_clear_credentials,
            #[cfg(feature = "internal-okta")]
            auth::okta::commands::okta_sign_in,
            sync::subjects::sync_subjects,
            sync::subjects::get_subjects,
            sync::scrape::scrape_content,
            sync::scrape::cancel_scrape,
            sync::scrape::workspace::ed_resync_workspace,
            sync::scrape::videos::canvas_download_video,
            sync::scrape::videos::canvas_cancel_video,
            sync::scrape::embeds::commands::echo360_embed_info,
            sync::scrape::embeds::commands::echo360_embed_download,
            sync::scrape::embeds::commands::echo360_embed_cancel,
            sources::oembed::web_video_info,
            sync::scrape::parse_file,
            library::files::view::file_view,
            library::open_outside::default_app,
            library::open_outside::open_outside,
            library::files::archive::list::archive_list,
            library::files::archive::extract::archive_extract,
            library::files::archive::unpack::archive_extract_all,
            library::files::ebook::epub_open,
            library::files::ebook::epub_chapter,
            sync::office::commands::libreoffice_status,
            sync::office::commands::libreoffice_download,
            sync::office::commands::libreoffice_cancel,
            sync::office::commands::libreoffice_remove,
            sync::scrape::parse_skip,
            library::drive::commands::list_folder,
            library::drive::commands::drive_notebook_cover,
            library::drive::ops::commands::create_folder,
            library::drive::ops::commands::rename_entry,
            library::drive::ops::commands::move_entries,
            library::drive::ops::delete::commands::delete_entries,
            library::drive::ops::delete::commands::drive_delete_finish,
            library::drive::ops::delete::commands::drive_delete_undo,
            library::drive::ops::commands::copy_to_own,
            library::drive::ops::reconcile::reconcile_own_files,
            sync::scrape::parse_prioritise,
            sync::scrape::parse_set_viewed,
            library::files::commands::read_course_file,
            library::files::commands::course_file_has_content,
            library::files::commands::scan_parsed_files,
            library::files::uploads::import_uploads,
            harness::app::save_to_drive::drive_savable,
            harness::app::save_to_drive::drive_save_copy,
            library::files::whiteboards::export::export_whiteboard_image,
            library::files::whiteboards::imports::whiteboard_open_library_pdf,
            library::files::whiteboards::images::whiteboard_read_dropped_image,
            library::files::whiteboards::imports::whiteboard_render_pdf_page,
            library::files::whiteboards::imports::whiteboard_close_pdf,
            library::files::whiteboards::create_whiteboard,
            library::files::whiteboards::read_whiteboard,
            library::files::whiteboards::drafts::read_whiteboard_draft,
            library::files::whiteboards::drafts::write_whiteboard_draft,
            library::files::whiteboards::drafts::delete_whiteboard_draft,
            library::files::whiteboards::export_pdf::whiteboard_export_pdf,
            library::files::whiteboards::snapshots::whiteboard_write_page_snapshots,
            library::files::whiteboards::snapshots::whiteboard_delete_page_snapshots,
            library::files::whiteboards::write_whiteboard,
            library::files::whiteboards::rename_whiteboard,
            library::files::whiteboards::delete_whiteboard,
            library::files::whiteboards::list_whiteboards,
            library::files::whiteboards::authority::commands::whiteboard_authority_open,
            library::files::whiteboards::authority::commands::whiteboard_authority_commit,
            library::files::whiteboards::authority::commands::whiteboard_authority_snapshot,
            library::files::whiteboards::authority::commands::whiteboard_authority_resolve_external,
            library::files::whiteboards::authority::commands::whiteboard_authority_rename,
            library::files::whiteboards::authority::commands::whiteboard_authority_delete,
            library::files::whiteboards::authority::commands::whiteboard_authority_close,
            companion::commands::companion_share_start,
            companion::commands::companion_share_stop,
            companion::commands::companion_stop_all,
            companion::commands::companion_shares,
            companion::commands::companion_endpoints,
            library::files::documents::create_document,
            library::files::documents::write_document,
            library::files::documents::rename_document,
            library::files::documents::list_documents,
            library::files::documents::attach_document_image,
            library::files::documents::attach_document_file,
            library::pdf_view::commands::pdf_open,
            library::pdf_view::commands::pdf_render,
            library::pdf_view::commands::pdf_text,
            library::pdf_view::commands::pdf_links,
            library::pdf_view::commands::pdf_close,
            sources::calendar::command::calendar_sync_events,
            sources::calendar::command::external_events_replace,
            sources::calendar::command::calendar_exports_write,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::command::mac_calendar_status,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::command::mac_calendar_connect,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::command::mac_calendar_list,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::command::mac_calendar_events,
            sources::ics::command::calendar_link_probe,
            sources::ics::command::calendar_link_set_url,
            sources::ics::command::calendar_link_delete_url,
            sources::ics::command::calendar_link_fetch,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::export::command::mac_calendar_create_export,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::export::command::mac_calendar_find_export,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::export::command::mac_calendar_delete_export,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::export::command::mac_calendar_export_read,
            #[cfg(target_os = "macos")]
            sources::mac_calendar::export::command::mac_calendar_export_apply,
            lectures::commands::echo360_sync_lectures,
            lectures::commands::echo360_download_video,
            lectures::commands::echo360_cancel_download,
            lectures::commands::echo360_delete_video,
            lectures::commands::echo360_download_transcript,
            lectures::commands::echo360_read_transcript,
            lectures::commands::lecture_record_transcription,
            lectures::commands::echo360_clear_transcripts,
            lectures::commands::search_lecture_text,
            lectures::commands::library_vocabulary,
            transcribe::app::transcribe_video,
            transcribe::dictation::dictation_status,
            transcribe::dictation::dictation_transcribe,
            transcribe::cleanup::commands::dictation_cleanup,
            transcribe::cleanup::commands::dictation_warm,
            transcribe::cleanup::commands::dictation_cleanup_status,
            transcribe::cleanup::commands::dictation_s1_download,
            transcribe::cleanup::commands::dictation_s1_cancel,
            transcribe::cleanup::commands::dictation_s1_remove,
            transcribe::groq_usage::groq_usage,
            harness::app::revision::revision_mark_answer,
            revision::revision_record_review,
            revision::revision_save_items,
            revision::revision_create_set,
            revision::revision_create_entity,
            revision::revision_update_entity,
            revision::revision_create_topic,
            revision::revision_update_topic,
            revision::revision_delete_topic,
            transcribe::app::apple_speech_status,
            transcribe::app::whisper_models,
            transcribe::app::whisper_download_model,
            transcribe::app::whisper_cancel_download,
            transcribe::app::whisper_delete_model,
            studio::commands::voice::studio_voice_settings,
            studio::commands::voice::studio_set_voice_settings,
            studio::commands::voice::studio_voice_models,
            studio::commands::aligner::studio_aligner_status,
            studio::commands::aligner::studio_aligner_download,
            studio::commands::aligner::studio_aligner_cancel,
            studio::commands::aligner::studio_aligner_delete,
            studio::commands::kokoro::studio_voice_packs_status,
            studio::commands::kokoro::studio_voice_packs_download,
            studio::commands::kokoro::studio_voice_packs_cancel,
            studio::commands::kokoro::studio_voice_packs_delete,
            studio::commands::kokoro::studio_voice_sample,
            studio::commands::voice_files::studio_voices_status,
            studio::commands::voice_files::studio_voice_download,
            studio::commands::voice_files::studio_voice_cancel,
            studio::commands::voice_files::studio_voice_delete,
            studio::commands::pronunciations::studio_pronunciations_list,
            studio::commands::pronunciations::studio_pronunciation_decide,
            studio::commands::pronunciations::studio_pronunciation_wrong,
            studio::commands::pronunciations::studio_pronunciation_sample,
            studio::commands::pronunciations::studio_pronunciation_history,
            studio::commands::pronunciations::studio_pronunciation_revert,
            studio::commands::lexicon::studio_lexicon_list,
            studio::commands::lexicon::studio_lexicon_set,
            studio::commands::lexicon::studio_lexicon_remove,
            studio::commands::lexicon::studio_lexicon_sample,
            studio::commands::lexicon::studio_lexicon_check,
            studio::commands::render::studio_render,
            studio::commands::render::studio_export_suggestion,
            studio::commands::render::studio_render_cancel,
            studio::commands::render::studio_exports,
            studio::commands::videos::studio_set_captions,
            studio::commands::videos::studio_set_theme,
            studio::commands::videos::studio_set_voice,
            studio::commands::videos::narration::studio_narration_status,
            studio::commands::videos::narration::studio_narrate,
            studio::commands::videos::narration::studio_narrate_cancel,
            studio::commands::videos::studio_render_captions,
            studio::commands::videos::studio_videos,
            studio::commands::videos::studio_video_detail,
            studio::commands::videos::studio_video_delete,
            studio::commands::videos::studio_render_delete,
            studio::commands::videos::studio_frame,
            studio::commands::videos::studio_thumbnail,
            studio::commands::themes::studio_themes,
            studio::commands::themes::studio_theme_source,
            studio::commands::themes::studio_theme_write,
            studio::commands::themes::studio_theme_delete,
            studio::commands::themes::studio_theme_history,
            studio::commands::themes::studio_theme_restore,
            studio::commands::themes::studio_theme_defaults,
            studio::commands::themes::studio_theme_set_default,
            studio::commands::components::studio_components,
            studio::commands::components::studio_component_source,
            studio::commands::components::studio_component_frame,
            studio::commands::components::studio_component_write,
            studio::commands::components::studio_component_history,
            studio::commands::components::studio_component_restore,
            studio::commands::components::studio_component_delete,
            lectures::media::media_server_info,
            widgets::commands::widget_transpile,
            widgets::ask::command::widget_ask,
            widgets::ask::command::widget_ask_cancel,
            translate::command::translate_selection,
            translate::command::translate_cancel,
            pages::retrieval::commands::embed_file,
            pages::retrieval::commands::search_pages,
            pages::retrieval::commands::embedding_stats,
            providers::mineru::mineru_set_api_key,
            providers::mineru::mineru_has_api_key,
            providers::mineru::mineru_delete_api_key,
            embed::commands::embed_settings,
            embed::commands::embed_set_engine,
            embed::commands::embed_set_budget,
            embed::commands::embed_blocked,
            embed::commands::embed_estimate,
            parse::commands::parse_settings,
            parse::commands::parse_set_engine,
            parse::commands::parse_set_engine_url,
            parse::commands::parse_set_accept_expired_result_cert,
            parse::commands::parse_result_cert,
            parse::commands::parse_probe_local,
            providers::voyage::voyage_set_api_key,
            providers::voyage::voyage_has_api_key,
            providers::voyage::voyage_delete_api_key,
            providers::groq::groq_set_api_key,
            providers::groq::groq_has_api_key,
            providers::groq::groq_delete_api_key,
            harness::app::setup::harness_health,
            harness::app::setup::harness_capabilities,
            harness::app::skills::harness_skills,
            harness::app::extras::harness_extras,
            harness::app::extras::site_icon::harness_site_icons,
            harness::app::extras::switches::harness_extras_set,
            harness::app::extras::install::harness_skill_discard,
            harness::app::extras::install::harness_skill_remove,
            harness::app::extras::install::harness_skill_check_updates,
            harness::app::extras::install::harness_skill_update_review,
            harness::app::extras::install::harness_skill_update,
            harness::app::skill_files::harness_skill_files,
            harness::app::skill_files::harness_skill_read,
            harness::app::instructions::harness_instructions_get,
            harness::app::instructions::harness_instructions_set,
            harness::app::setup::harness_install_offer,
            harness::app::setup::harness_install_run,
            harness::app::setup::harness_updates,
            harness::app::setup::harness_update_run,
            harness::app::setup::harness_sign_in_status,
            harness::app::setup::harness_sign_in_start,
            harness::app::setup::harness_sign_in_code,
            harness::app::setup::harness_sign_in_cancel,
            harness::app::models::harness_claude_models,
            harness::app::models::harness_codex_models,
            harness::app::models::harness_antigravity_models,
            harness::app::models::harness_opencode_models,
            harness::app::models::harness_opencode_models_if_running,
            harness::app::models::harness_opencode_providers,
            harness::app::models::harness_opencode_set_key,
            harness::app::models::harness_opencode_disconnect,
            harness::app::models::harness_opencode_oauth_start,
            harness::app::models::harness_opencode_oauth_finish,
            harness::app::setup::harness_refresh_rate_limits,
            harness::app::turns::harness_send,
            harness::app::turns::harness_edit_resend,
            harness::app::turns::harness_select_model,
            harness::app::turns::harness_rewind,
            harness::app::turns::harness_load,
            harness::app::turns::harness_unqueue,
            harness::app::turns::harness_steer_queued,
            harness::app::turns::harness_edit_queued,
            harness::app::turns::harness_reorder_queued,
            harness::app::turns::harness_interrupt,
            harness::app::turns::harness_resume,
            harness::app::turns::harness_force_stop,
            harness::app::turns::harness_delete_thread,
            harness::app::requests::harness_respond,
            harness::app::requests::harness_set_permission_mode,
            harness::app::tutor::harness_set_tutor_mode,
            harness::app::tutor::harness_set_tutor_types,
            harness::app::tutor::harness_set_tutor_paused,
            harness::app::sources::harness_set_sources,
            harness::app::side::tutor_side_ask,
            harness::app::side::tutor_side_stop,
            harness::store::threads::harness_thread_viewed,
            harness::attach::harness_attach_image,
            harness::attach::harness_attach_file,
            harness::attach::harness_attachments_exist,
            harness::app::thread_files::harness_thread_attachments,
            harness::app::thread_files::harness_delete_attachments,
            lectures::chapters::app::lecture_find_chapters,
            lectures::spans::commands::lecture_span_backlog,
            lectures::spans::commands::lecture_embed_spans,
            lectures::spans::commands::lecture_cut_state,
            lectures::spans::commands::lecture_cut_uncut,
            lectures::spans::commands::lecture_cut_retry,
            lectures::chapters::app::lecture_grab_frames,
            lectures::chapters::app::lecture_thumbnail,
            lectures::chapters::app::lecture_clip_poster,
            lectures::lecture_end::app::lecture_find_end,
            library::storage::storage_report,
            library::storage::start_over::storage_start_over,
            shell::about::app_about,
            shell::usage::usage_activity,
            shell::sharing::native_share_link,
            shell::sharing::native_share_close,
            shell::browser::commands::browser_open_url,
            shell::browser::commands::browser_state,
            shell::browser::commands::browser_place,
            shell::browser::commands::browser_set_viewport,
            shell::browser::commands::browser_hide_tab,
            shell::native_layer::native_set_blocked,
            shell::native_layer::native_set_glass,
            shell::native_layer::page_theme::native_set_page_theme,
            #[cfg(windows)]
            shell::native_layer::windows::native_set_holes,
            shell::browser::commands::browser_hide,
            shell::browser::commands::browser_navigate,
            shell::browser::commands::browser_history,
            shell::browser::commands::browser_reload,
            shell::browser::commands::browser_set_zoom,
            shell::browser::commands::browser_find,
            shell::browser::commands::browser_find_clear,
            shell::browser::commands::browser_close_tab,
            shell::browser::commands::browser_focus_app,
            shell::browser::downloads::commands::browser_downloads,
            shell::browser::downloads::commands::browser_download_choose,
            shell::browser::downloads::commands::browser_download_save_panel,
            shell::browser::downloads::commands::browser_download_reveal,
            shell::browser::downloads::commands::browser_download_open,
            shell::browser::downloads::commands::browser_download_clear,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // Back at the front: re-read this Mac's addresses, in case the
            // watcher missed a change while the app sat in the background.
            if matches!(
                event,
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::Focused(true),
                    ..
                }
            ) {
                tauri::async_runtime::spawn_blocking(runtime::network::refresh);
            }
            // Don't let a CLI agent, a whiteboard share or S1-mini's server outlive the app.
            if matches!(event, tauri::RunEvent::Exit) {
                harness::app::shutdown(app_handle);
                companion::commands::shutdown(app_handle);
                transcribe::cleanup::commands::shutdown();
                library::files::whiteboards::authority::global().close_all();
                // A delete whose Undo toast was still up is final.
                library::drive::ops::delete::commands::finish_all_at_exit();
            }
        });
}

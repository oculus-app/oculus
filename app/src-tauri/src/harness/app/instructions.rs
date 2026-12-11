//! Settings → Instructions: the student's own words on how they like to
//! study with an agent. Stored and briefed by `manager::student`; a saved
//! change reaches the next new chat, not one already running.

use crate::harness::manager::{read_student_instructions, write_student_instructions};

#[tauri::command]
pub async fn harness_instructions_get() -> Result<String, String> {
    crate::runtime::blocking::run(|| {
        Ok(read_student_instructions(&crate::library::paths::data_dir()))
    })
    .await
}

#[tauri::command]
pub async fn harness_instructions_set(text: String) -> Result<(), String> {
    crate::runtime::blocking::run(move || {
        write_student_instructions(&crate::library::paths::data_dir(), &text)
    })
    .await
}

//! Course files for the frontend: reads, the student's own uploads and
//! notes, and the viewers' reads of archives and e-books.

pub mod archive;
pub mod commands;
pub mod documents;
pub mod ebook;
#[cfg(test)]
mod tests;
pub mod uploads;
pub mod view;
pub mod whiteboards;

pub use uploads::ImportedFile;

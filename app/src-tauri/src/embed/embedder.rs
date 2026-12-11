//! The trait every embedding backend implements.

use std::path::Path;

use super::raster::RenderedPage;
use super::{EmbedError, EmbedOutput, Health, Progress, Wait};

pub trait Embedder: Send + Sync {
    /// Embed every page of one PDF.
    ///
    /// `page_count` comes from the parse record and bounds `EmbedOutput::new`;
    /// a backend may return fewer pages, never more. `on_progress` may be
    /// called from any thread, and in jumps when pages are batched.
    fn embed(
        &self,
        pdf: &Path,
        page_count: u32,
        on_progress: &dyn Fn(Progress),
    ) -> Result<EmbedOutput, EmbedError>;

    /// Embed images that are not a PDF's pages (a lecture span's frame),
    /// as documents in the pages' space: one vector per image, in order.
    /// `on_wait` hears of a rate-limit wait as it starts and `None` as it ends.
    fn embed_images(
        &self,
        images: &[RenderedPage],
        on_wait: &dyn Fn(Option<Wait>),
    ) -> Result<Vec<Vec<f32>>, EmbedError>;

    /// Embed a search query — the other side of `QUERY_INSTRUCTION`. Returns
    /// floats, since a query vector is never stored, but still normalised so
    /// the dot product is a cosine.
    fn embed_query(&self, text: &str) -> Result<Vec<f32>, EmbedError>;

    fn health(&self) -> Health;
}

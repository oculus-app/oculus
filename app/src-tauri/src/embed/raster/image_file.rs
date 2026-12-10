//! An image file that is not a PDF page (a lecture span's frame) as the PNG
//! a page goes to the embedder as.

use std::io::Cursor;
use std::path::Path;

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ExtendedColorType, ImageEncoder};

use super::RenderedPage;

/// Decode `path` (JPEG or PNG) and re-encode its pixels as RGB8 PNG, at its
/// own size. `page_no` is only the caller's key.
pub fn image_page(path: &Path, page_no: u32) -> Result<RenderedPage, String> {
    let rgb = image::open(path)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .into_rgb8();
    let (width, height) = rgb.dimensions();
    let mut png = Vec::new();
    // Fast compression, as for pages: the bytes live for one request.
    PngEncoder::new_with_quality(
        Cursor::new(&mut png),
        CompressionType::Fast,
        FilterType::Adaptive,
    )
    .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
    .map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(RenderedPage {
        page_no,
        width,
        height,
        png,
    })
}

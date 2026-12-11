import { useEffect, useState } from "react";
import { FilePdf } from "@phosphor-icons/react";
import { docPdfRelPath } from "@/lib/files/fileTypes";
import { openPdf } from "@/lib/pdf/pdfView";
import { renderPage } from "@/lib/pdf/pdfRender";
import { PICTURE_WIDTH, PictureCache, Skipped } from "@/components/drive/thumbs/pictureCache";

const WIDTH = 58;
const HEIGHT = 42;

/** A few dozen results' pages, as PNG blob URLs. */
const pictures = new PictureCache<string>(120, (url) => URL.revokeObjectURL(url));

function picture(path: string, page: number, live: () => boolean): Promise<string> {
  return pictures.load(`${path}\u0000${page}`, async (anyLive) => {
    const doc = openPdf(path);
    try {
      const sizes = await doc.pages;
      const size = sizes[page - 1];
      if (!size) throw new Error("no such page");
      const height = Math.max(1, Math.round((PICTURE_WIDTH * size.height) / size.width));
      const image = await renderPage(path, page, PICTURE_WIDTH, height, anyLive);
      if (!image) throw new Skipped();
      const canvas = document.createElement("canvas");
      canvas.width = PICTURE_WIDTH;
      canvas.height = height;
      canvas.getContext("2d")?.putImageData(image, 0, 0);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (!blob) throw new Error("encode failed");
      return URL.createObjectURL(blob);
    } finally {
      doc.release();
    }
  }, live);
}

/** The matched page itself, small, by the PDF viewer's renderer; the PDF
 *  glyph shows until it is drawn or when it cannot be. */
export function SlideThumb({ file, page }: { file: { filename: string; relative_path: string }; page: number }) {
  const path = docPdfRelPath(file);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setUrl(null);
    setFailed(false);
    picture(path, page, () => live).then(
      (next) => live && setUrl(next),
      (e) => live && !(e instanceof Skipped) && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [path, page]);
  return (
    <span
      aria-hidden
      style={{ width: WIDTH, height: HEIGHT }}
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-[5px] bg-surface shadow-[0_0_0_1px_var(--color-border)] @max-[540px]/pane:hidden"
    >
      {url && !failed ? (
        <img src={url} alt="" draggable={false} className="h-full w-full bg-white object-cover object-top" />
      ) : (
        <FilePdf size={16} className="text-reference-pdf opacity-70" />
      )}
    </span>
  );
}

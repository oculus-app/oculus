import { beforeEach, describe, expect, test } from "bun:test";
import { applyScrapedBatch, type ScrapeFilesBatchPayload } from "@/hooks/backend/useScrapeEvents";
import { usePipelineStore } from "@/stores/sync/pipelineStore";
import type { FileScraped } from "@/lib/pipeline/syncRunner";

function resetPipeline() {
  usePipelineStore.setState({ items: {}, embedStage: false, cleared: {} });
}

describe("applyScrapedBatch", () => {
  beforeEach(resetPipeline);

  test("updates pipeline items in one store write, forgets removed snapshots, and dispatches per file", () => {
    usePipelineStore.getState().touch("courses/COMP/Course/Files/old.pdf", 1, {
      download: "done",
      parse: "done",
    });
    usePipelineStore.getState().touch("courses/COMP/Course/Files/same.pdf", 1, {
      download: "active",
    });

    let renders = 0;
    const unsub = usePipelineStore.subscribe(() => {
      renders += 1;
    });

    const forgotten: number[] = [];
    const dispatched: FileScraped[] = [];
    const payload: ScrapeFilesBatchPayload = {
      events: [
        {
          subject_id: 1,
          relative_path: "courses/COMP/Course/Files/new.pdf",
          size_bytes: 2048,
          category: "file",
          canvas_id: 11,
          source_url: null,
          source_created_at: null,
          source_updated_at: null,
          action: "new",
        },
        {
          subject_id: 1,
          relative_path: "courses/COMP/Course/Files/old.pdf",
          size_bytes: 4096,
          category: "file",
          canvas_id: 12,
          source_url: null,
          source_created_at: null,
          source_updated_at: null,
          action: "updated",
        },
        {
          subject_id: 1,
          relative_path: "courses/COMP/Course/Files/same.pdf",
          size_bytes: 1024,
          category: "file",
          canvas_id: 13,
          source_url: null,
          source_created_at: null,
          source_updated_at: null,
          action: "unchanged",
        },
        {
          subject_id: 1,
          relative_path: "courses/COMP/Course/Pages/home.md",
          size_bytes: 100,
          category: "page",
          canvas_id: null,
          source_url: null,
          source_created_at: null,
          source_updated_at: null,
          action: "new",
        },
        {
          subject_id: 1,
          relative_path: "courses/COMP/Course/Lessons/1/dropped.txt",
          size_bytes: 0,
          category: "lessons",
          canvas_id: null,
          source_url: null,
          source_created_at: null,
          source_updated_at: null,
          action: "removed",
        },
      ],
      removedIds: { "courses/COMP/Course/Lessons/1/dropped.txt": 42 },
    };

    applyScrapedBatch(
      payload,
      (id) => forgotten.push(id),
      (detail) => dispatched.push(detail),
    );
    unsub();

    expect(renders).toBe(1);
    const items = usePipelineStore.getState().items;
    expect(items["courses/COMP/Course/Files/new.pdf"]?.download).toBe("done");
    expect(items["courses/COMP/Course/Files/old.pdf"]?.parse).toBe("pending");
    expect(items["courses/COMP/Course/Files/same.pdf"]?.download).toBe("done");
    expect(items["courses/COMP/Course/Pages/home.md"]).toBeUndefined();
    expect(forgotten).toEqual([42]);
    expect(dispatched.map((d) => d.relative_path)).toEqual([
      "courses/COMP/Course/Files/new.pdf",
      "courses/COMP/Course/Files/old.pdf",
      "courses/COMP/Course/Files/same.pdf",
      "courses/COMP/Course/Pages/home.md",
      "courses/COMP/Course/Lessons/1/dropped.txt",
    ]);
  });
});

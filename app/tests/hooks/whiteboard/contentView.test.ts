import { describe, expect, test } from 'bun:test';
import { createWhiteboardDocument, type WhiteboardElement } from '@/lib/whiteboard/model';
import { A4, type Paper } from '@/lib/whiteboard/paper';
import { saveCamera } from '@/lib/whiteboard/viewState';
import { fitContentViewport, offscreenContent } from '@/lib/whiteboard/contentView';
import { createHarness, pointer } from './harness';

const base = { stroke: '#000', fill: 'transparent', strokeWidth: 2, style: 'clean' as const, seed: 1 };
const size = { width: 1000, height: 800 };
const box: WhiteboardElement = { id: 'box', type: 'rectangle', x: -394, y: 171, width: 1213, height: 2337, ...base };

function withMemoryStorage(run: () => void) {
  const store = new Map<string, string>();
  const previous = (globalThis as { localStorage?: Storage }).localStorage;
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    },
  });
  try { run(); } finally {
    if (previous) Object.assign(globalThis, { localStorage: previous });
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

describe('whiteboard off-screen rescue', () => {
  test('auto-fits on open when the file viewport sees none of the drawing', () => {
    // Mirrors Lab_4: elements end at x = 819 while viewport starts at world x = 852.
    const doc = { ...createWhiteboardDocument(), elements: [box], viewport: { x: -312, y: 138, zoom: 0.366 } };
    const h = createHarness({ kind: 'whiteboard', size }, doc);
    expect(h.editor.documentRef.current.viewport).toEqual(fitContentViewport([box], size));
    h.render();
    expect(h.editor.offscreen).toBeNull();
  });

  test('auto-fits on open when a saved local camera sees none of the drawing', () => {
    withMemoryStorage(() => {
      saveCamera('file:lab-4', { x: -50000, y: 0, zoom: 0.1 });
      const doc = { ...createWhiteboardDocument(), elements: [box], viewport: { x: 0, y: 0, zoom: 1 } };
      const h = createHarness({ kind: 'whiteboard', size, cameraKey: 'file:lab-4' }, doc);
      expect(h.editor.documentRef.current.viewport).toEqual(fitContentViewport([box], size));
      h.render();
      expect(h.editor.offscreen).toBeNull();
    });
  });

  test('keeps the file or saved camera on open when at least one element is visible', () => {
    const view = { x: 200, y: 50, zoom: 0.5 };
    const doc = { ...createWhiteboardDocument(), elements: [box], viewport: view };
    const h = createHarness({ kind: 'whiteboard', size }, doc);
    expect(h.editor.documentRef.current.viewport).toEqual(view);
    h.render();
    expect(h.editor.offscreen).toBeNull();
  });

  test('reports the direction to content once panned off-screen and clears on fit', () => {
    const small: WhiteboardElement = { id: 'small', type: 'rectangle', x: 100, y: 100, width: 120, height: 80, ...base };
    const h = createHarness({ kind: 'whiteboard', size }, { ...createWhiteboardDocument(), elements: [small] });
    h.render();
    expect(h.editor.offscreen).toBeNull();

    // Scroll far to the right so the box leaves the left edge of the screen.
    h.wheel({ deltaX: 3000, deltaY: 0 });
    h.render();
    expect(h.editor.offscreen).toBe('w');

    // A later resize while panned away does not yank the camera back; the pill stays up.
    h.resize({ width: 900, height: 700 });
    h.render();
    expect(h.editor.offscreen).toBe('w');

    // Clicking fit brings the content back into view and clears the pill.
    h.editor.fit();
    h.render();
    expect(h.editor.offscreen).toBeNull();
    expect(offscreenContent([small], h.editor.documentRef.current.viewport, { width: 900, height: 700 })).toBeNull();
  });

  test('hides offscreen while actively drawing in an empty corner', () => {
    const small: WhiteboardElement = { id: 'small', type: 'rectangle', x: 100, y: 100, width: 120, height: 80, ...base };
    const h = createHarness({ kind: 'whiteboard', size }, { ...createWhiteboardDocument(), elements: [small] });
    h.wheel({ deltaX: 3000, deltaY: 0 });
    h.render();
    expect(h.editor.offscreen).toBe('w');

    h.editor.setTool('freedraw');
    h.render();
    h.editor.pointerDown(pointer(1, 'mouse', 400, 400));
    h.render();
    expect(h.editor.offscreen).toBeNull();
    // Cancelling the stroke brings the pill back; committing it would leave the new stroke on screen.
    h.editor.cancelGesture();
    h.render();
    expect(h.editor.offscreen).toBe('w');
  });

  test('never reports offscreen on a notebook', () => {
    const paper: Paper = { pages: [{ id: 'p1', ...A4 }] };
    const small: WhiteboardElement = { id: 'small', type: 'rectangle', x: 10, y: 10, width: 40, height: 40, ...base };
    const h = createHarness({ kind: 'notebook', size }, { ...createWhiteboardDocument(), paper, elements: [small] });
    h.render();
    expect(h.editor.offscreen).toBeNull();
  });
});

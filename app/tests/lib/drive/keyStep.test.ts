import { describe, expect, test } from "bun:test";
import { stepKey, type CardBox } from "@/lib/drive/keyStep";

// Two folder cards (220 wide) over a run of three file cards (150 wide).
const boxes: CardBox[] = [
  { key: "f1", left: 0, top: 0, width: 220, height: 60 },
  { key: "f2", left: 230, top: 0, width: 220, height: 60 },
  { key: "a", left: 0, top: 100, width: 150, height: 180 },
  { key: "b", left: 160, top: 100, width: 150, height: 180 },
  { key: "c", left: 320, top: 100, width: 150, height: 180 },
  { key: "d", left: 0, top: 290, width: 150, height: 180 },
];
const order = boxes.map((b) => b.key);
const grid = (arrow: Parameters<typeof stepKey>[0], from: string | null) => stepKey(arrow, from, order, "grid", () => boxes);

describe("arrow keys in Drive", () => {
  test("with nothing picked, forward takes the first and backward the last", () => {
    expect(grid("ArrowRight", null)).toBe("f1");
    expect(grid("ArrowDown", null)).toBe("f1");
    expect(grid("ArrowUp", null)).toBe("d");
    expect(stepKey("ArrowDown", null, [], "grid", () => [])).toBeNull();
  });

  test("left and right step through the order, stopping at the ends", () => {
    expect(grid("ArrowRight", "f2")).toBe("a");
    expect(grid("ArrowLeft", "a")).toBe("f2");
    expect(grid("ArrowLeft", "f1")).toBe("f1");
    expect(grid("ArrowRight", "d")).toBe("d");
  });

  test("up and down go to the nearest card across in the next row", () => {
    expect(grid("ArrowDown", "f2")).toBe("c");
    expect(grid("ArrowDown", "f1")).toBe("a");
    expect(grid("ArrowDown", "b")).toBe("d");
    expect(grid("ArrowUp", "c")).toBe("f2");
    expect(grid("ArrowUp", "d")).toBe("a");
    expect(grid("ArrowDown", "d")).toBe("d");
    expect(grid("ArrowUp", "f1")).toBe("f1");
  });

  test("the list steps with up and down and ignores left and right", () => {
    const list = (arrow: Parameters<typeof stepKey>[0], from: string) => stepKey(arrow, from, order, "list", () => boxes);
    expect(list("ArrowDown", "f2")).toBe("a");
    expect(list("ArrowUp", "a")).toBe("f2");
    expect(list("ArrowRight", "a")).toBeNull();
  });
});

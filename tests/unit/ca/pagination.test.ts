import { describe, expect, it } from "vitest";

import { bodyHeightPx, paginate, type PageBlock } from "@/lib/ca/pagination";

/** Blocks stacked one after another, with these heights. */
function stack(...specs: [string, number, Partial<PageBlock>?][]): PageBlock[] {
  let y = 0;
  return specs.map(([key, height, extra]) => {
    const block = { key, top: y, bottom: y + height, ...extra };
    y += height;
    return block;
  });
}

describe("report pages", () => {
  it("keeps everything on one page when it fits", () => {
    expect(paginate(stack(["a", 40], ["b", 50]), 100)).toEqual([]);
    expect(paginate([], 100)).toEqual([]);
  });

  it("starts a new page with the block that does not fit, never splitting it", () => {
    expect(paginate(stack(["a", 60], ["b", 50], ["c", 30], ["d", 80]), 100)).toEqual(["b", "d"]);
  });

  it("keeps a heading with what follows it", () => {
    expect(paginate(stack(["p", 70], ["h3", 10, { keepWithNext: true }], ["item", 40]), 100)).toEqual(["h3"]);
    // A chain of headings moves together.
    expect(
      paginate(stack(["p", 60], ["h3", 10, { keepWithNext: true }], ["subh", 10, { keepWithNext: true }], ["table", 40]), 100),
    ).toEqual(["h3"]);
  });

  it("does not empty a page to keep a heading with its block", () => {
    // The heading is the page's first block: the block moves alone.
    expect(paginate(stack(["h3", 10, { keepWithNext: true }], ["huge", 150], ["after", 10]), 100)).toEqual(["huge", "after"]);
  });

  it("starts a new page where a block asks for one", () => {
    expect(paginate(stack(["a", 10], ["locs", 10, { breakBefore: true }], ["loc", 20]), 100)).toEqual(["locs"]);
  });

  it("lets a block taller than a page run over, then carries on", () => {
    expect(paginate(stack(["a", 10], ["huge", 250], ["b", 10]), 100)).toEqual(["huge", "b"]);
  });

  it("counts the top margin of the block that starts a page", () => {
    // "b" (margin included) starts page 2 at 60: "c" ending at 155 fits, one ending at 165 does not.
    const blocks = (cEnd: number): PageBlock[] => [
      { key: "a", top: 0, bottom: 60 },
      { key: "b", top: 60, bottom: 110 },
      { key: "c", top: 110, bottom: cEnd },
    ];
    expect(paginate(blocks(155), 100)).toEqual(["b"]);
    expect(paginate(blocks(165), 100)).toEqual(["b", "c"]);
  });

  it("gives the body the Letter page less the margins and header band", () => {
    expect(bodyHeightPx(0.58 * 96)).toBeCloseTo((11 - 0.4 - 0.7 - 0.58) * 96);
  });
});

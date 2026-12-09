/**
 * Pages of the Field Observation Report, worked out from the report as it
 * prints: the same page breaks are drawn on screen (separate Letter sheets)
 * and forced when printing, so the screen shows exactly what prints.
 *
 * The report is a list of blocks that are never split (a paragraph, a photo
 * row, an item's heading with its first row, …), measured in the printed
 * layout. Blocks fill a page in order; one that does not fit starts the next
 * page. A heading is kept with what follows it (`keepWithNext`), and a block
 * can be made to start a new page (`breakBefore`). A block
 * taller than a page starts a page of its own and runs over.
 */

export type PageBlock = {
  key: string;
  /** Distance from the top of the report's body, including the block's top margin. */
  top: number;
  bottom: number;
  keepWithNext?: boolean;
  breakBefore?: boolean;
};

/** Keys of the blocks that start pages 2, 3, … in order. */
export function paginate(blocks: PageBlock[], pageHeight: number): string[] {
  const starts: string[] = [];
  let first = 0; // index of the first block on the current page
  let pageTop = blocks[0]?.top ?? 0;
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const forced = Boolean(block.breakBefore);
    if (!forced && block.bottom - pageTop <= pageHeight) continue;
    let start = i;
    // Take the headings this block's heading-chain hangs from along, unless that empties the page.
    if (!forced) while (start - 1 > first && blocks[start - 1].keepWithNext) start--;
    starts.push(blocks[start].key);
    first = start;
    pageTop = blocks[start].top;
  }
  return starts;
}

/** Letter, with the report's print margins (`@page ca-report`), in CSS pixels. */
export const PAGE_HEIGHT_PX = 11 * 96;
export const PAGE_MARGIN_TOP_PX = 0.4 * 96;
export const PAGE_MARGIN_BOTTOM_PX = 0.7 * 96;
/** Room for the body on a page, under the repeated header band of `headerPx`. */
export function bodyHeightPx(headerPx: number): number {
  return PAGE_HEIGHT_PX - PAGE_MARGIN_TOP_PX - PAGE_MARGIN_BOTTOM_PX - headerPx;
}
/**
 * Breaks are decided with this much to spare, so rounding in the browser's
 * print layout never pushes a block over on its own.
 */
export const PAGE_SAFETY_PX = 8;

/** Reads the blocks (`data-pb` elements) of a rendered report, relative to `origin`. */
export function measureBlocks(root: ParentNode, origin: Element): PageBlock[] {
  const top0 = origin.getBoundingClientRect().top;
  const blocks: PageBlock[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-pb]"))) {
    const view = el.ownerDocument.defaultView;
    const style = view?.getComputedStyle(el);
    if (!style || style.display === "none") continue;
    const rect = el.getBoundingClientRect();
    const until = el.dataset.pbUntil;
    const end =
      until === "parent" ? el.parentElement ?? el : until ? el.querySelector(`:scope > ${until}`) ?? el : el;
    blocks.push({
      key: el.dataset.pb!,
      top: rect.top - (parseFloat(style.marginTop) || 0) - top0,
      bottom: end.getBoundingClientRect().bottom - top0,
      keepWithNext: el.dataset.pbKwn !== undefined,
      breakBefore: el.dataset.pbBreak === "page",
    });
  }
  return blocks;
}

/** The data attributes that make an element a block. */
export function pageBlock(
  key: string,
  options: { keepWithNext?: boolean; breakBefore?: boolean; until?: "parent" | string } = {},
): Record<string, string> {
  return {
    "data-pb": key,
    ...(options.keepWithNext ? { "data-pb-kwn": "" } : {}),
    ...(options.breakBefore ? { "data-pb-break": "page" } : {}),
    ...(options.until ? { "data-pb-until": options.until } : {}),
  };
}

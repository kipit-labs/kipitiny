import { tagColors } from "@kipit-labs/kipitidy/tag-chips";

/**
 * The color of a tag nobody picked one for, as the server derives it
 * (core.AutoTagColor): FNV-1a of the name's UTF-8 bytes over the palette
 * without gray. The kit's tagColors must stay in core.TagColors' order.
 */
export function autoTagColor(name: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(name)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return tagColors[h % (tagColors.length - 1)];
}

/** Lowercased, spaces collapsed: how the server stores a tag. */
export const normalizeTag = (t: string) => t.trim().split(/\s+/).join(" ").toLowerCase();

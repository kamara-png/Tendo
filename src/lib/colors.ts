/** Cycles through the palette so adjacent list items never share a color. */
export function colorForIndex(index: number, palette: string[]): string {
  if (palette.length === 0) return "";
  return palette[index % palette.length];
}

/** Small stable hash (djb2) of an id, for colours that must not shift. */
export function hashString(value: string): number {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * Colour for an item keyed by its stable id (rather than list position), so
 * adding/removing/filtering list entries never recolours everything else.
 */
export function colorForId(id: string, palette: string[]): string {
  if (palette.length === 0) return "";
  return palette[hashString(id) % palette.length];
}

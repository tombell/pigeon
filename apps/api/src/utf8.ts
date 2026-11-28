const textEncoder = new TextEncoder();

/**
 * Truncates `text` so its UTF-8 byte length never exceeds `maxBytes`, without
 * splitting multi-byte characters or UTF-16 surrogate pairs.
 *
 * When `suffix` is provided and truncation occurs, reserves room for `suffix`
 * and appends it to the truncated prefix.
 */
export const truncateUtf8 = (text: string, maxBytes: number, suffix: string = ""): string => {
  if (textEncoder.encode(text).byteLength <= maxBytes) {
    return text;
  }

  const suffixBytes = suffix.length > 0 ? textEncoder.encode(suffix).byteLength : 0;
  const budget = Math.max(0, maxBytes - suffixBytes);

  // Binary search for the largest UTF-16 prefix whose UTF-8 encoding fits in
  // `budget`, then step back one code unit if the cut splits a surrogate pair.
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (textEncoder.encode(text.slice(0, mid)).byteLength <= budget) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  let end = low;
  if (end > 0) {
    const lastCodeUnit = text.charCodeAt(end - 1);
    if (lastCodeUnit >= 0xd8_00 && lastCodeUnit <= 0xdb_ff) {
      end -= 1;
    }
  }

  return `${text.slice(0, end)}${suffix}`;
};

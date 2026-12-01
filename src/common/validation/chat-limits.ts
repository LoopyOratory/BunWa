/**
 * WhatsApp silently drops interactive messages that exceed its limits, so an
 * over-limit request used to return 200 and render nothing. Validate before
 * sending and answer 400 with the reason.
 */

export function validatePoll(poll: unknown): string | null {
  if (!poll || typeof poll !== 'object') return 'poll is required';
  const value = poll as { name?: unknown; options?: unknown };
  if (!String(value.name ?? '').trim()) return 'poll.name is required';
  if (!Array.isArray(value.options)) return 'poll.options must be an array';
  if (value.options.length < 2 || value.options.length > 12) {
    return 'poll.options must contain 2 to 12 options';
  }
  for (const option of value.options) {
    if (!String(option ?? '').trim()) return 'poll options cannot be empty';
  }
  return null;
}

export function validateButtons(buttons: unknown): string | null {
  if (!Array.isArray(buttons) || buttons.length === 0) {
    return 'buttons must contain 1 to 3 buttons';
  }
  if (buttons.length > 3) {
    return 'WhatsApp allows at most 3 buttons; split the message';
  }
  for (const button of buttons) {
    if (!String((button as { text?: unknown })?.text ?? '').trim()) {
      return 'each button needs text';
    }
  }
  return null;
}

export function validateList(sections: unknown): string | null {
  if (!Array.isArray(sections) || sections.length === 0) {
    return 'sections must contain at least 1 section';
  }
  if (sections.length > 3) return 'WhatsApp allows at most 3 list sections';
  let rows = 0;
  for (const section of sections) {
    const value = section as { rows?: unknown };
    if (!Array.isArray(value?.rows) || value.rows.length === 0) {
      return 'each section needs at least 1 row';
    }
    rows += value.rows.length;
    for (const row of value.rows) {
      const item = row as { title?: unknown; rowId?: unknown };
      if (!String(item?.title ?? '').trim()) return 'each row needs a title';
      if (!String(item?.rowId ?? '').trim()) return 'each row needs a rowId';
    }
  }
  if (rows > 10) {
    return 'WhatsApp allows at most 10 list rows across all sections';
  }
  return null;
}

import DOMPurify from 'dompurify';
import { richNoteSchema } from '../../../../../tunes/shared/explorersRichNoteContract';

type EditorNote = { state: 'ready'; html: string } | { state: 'pending' | 'invalid' };

// Keep the authoring metadata used by Quill (including list markers and emoji).
// The public renderer intentionally strips some of it and cannot round-trip a draft.
export function readEditorNote(raw: unknown): EditorNote {
  if (raw === undefined) return { state: 'pending' };
  if (raw === null) return { state: 'ready', html: '' };
  const parsed = richNoteSchema.safeParse(typeof raw === 'string'
    ? { version: 1, format: 'quill-html', html: raw }
    : raw);
  if (!parsed.success) return { state: 'invalid' };
  const { html } = parsed.data;
  if (html.includes('<')) {
    const safe = DOMPurify.sanitize(html, {
      ALLOWED_TAGS: ['p', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'ol', 'ul', 'li'],
      ALLOWED_ATTR: ['style', 'class', 'data-list', 'data-name', 'contenteditable'],
      ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    });
    // Never silently turn a malformed saved document into a replacement note.
    if (safe !== html) return { state: 'invalid' };
    const template = document.createElement('template');
    template.innerHTML = safe;
    for (const node of template.content.querySelectorAll('[style]')) {
      const styles = node.getAttribute('style')!.split(';').filter(value => value.trim());
      if (!styles.every(value => /^\s*(color|background-color)\s*:\s*(#[\da-f]{3}(?:[\da-f]{3})?|rgba?\([\d.,\s]+\))\s*$/i.test(value))) {
        return { state: 'invalid' };
      }
    }
  }
  return { state: 'ready', html };
}

// Quill can emit an empty document on mount or after deleting the last character.
export const noteSignature = (html: string) => html === '<p></p>' || html === '<p><br></p>' ? '' : html;

import { describe, expect, it } from 'vitest';
import { RICH_NOTE_BYTES } from '../../../../../tunes/shared/explorersRichNoteContract';
import actualQuill from '../../../../../tunes/shared/test-fixtures/quill-note-v1.json';
import { readEditorNote } from './readEditorNote';

const rich = (html: string) => ({ version: 1, format: 'quill-html', html });

describe('UAT-008 · reading My Thoughts', () => {
  it('hydrates the exact saved HTML, including Quill lists, emoji and formatting', () => {
    expect(readEditorNote(rich('<p>α</p>'))).toEqual({ state: 'ready', html: '<p>α</p>' });
    expect(readEditorNote(rich(actualQuill.html))).toEqual({ state: 'ready', html: actualQuill.html });
  });

  it('keeps compatible historical strings and distinguishes no note from an incomplete read', () => {
    expect(readEditorNote('<p>Legacy</p>')).toEqual({ state: 'ready', html: '<p>Legacy</p>' });
    expect(readEditorNote('')).toEqual({ state: 'ready', html: '' });
    expect(readEditorNote(null)).toEqual({ state: 'ready', html: '' });
    expect(readEditorNote(undefined)).toEqual({ state: 'pending' });
  });

  it('rejects unexpected or unsafe documents instead of handing a lossy replacement to Quill', () => {
    for (const raw of [
      { html: '<p>missing version</p>' }, { ...rich('x'), version: 2 }, { ...rich('x'), format: 'text' },
      { ...rich('x'), unknown: true }, rich('α'.repeat(RICH_NOTE_BYTES / 2 + 1)), rich('<p>unclosed'),
      rich('<p onclick="x()">unknown attribute</p>'), '<script>bad()</script>',
      rich('<span style="background-image: url(https://example.invalid)">unsupported style</span>'),
    ]) expect(readEditorNote(raw)).toEqual({ state: 'invalid' });
  });
});

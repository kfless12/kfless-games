import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ANNOUNCEMENT_MAX, ANNOUNCEMENT_MAX_LINES, parseAnnouncement } from './announcement';

describe('parseAnnouncement', () => {
  it('accepts a short message and trims it', () => {
    assert.deepEqual(parseAnnouncement('  Lunch at 1.  '), { ok: true, text: 'Lunch at 1.' });
  });

  it('refuses nothing, and nothing but spaces', () => {
    for (const blank of ['', '   ', '\n\n', null, undefined]) {
      const parsed = parseAnnouncement(blank);
      assert.equal(parsed.ok, false, JSON.stringify(blank));
    }
  });

  it('accepts exactly the limit and refuses one more', () => {
    assert.equal(parseAnnouncement('x'.repeat(ANNOUNCEMENT_MAX)).ok, true);

    const over = parseAnnouncement('x'.repeat(ANNOUNCEMENT_MAX + 1));
    assert.equal(over.ok, false);
    assert.match(over.ok ? '' : over.error, new RegExp(String(ANNOUNCEMENT_MAX + 1)));
  });

  it('measures the limit after trimming, not before', () => {
    assert.equal(parseAnnouncement(`  ${'x'.repeat(ANNOUNCEMENT_MAX)}  `).ok, true);
  });

  it('keeps single line breaks and squeezes out blank lines', () => {
    assert.deepEqual(parseAnnouncement('Lunch at 1.\r\n\r\n\r\nFinals at 3.  \nBring a chair.'), {
      ok: true,
      text: 'Lunch at 1.\nFinals at 3.\nBring a chair.',
    });
  });

  it('refuses more lines than a banner has room for', () => {
    const lines = Array.from({ length: ANNOUNCEMENT_MAX_LINES }, (_, index) => `line ${index + 1}`);
    assert.equal(parseAnnouncement(lines.join('\n')).ok, true);
    assert.equal(parseAnnouncement([...lines, 'one more'].join('\n')).ok, false);
  });

  it('leaves markup as the characters that were typed', () => {
    // Rendered as text, so this is a message about a script tag, not a script.
    assert.deepEqual(parseAnnouncement('<b>bold</b> & <script>x</script>'), {
      ok: true,
      text: '<b>bold</b> & <script>x</script>',
    });
  });
});

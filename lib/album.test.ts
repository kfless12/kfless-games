import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ALBUM_CAPTION_MAX,
  ALBUM_MAX_BYTES,
  ALBUM_MAX_DIMENSION,
  ALBUM_MAX_PER_PERSON,
  albumImageProblem,
  albumPage,
  authorizeAlbumChange,
  authorizeAlbumUpload,
  canSeeAlbumPhoto,
  parseCaption,
  type AlbumPhotoFacts,
} from './album';

const UPLOADER = { personId: 'uploader', role: 'PLAYER' };
const OTHER = { personId: 'somebody-else', role: 'PLAYER' };
const CAPTAIN = { personId: 'a-captain', role: 'CAPTAIN' };
const ADMIN = { personId: 'the-admin', role: 'ADMIN' };

const up: AlbumPhotoFacts = { uploadedBy: 'uploader', hiddenAt: null, hiddenBy: null };
const downBy = (who: string): AlbumPhotoFacts => ({
  uploadedBy: 'uploader',
  hiddenAt: new Date(1_700_000_000_000),
  hiddenBy: who,
});

describe('authorizeAlbumUpload', () => {
  it('allows up to the limit and refuses the one after', () => {
    assert.equal(authorizeAlbumUpload({ signedIn: true, existing: 0 }).allowed, true);
    assert.equal(
      authorizeAlbumUpload({ signedIn: true, existing: ALBUM_MAX_PER_PERSON - 1 }).allowed,
      true,
    );

    const full = authorizeAlbumUpload({ signedIn: true, existing: ALBUM_MAX_PER_PERSON });
    assert.equal(full.allowed, false);
    assert.match(full.allowed ? '' : full.reason, new RegExp(String(ALBUM_MAX_PER_PERSON)));
  });

  it('refuses someone who is not signed in, whatever the count', () => {
    assert.equal(authorizeAlbumUpload({ signedIn: false, existing: 0 }).allowed, false);
  });
});

describe('albumImageProblem', () => {
  const fine = { byteSize: 250 * 1024, width: 1280, height: 960 };

  it('passes a photo the page has shrunk', () => {
    assert.equal(albumImageProblem(fine), null);
    assert.equal(
      albumImageProblem({ byteSize: ALBUM_MAX_BYTES, width: ALBUM_MAX_DIMENSION, height: ALBUM_MAX_DIMENSION }),
      null,
    );
  });

  it('refuses one byte over, and one pixel over either way', () => {
    assert.notEqual(albumImageProblem({ ...fine, byteSize: ALBUM_MAX_BYTES + 1 }), null);
    assert.notEqual(albumImageProblem({ ...fine, width: ALBUM_MAX_DIMENSION + 1 }), null);
    assert.notEqual(albumImageProblem({ ...fine, height: ALBUM_MAX_DIMENSION + 1 }), null);
  });
});

describe('parseCaption', () => {
  it('is optional', () => {
    assert.deepEqual(parseCaption(''), { ok: true, caption: null });
    assert.deepEqual(parseCaption('   \n '), { ok: true, caption: null });
    assert.deepEqual(parseCaption(null), { ok: true, caption: null });
  });

  it('is one line: trims, and turns line breaks into spaces', () => {
    assert.deepEqual(parseCaption('  The winning\n\n  shot  '), {
      ok: true,
      caption: 'The winning shot',
    });
  });

  it('takes exactly the limit and refuses one more', () => {
    assert.equal(parseCaption('x'.repeat(ALBUM_CAPTION_MAX)).ok, true);
    assert.equal(parseCaption('x'.repeat(ALBUM_CAPTION_MAX + 1)).ok, false);
  });
});

describe('authorizeAlbumChange — taking a photo down', () => {
  const hide = (actor: typeof ADMIN | null, photo: AlbumPhotoFacts) =>
    authorizeAlbumChange({ actor, photo, operation: 'hide' }).allowed;

  it('is for whoever added it, and for the admin', () => {
    assert.equal(hide(UPLOADER, up), true);
    assert.equal(hide(ADMIN, up), true);
  });

  it('is not for another player, a captain, or nobody', () => {
    assert.equal(hide(OTHER, up), false);
    // A captain has no more say over someone's photo than any other guest.
    assert.equal(hide(CAPTAIN, up), false);
    assert.equal(hide(null, up), false);
  });

  it('refuses a photo that is already down', () => {
    assert.equal(hide(UPLOADER, downBy('uploader')), false);
    assert.equal(hide(ADMIN, downBy('uploader')), false);
  });
});

describe('authorizeAlbumChange — putting a photo back', () => {
  const restore = (actor: typeof ADMIN | null, photo: AlbumPhotoFacts) =>
    authorizeAlbumChange({ actor, photo, operation: 'restore' });

  it('lets someone put back a photo they took down themselves', () => {
    assert.equal(restore(UPLOADER, downBy('uploader')).allowed, true);
  });

  it('does not let them put back one the admin took down', () => {
    const verdict = restore(UPLOADER, downBy('the-admin'));
    assert.equal(verdict.allowed, false);
    assert.match(verdict.allowed ? '' : verdict.reason, /admin/);
  });

  it('lets the admin put back anything', () => {
    assert.equal(restore(ADMIN, downBy('uploader')).allowed, true);
    assert.equal(restore(ADMIN, downBy('the-admin')).allowed, true);
  });

  it('is not for anyone else', () => {
    assert.equal(restore(OTHER, downBy('uploader')).allowed, false);
    assert.equal(restore(CAPTAIN, downBy('the-admin')).allowed, false);
    assert.equal(restore(null, downBy('uploader')).allowed, false);
  });

  it('refuses a photo that is already up', () => {
    assert.equal(restore(ADMIN, up).allowed, false);
    assert.equal(restore(UPLOADER, up).allowed, false);
  });

  it('treats a photo whose remover has left as one only the admin can restore', () => {
    // hidden_by is ON DELETE SET NULL.
    const orphaned: AlbumPhotoFacts = { uploadedBy: 'uploader', hiddenAt: new Date(0), hiddenBy: null };
    assert.equal(restore(UPLOADER, orphaned).allowed, false);
    assert.equal(restore(ADMIN, orphaned).allowed, true);
  });
});

describe('canSeeAlbumPhoto', () => {
  it('shows a photo that is up to anyone signed in, and to nobody else', () => {
    assert.equal(canSeeAlbumPhoto(OTHER, up), true);
    assert.equal(canSeeAlbumPhoto(null, up), false);
  });

  it('shows a photo that is down only to whoever added it and the admin', () => {
    const down = downBy('the-admin');
    assert.equal(canSeeAlbumPhoto(UPLOADER, down), true);
    assert.equal(canSeeAlbumPhoto(ADMIN, down), true);
    assert.equal(canSeeAlbumPhoto(OTHER, down), false);
    assert.equal(canSeeAlbumPhoto(CAPTAIN, down), false);
    assert.equal(canSeeAlbumPhoto(null, down), false);
  });
});

describe('albumPage', () => {
  it('reads a whole positive number and falls back to the first page', () => {
    assert.equal(albumPage('3'), 3);
    assert.equal(albumPage(undefined), 1);
    for (const odd of ['0', '-2', '1.5', 'abc', '', '99999999']) {
      assert.equal(albumPage(odd), 1, odd);
    }
  });
});

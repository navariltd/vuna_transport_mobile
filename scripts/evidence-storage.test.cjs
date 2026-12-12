const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(failAt = 0) {
  const exports = {}, copied = [], removed = [];
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/evidence.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => name === '../features/evidence/types'
    ? { MAX_EVIDENCE_PHOTOS: 10 }
    : { persistPODPhoto: async (uri) => {
      copied.push(uri);
      if (copied.length === failAt) throw Error('Storage full');
      return 'saved:' + uri;
    }, removePODPhoto: (uri) => removed.push(uri) } });
  return { exports, copied, removed };
}
const photos = [1, 2].map((id) => ({ id: 'stable-' + id, uri: 'cache:' + id, filename: 'photo-' + id + '.jpg', source: 'Gallery', caption: 'Caption ' + id }));

test('copy failure removes only new document copies, never original gallery/cache files', async () => {
  const f = fixture(2);
  await assert.rejects(f.exports.persistEvidencePhotos(photos), /Storage full/);
  assert.deepEqual(f.removed, ['saved:cache:1']);
});

test('durable copies preserve immutable photo identity and reported source', async () => {
  const f = fixture();
  const saved = await f.exports.persistEvidencePhotos(photos);
  assert.equal(saved[1].uri, 'saved:cache:2');
  assert.equal(saved[1].id, 'stable-2');
  assert.equal(saved[1].caption, 'Caption 2');
  assert.equal(saved[1].source, 'Gallery');
  assert.equal(photos[1].uri, 'cache:2');
  assert.equal(f.removed.length, 0);
});

test('legacy single-photo previews survive upgrades without pretending they came from the camera', () => {
  const f = fixture();
  const old = f.exports.normalizeEvidencePhotos(undefined, 'saved:old', 'old.jpg');
  assert.equal(old.length, 1);
  assert.equal(old[0].uri, 'saved:old');
  assert.equal(old[0].source, 'Unknown');
});

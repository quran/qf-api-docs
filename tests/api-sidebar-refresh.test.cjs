const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const packageJson = require(path.join(__dirname, '..', 'package.json'));
const {
  clearGeneratedApiSidebars,
  findGeneratedSidebarFiles,
} = require(path.join(
  __dirname,
  '..',
  'scripts',
  'clear-generated-api-sidebars.js',
));

test('syncs QuranReflect and refreshes generated sidebars before generating API docs', () => {
  // A failed sync must not stop the build, so only that step has a fallback.
  assert.match(
    packageJson.scripts['gen-all'],
    /^\(node scripts\/sync-quran-reflect-content-openapi\.cjs \|\| echo '[^']+'\) && node scripts\/clear-generated-api-sidebars\.js && npx docusaurus gen-api-docs all && /,
  );
});

test('clears root and semantic-version generated sidebars only', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-sidebars-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const docsDir = path.join(tempDir, 'docs', 'example_api');
  const versionDir = path.join(docsDir, '1.2.3');
  const manualDir = path.join(docsDir, 'guides');
  const rootSidebar = path.join(docsDir, 'sidebar.js');
  const versionedSidebar = path.join(versionDir, 'sidebar.js');
  const manualSidebar = path.join(manualDir, 'sidebar.js');

  fs.mkdirSync(versionDir, { recursive: true });
  fs.mkdirSync(manualDir, { recursive: true });
  fs.writeFileSync(rootSidebar, 'module.exports = [];\n');
  fs.writeFileSync(versionedSidebar, 'module.exports = [];\n');
  fs.writeFileSync(manualSidebar, 'module.exports = [];\n');

  assert.deepEqual(findGeneratedSidebarFiles([docsDir]), [
    rootSidebar,
    versionedSidebar,
  ]);
  assert.deepEqual(clearGeneratedApiSidebars([docsDir]), [
    rootSidebar,
    versionedSidebar,
  ]);
  assert.equal(fs.existsSync(rootSidebar), false);
  assert.equal(fs.existsSync(versionedSidebar), false);
  assert.equal(fs.existsSync(manualSidebar), true);
});

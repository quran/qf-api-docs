const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateLlmsTxt } = require('../plugins/llms-txt-plugin');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('documents legacy api.quran.com and api.qurancdn.com deprecation in llms.txt before OpenAPI Specifications', () => {
  const { content } = generateLlmsTxt(path.join(root, 'docs'));
  assert.equal(read('static/llms.txt'), content);
  assert.ok(content.includes('## Legacy API Deprecation'));
  assert.ok(content.includes('https://api.quran.com/api/v4/...'));
  assert.ok(content.includes('https://api.qurancdn.com/api/v4/...'));
  assert.ok(content.includes('RFC 9745'));
  assert.ok(content.includes('https://apis.quran.foundation/content/api/v4'));
  assert.ok(content.includes('https://api-docs.quran.foundation/docs/quickstart/migration/'));
  assert.ok(
    content.indexOf('## Legacy API Deprecation') <
      content.indexOf('## OpenAPI Specifications'),
  );
});

test('marks legacy hosts as deprecated across quickstart, migration, updates, review prompt, and agent skill', () => {
  const migration = read('docs/quickstart/migration.md');
  assert.match(migration, /:::caution Deprecated legacy endpoints/u);
  assert.match(migration, /2026-12-01/u);
  assert.match(migration, /Deprecation: @1796083200/u);
  assert.match(migration, /no sunset date announced yet/iu);
  assert.match(migration, /api\.quran\.com/u);
  assert.match(migration, /api\.qurancdn\.com/u);

  for (const file of [
    'docs/quickstart/index.md',
    'docs/quickstart/manual-authentication.md',
    'docs/updates/index.md',
    'static/agent-prompts/qf-review-existing-integration.md',
    'static/.well-known/agent-skills/quran-foundation-api-docs/SKILL.md',
  ]) {
    const doc = read(file);
    assert.match(doc, /deprecated/iu, `${file} should explicitly label legacy hosts as deprecated`);
    assert.match(doc, /api\.quran\.com/u, `${file} should mention api.quran.com`);
    assert.match(doc, /api\.qurancdn\.com/u, `${file} should mention api.qurancdn.com`);
  }
});

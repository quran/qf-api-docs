const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateLlmsTxt } = require('../plugins/llms-txt-plugin');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const wording = 'The prelive environment is for testing and development only. Its Quran content dataset includes only Al-Fatihah (surah 1) and Al-Baqarah (surah 2). Test content requests using these surahs. For the complete 114-surah Quran dataset, use the production environment — default Production Content read permissions are granted immediately when you create a Backend/server or API access only app in Developer Console, with no manual approval wait.';

test('documents the same prelive Content API limitation at all four entry points', () => {
  const spec = JSON.parse(read('openAPI/content/v4.json'));
  const { content } = generateLlmsTxt(path.join(root, 'docs'));
  for (const document of [
    read('docs/quickstart/index.md'),
    read('docs/tutorials/faq.mdx'),
    spec.info.description,
    content,
  ]) {
    assert.ok(document.includes(wording));
  }
  assert.equal(read('static/llms.txt'), content);
  assert.ok(content.indexOf(wording) < content.indexOf('## OpenAPI Specifications'));
  assert.match(
    spec.servers.find((server) => server.url === 'https://apis-prelive.quran.foundation/content/api/v4').description,
    /testing and development only; Quran content is limited to Al-Fatihah \(surah 1\) and Al-Baqarah \(surah 2\)/,
  );
});

test('scopes the troubleshooting answer to Content APIs rather than User APIs', () => {
  const faq = read('docs/tutorials/faq.mdx');
  assert.match(faq, /^### Why is content unavailable for surahs 3–114 in prelive\?$/m);
  assert.match(faq, /This limitation applies to Quran content in the Content API, not to User-related APIs\./);
});

test('does not claim default Production Content access requires waiting for manual approval', () => {
  for (const file of [
    'docs/quickstart/index.md',
    'docs/quickstart/manual-authentication.md',
    'docs/quickstart/migration.md',
    'docs/sdk/javascript/index.mdx',
    'docs/sdk/javascript/server-quickstart.mdx',
    'docs/sdk/python/authentication.mdx',
    'docs/tutorials/faq.mdx',
    'docs/tutorials/content-sync/getting-started.mdx',
    'plugins/llms-txt-plugin.js',
    'static/llms.txt',
    'static/.well-known/agent-skills/quran-foundation-api-docs/SKILL.md',
  ]) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /after production access is approved|only after production permissions are (?:approved|granted)|approved production access/i,
      `${file} should not claim default Production Content access requires waiting for approval`,
    );
    assert.match(
      content,
      /no manual approval wait/i,
      `${file} should clarify immediate default Production Content read access`,
    );
  }
});

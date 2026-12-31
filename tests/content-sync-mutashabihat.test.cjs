const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { paths, components: { schemas } } = require('../openAPI/content/v4.json');

const sync = paths['/resources/sync'].get;
const snapshot = paths['/resources/snapshots/{resource_group}/{id}'].get;
const response = operation => operation.responses[200].content['application/json'];
const readDoc = file => fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8');
const copy = response(snapshot).examples.mutashabihat_snapshot.value;
const [mutation] = response(sync).examples.mutashabihat_row_update_page.value.sync.mutations;
const schema = schemas.ContentSyncMutashabihatGroupRecord;
const [phrase] = copy.records;
const withoutType = ({ record_type, ...row }) => row;
const tutorialSection = readDoc('tutorials/content-sync/full-copies-and-recovery.mdx')
  .split('### Mutashabihat Records')[1]
  .split('\n### ')[0];
const codeBlock = language => tutorialSection.split(`\`\`\`${language}\n`)[1].split('```')[0];

test('the group and its record type are documented', () => {
  assert.ok(schemas.ContentSyncResourceGroup.enum.includes('mutashabihat'));
  assert.ok(schemas.ContentSyncRecordType.enum.includes('mutashabihat_group'));
  assert.match(
    snapshot.parameters.find(param => param.name === 'resource_group').description,
    /`mutashabihat`/,
  );
  assert.match(
    sync.parameters.find(param => param.name === 'resources').example,
    /mutashabihat:1/,
  );
});

test('the snapshot example matches the schema and its own counts', () => {
  assert.equal(copy.resource_id, 1);
  assert.equal(copy.resource_content_id, null);
  assert.deepEqual(Object.keys(withoutType(phrase)).sort(), [...schema.required].sort());
  // Only the pairs of similar_wording:1 have differences.
  assert.deepEqual(
    [...Object.keys(phrase), 'differences'].sort(),
    Object.keys(schema.properties).sort(),
  );
  assert.equal(phrase.verse_count, phrase.members.length);
  assert.equal(
    phrase.occurrence_count,
    phrase.members.reduce((sum, member) => sum + member.phrase_ranges.length, 0),
  );
  assert.equal(phrase.source_count, phrase.books.length);
  const { verse_id, word_from, word_to } = phrase.phrase;
  const home = phrase.members.find(member => member.verse_id === verse_id);
  assert.deepEqual(home.phrase_ranges, [{ word_from, word_to }]);
});

test('kind accepts values that are added later', () => {
  assert.equal(schema.properties.kind.type, 'string');
  assert.equal(schema.properties.kind.enum, undefined);
});

test('a row update carries the complete row, with its type on the mutation only', () => {
  assert.equal(mutation.type, 'ROW_UPDATE');
  assert.equal(mutation.resource_group, 'mutashabihat');
  assert.equal(mutation.record_type, 'mutashabihat_group');
  assert.equal(mutation.record_key, String(phrase.id));
  assert.deepEqual(Object.keys(mutation.data).sort(), Object.keys(withoutType(phrase)).sort());
});

test('both generated API versions show the examples', () => {
  for (const version of ['', '4.0.0/']) {
    for (const [operation, example] of [[sync, 'Mutashabihat phrase update'], [snapshot, 'Phrases that verses share, with one record shown']]) {
      const page = readDoc(`content_apis_versioned/${version}${operation.operationId}.api.mdx`);
      assert.ok(page.includes(example), `${version}${operation.operationId}`);
    }
  }
});

test('the guide shows the snapshot row and code that finds the phrases of a verse', () => {
  assert.deepEqual(JSON.parse(codeBlock('json')), copy.records);

  // Words named after their positions, so the output shows which ones the code picks.
  const words = Array.from({ length: 9 }, (_, i) => ({ position: i + 1, text_qpc_hafs: `w${i + 1}` }));
  const printed = [];
  const run = new Function('records', 'wordsByVerse', 'console', codeBlock('js'));
  const common = { ...phrase, id: 1, level: 3 };
  const unknown = { ...phrase, id: 2, kind: 'later_kind' };
  const longer = { ...phrase, id: 3, verse_count: 9, phrase: { ...phrase.phrase, word_to: 3 } };
  run(
    [longer, common, unknown, phrase],
    new Map([[1163, words]]),
    { log: (...values) => printed.push(values) },
  );
  assert.deepEqual(printed, [
    ['w2 w3 w4 w5 w6', ['2:3', '8:3']],
    ['w2 w3', ['2:3', '8:3']],
  ]);
});

test('the SDK pages show the offline copy', () => {
  assert.match(readDoc('sdk/javascript/resources.mdx'), /resources: "mutashabihat:1"/);
  assert.match(readDoc('sdk/python/resources.mdx'), /"resources": "mutashabihat:1"/);
});

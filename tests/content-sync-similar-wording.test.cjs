const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { paths, components: { schemas } } = require('../openAPI/content/v4.json');

const operation = route => paths[route].get;
const response = route => operation(route).responses[200].content['application/json'];
const readDoc = file => fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8');
const snapshotRoute = '/resources/snapshots/{resource_group}/{id}';
const copy = response(snapshotRoute).examples.similar_wording_snapshot.value;
const [pair] = copy.records;
const listed = response('/mutashabihat/by_key/{verse_key}').examples.similar_wording.value;
const { group } = response('/mutashabihat/groups/{id}').examples.similar_wording.value;
const tutorialSection = readDoc('tutorials/content-sync/full-copies-and-recovery.mdx')
  .split('### Similar Wording Records')[1]
  .split('\n### ')[0];
const codeBlock = language => tutorialSection.split(`\`\`\`${language}\n`)[1].split('```')[0];

test('the group is documented where the groups are listed', () => {
  assert.ok(schemas.ContentSyncResourceGroup.enum.includes('similar_wording'));
  const param = (route, name) => operation(route).parameters.find(item => item.name === name);
  assert.match(param(snapshotRoute, 'resource_group').description, /`similar_wording`/);
  assert.match(param('/resources/sync', 'resources').example, /mutashabihat:1;.*similar_wording:1/);
});

test('snapshots and mutations of the group have the typed record', () => {
  const variants = name => {
    const { oneOf, anyOf } = schemas[name];
    return oneOf ?? anyOf;
  };
  const typed = variant => variant.properties?.resource_group.enum?.includes('similar_wording');
  const record = '#/components/schemas/ContentSyncMutashabihatGroupRecord';

  const [snapshotVariant, ...others] = variants('ContentResourceSnapshot').filter(typed);
  assert.equal(others.length, 0);
  assert.equal(snapshotVariant.properties.records.items.$ref, record);
  const [change, deletion] = variants('ContentSyncMutation').filter(typed);
  assert.equal(change.properties.data.$ref, record);
  assert.deepEqual(deletion.properties.type.enum, ['ROW_DELETE']);

  for (const name of ['ContentResourceSnapshot', 'ContentSyncMutation']) {
    const other = variants(name).at(-1);
    const excluded = other.not?.properties.resource_group.enum
      ?? other.properties.resource_group.not.enum;
    assert.ok(excluded.includes('similar_wording'), name);
  }
});

test('both lists give the same wording only, unless `kinds` asks for more', () => {
  for (const route of ['/mutashabihat/by_key/{verse_key}', '/mutashabihat/groups']) {
    const kinds = operation(route).parameters.find(item => item.name === 'kinds');
    assert.equal(kinds.schema.default, 'same_wording', route);
    assert.match(kinds.description, /only when you ask for it/, route);
    assert.match(operation(route).description, /same wording only, unless `kinds` asks/, route);
  }
});

test('every example of a pair matches the schemas and marks words inside its ranges', () => {
  const record = schemas.ContentSyncMutashabihatGroupRecord;
  assert.deepEqual(Object.keys(pair).sort(), Object.keys(record.properties).sort());
  assert.equal(copy.resource_group, 'similar_wording');
  assert.equal(copy.resource_content_id, null);

  for (const example of [pair, listed.groups[0], group]) {
    assert.equal(example.kind, 'similar_wording');
    assert.equal(example.id, pair.id);
    assert.equal(example.source_count, example.books.length);
    assert.equal(example.members.length, 2);
    const keys = example.members.map(member => member.verse_key);
    assert.deepEqual(keys, ['7:122', '20:70']);
    assert.ok(example.differences.length > 0);
    const seen = new Set();
    for (const { words } of example.differences) {
      assert.deepEqual(words.map(entry => entry.verse_key), keys);
      for (const [index, { positions }] of words.entries()) {
        const [range] = example.members[index].phrase_ranges;
        for (const position of positions) {
          assert.ok(position >= range.word_from && position <= range.word_to);
          assert.ok(!seen.has(`${index}:${position}`));
          seen.add(`${index}:${position}`);
        }
      }
    }
  }
});

test('both generated API versions show the examples', () => {
  for (const version of ['', '4.0.0/']) {
    const page = readDoc(`content_apis_versioned/${version}resources-snapshot.api.mdx`);
    assert.ok(page.includes('Pairs of verses with similar wording, with one record shown'), version);
  }
});

test('the guide shows the snapshot row and code that marks the differing words', () => {
  assert.deepEqual(JSON.parse(codeBlock('json')), copy.records);

  // Words named after their positions, so the output shows which ones the code marks.
  const words = Array.from({ length: 9 }, (_, i) => ({ position: i + 1, text_qpc_hafs: `w${i + 1}` }));
  const longer = {
    ...pair,
    differences: [{
      kind: 'added_or_missing',
      words: [
        { verse_id: 1076, verse_key: '7:122', positions: [] },
        { verse_id: 2418, verse_key: '20:70', positions: [7] },
      ],
    }],
  };
  const printed = [];
  const run = new Function('records', 'wordsByVerse', 'console', codeBlock('js'));
  run(
    [{ ...pair, kind: 'later_kind' }, pair, longer],
    new Map([[1076, words], [2418, words]]),
    { log: (...values) => printed.push(values) },
  );
  assert.deepEqual(printed, [
    ['7:122', '[w1] [w2] [w3]'],
    ['20:70', '[w6] [w7] [w8]'],
    ['7:122', 'w1 w2 w3'],
    ['20:70', 'w6 [w7] w8'],
  ]);
});

test('the SDK pages show the offline copy', () => {
  for (const sdk of ['javascript', 'python']) {
    assert.match(readDoc(`sdk/${sdk}/resources.mdx`), /mutashabihat:1;similar_wording:1/);
  }
});

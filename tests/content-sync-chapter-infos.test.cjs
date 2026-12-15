const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { paths, components: { schemas } } = require('../openAPI/content/v4.json');

const catalog = paths['/resources/chapter_infos'].get;
const sync = paths['/resources/sync'].get;
const snapshot = paths['/resources/snapshots/{resource_group}/{id}'].get;
const response = operation => operation.responses[200].content['application/json'];
const readDoc = file => fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8');
const edition = response(snapshot).examples.chapter_info_snapshot.value;
const [mutation] = response(sync).examples.chapter_info_row_update_page.value.sync.mutations;

test('chapter info catalog identifies editions, credits and nullable language metadata', () => {
  const { schema, examples } = response(catalog);
  const { properties } = schema.properties.chapter_infos.items;
  for (const field of ['author_name', 'name', 'direction', 'language_code']) {
    assert.equal(properties[field].type, 'string');
    for (const item of examples.default_success.value.chapter_infos) {
      assert.ok(Object.hasOwn(item, field));
    }
  }
  assert.equal(properties.direction.nullable, true);
  assert.equal(properties.language_code.nullable, true);
  assert.match(catalog.description, /chapter_infos:<id>/);
});

test('chapter introduction snapshots and row updates share the required record schema', () => {
  const record = schemas.ContentSyncChapterInfoRecord;
  const fields = [
    'id', 'resource_content_id', 'resource_id', 'chapter_id', 'language_id',
    'language_name', 'text', 'short_text', 'source', 'updated_at',
  ].sort();
  assert.deepEqual(Object.keys(record.properties).sort(), fields);
  assert.deepEqual([...record.required].sort(), fields);
  assert.equal(record.properties.text.type, 'string');
  assert.match(record.properties.text.description, /HTML/);
  assert.deepEqual(fields.filter(key => record.properties[key].nullable), [
    'language_name', 'short_text', 'source',
  ]);
  const ref = '#/components/schemas/ContentSyncChapterInfoRecord';
  assert.ok(schemas.ContentResourceSnapshot.anyOf.some(
    branch => branch.properties?.records?.items.$ref === ref,
  ));
  assert.ok(schemas.ContentSyncMutation.anyOf.some(
    branch => branch.properties?.data?.$ref === ref,
  ));
  for (const row of [...edition.records, mutation.data]) {
    assert.deepEqual(Object.keys(row).sort(), fields);
    assert.equal(row.resource_id, edition.resource_id);
    assert.equal(row.resource_content_id, row.resource_id);
    assert.match(row.text, /<p>/);
  }
  assert.equal(edition.records[0].short_text, null);
  assert.equal(edition.records[0].source, null);
});

test('sync identifies a chapter introduction by edition and string row ID', () => {
  assert.ok(schemas.ContentSyncResourceGroup.enum.includes('chapter_infos'));
  assert.ok(schemas.ContentSyncRecordType.enum.includes('chapter_info'));
  assert.equal(edition.resource_group, 'chapter_infos');
  assert.equal(edition.resource_content_id, edition.resource_id);
  assert.equal(mutation.type, 'ROW_UPDATE');
  assert.equal(mutation.resource_group, edition.resource_group);
  assert.equal(mutation.resource_id, edition.resource_id);
  assert.equal(mutation.record_type, 'chapter_info');
  assert.equal(mutation.record_key, String(edition.records[0].id));
  assert.equal(mutation.record_key, String(mutation.data.id));
  assert.notEqual(mutation.record_key, String(mutation.data.chapter_id));
});

test('both generated API versions publish the catalog, filter and row examples', () => {
  for (const version of ['', '4.0.0/']) {
    for (const operation of [catalog, sync, snapshot]) {
      const page = readDoc(`content_apis_versioned/${version}${operation.operationId}.api.mdx`);
      const api = JSON.parse(page.match(/^api: (.+)$/m)[1]);
      assert.equal(api.description, operation.description);
      assert.deepEqual(response(api).examples, response(operation).examples);
      assert.ok(page.includes(operation.description));
      if (operation === sync) {
        const filter = api.parameters.find(param => param.name === 'resources');
        assert.ok(filter.example.includes(`chapter_infos:${edition.resource_id}`));
        const sample = page.match(/responseExample=\{(".*?")\} language=/)[1];
        const { mutations } = JSON.parse(JSON.parse(sample)).sync;
        for (const change of mutations) assert.ok(change?.resource_group);
      }
    }
  }
});

test('the tutorial shows a snapshot row and the SDK guides derive edition coverage', () => {
  const tutorial = readDoc('tutorials/content-sync/full-copies-and-recovery.mdx');
  const section = tutorial.split('### Chapter Info Records')[1].split('###')[0];
  assert.deepEqual(JSON.parse(section.split('```json')[1].split('```')[0]), edition.records[0]);
  assert.match(section, /no `record_type`/);
  assert.match(readDoc('tutorials/content-sync/client-flow.mdx'), /String\(row\.id\)/);
  assert.match(readDoc('sdk/javascript/resources.mdx'), /edition\.records\.map\(row => row\.chapterId\)/);
  assert.match(readDoc('sdk/python/resources.mdx'), /row\["chapter_id"\] for row in edition\["records"\]/);
});

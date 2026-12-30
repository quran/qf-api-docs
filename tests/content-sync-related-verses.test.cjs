const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { paths, components: { schemas } } = require('../openAPI/content/v4.json');

const sync = paths['/resources/sync'].get;
const snapshot = paths['/resources/snapshots/{resource_group}/{id}'].get;
const response = operation => operation.responses[200].content['application/json'];
const readDoc = file => fs.readFileSync(path.join(__dirname, '..', 'docs', file), 'utf8');
const copy = response(snapshot).examples.related_verses_snapshot.value;
const [mutation] = response(sync).examples.related_verses_row_update_page.value.sync.mutations;
const recordSchemas = {
  relation: schemas.ContentSyncRelationRecord,
  sub_relation: schemas.ContentSyncSubRelationRecord,
  related_verse_group: schemas.ContentSyncRelatedVerseGroupRecord,
};
const withoutType = ({ record_type, ...row }) => row;

test('the group and its three record types are documented', () => {
  assert.ok(schemas.ContentSyncResourceGroup.enum.includes('related_verses'));
  for (const type of Object.keys(recordSchemas)) {
    assert.ok(schemas.ContentSyncRecordType.enum.includes(type));
  }
  assert.match(
    snapshot.parameters.find(param => param.name === 'resource_group').description,
    /`related_verses`/,
  );
  assert.match(
    sync.parameters.find(param => param.name === 'resources').example,
    /related_verses:1/,
  );
});

test('the snapshot credits its source and has every record type in order', () => {
  assert.equal(copy.resource_content_id, null);
  assert.equal(copy.source.id, copy.resource_id);
  assert.deepEqual(copy.records.map(row => row.record_type), Object.keys(recordSchemas));
  for (const row of copy.records) {
    const schema = recordSchemas[row.record_type];
    assert.deepEqual(Object.keys(withoutType(row)).sort(), [...schema.required].sort());
    assert.deepEqual(Object.keys(row).sort(), Object.keys(schema.properties).sort());
    assert.equal(row.resource_id, copy.resource_id);
    if (row.names) assert.ok(row.names.ar);
    // A row matches one schema only, so generated clients pick the right type.
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.properties.record_type.enum, [row.record_type]);
  }
  const [relation, subRelation, group] = copy.records;
  assert.equal(subRelation.relation_id, relation.id);
  assert.equal(group.relation_id, relation.id);
  assert.equal(group.sub_relation_id, subRelation.id);
});

test('a row update carries the complete row, with its type on the mutation only', () => {
  const group = copy.records[2];
  assert.equal(mutation.type, 'ROW_UPDATE');
  assert.equal(mutation.resource_group, 'related_verses');
  assert.equal(mutation.resource_content_id, null);
  assert.equal(mutation.record_type, 'related_verse_group');
  assert.equal(mutation.record_key, String(group.id));
  assert.deepEqual(Object.keys(mutation.data).sort(), Object.keys(withoutType(group)).sort());
});

test('both generated API versions show the examples', () => {
  for (const version of ['', '4.0.0/']) {
    for (const operation of [sync, snapshot]) {
      const page = readDoc(`content_apis_versioned/${version}${operation.operationId}.api.mdx`);
      const api = JSON.parse(page.match(/^api: (.+)$/m)[1]);
      assert.equal(api.description, operation.description);
      assert.deepEqual(response(api).examples, response(operation).examples);
      assert.ok(page.includes(operation.description));
    }
  }
});

test('the guides show the snapshot rows and point to the offline copy', () => {
  const tutorial = readDoc('tutorials/content-sync/full-copies-and-recovery.mdx');
  const section = tutorial.split('### Related Verses Records')[1].split('\n### ')[0];
  assert.deepEqual(JSON.parse(section.split('```json')[1].split('```')[0]), copy.records);
  assert.match(readDoc('sdk/javascript/resources.mdx'), /resources: "related_verses:1"/);
  assert.match(readDoc('sdk/python/resources.mdx'), /"resources": "related_verses:1"/);
  for (const sdk of ['javascript', 'python']) {
    assert.match(readDoc(`sdk/${sdk}/related-verses.mdx`), /Content Sync/);
  }
  assert.match(paths['/related_verses/relations'].get.description, /related_verses:<source id>/);
});

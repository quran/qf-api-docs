const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const contentApi = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', 'openAPI', 'content', 'v4.json'),
    'utf8',
  ),
);

test('publishes Mushafs as a content sync resource group', () => {
  const resourceGroups =
    contentApi.components.schemas.ContentSyncResourceGroup.enum;
  const snapshotOperation =
    contentApi.paths['/resources/snapshots/{resource_group}/{id}'].get;
  const resourceGroupParameter = snapshotOperation.parameters.find(
    (parameter) => parameter.name === 'resource_group',
  );

  assert.ok(resourceGroups.includes('mushafs'));
  assert.match(resourceGroupParameter.description, /mushafs/);
});

test('publishes the Mushaf snapshot record contract', () => {
  const recordTypes = contentApi.components.schemas.ContentSyncRecordType.enum;
  const snapshotExamples =
    contentApi.paths['/resources/snapshots/{resource_group}/{id}'].get.responses[
      '200'
    ].content['application/json'].examples;

  for (const recordType of [
    'mushaf',
    'mushaf_page',
    'font_asset',
    'mushaf_word',
    'mushaf_line',
  ]) {
    assert.ok(recordTypes.includes(recordType));
  }

  assert.ok(snapshotExamples.mushaf_snapshot);
  const mushafSnapshot = snapshotExamples.mushaf_snapshot.value;

  assert.equal(mushafSnapshot.resource_group, 'mushafs');
  assert.deepEqual(
    mushafSnapshot.records.map((record) => record.record_type),
    ['mushaf', 'mushaf_page', 'mushaf_word', 'mushaf_line', 'mushaf_line'],
  );
  assert.equal(mushafSnapshot.records[0].mapping_mode, 'reference');
  assert.equal(mushafSnapshot.records[2].position_in_page, 1);
});

test('publishes the Mushaf line record contract', () => {
  const recordType = contentApi.components.schemas.ContentSyncRecordType;
  const mushafSnapshot =
    contentApi.paths['/resources/snapshots/{resource_group}/{id}'].get.responses[
      '200'
    ].content['application/json'].examples.mushaf_snapshot.value;
  const lineRecords = mushafSnapshot.records.filter(
    (record) => record.record_type === 'mushaf_line',
  );

  for (const record of lineRecords) {
    assert.deepEqual(Object.keys(record).sort(), [
      'id',
      'line_number',
      'line_type',
      'mushaf_id',
      'page_number',
      'record_type',
      'surah_number',
      'updated_at',
    ]);
    assert.equal(record.mushaf_id, mushafSnapshot.resource_id);
    assert.ok(
      ['surah_name', 'bismillah', 'center'].includes(
        record.line_type,
      ),
    );
    if (record.line_type === 'surah_name') {
      assert.equal(typeof record.surah_number, 'number');
    } else {
      assert.equal(record.surah_number, null);
    }
  }

  assert.deepEqual(
    lineRecords.map((record) => [record.page_number, record.line_number]),
    [
      [50, 1],
      [50, 2],
    ],
  );
  assert.match(recordType.description, /`mushaf_line`/);
  assert.match(
    recordType.description,
    /`surah_name`, `bismillah`, or `center`/,
  );
  assert.match(recordType.description, /one `RESOURCE_INVALIDATE`/);
  assert.match(recordType.description, /`line_type` is never `justified`/);
});

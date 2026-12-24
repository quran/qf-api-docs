const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (...parts) =>
  fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

const contentApi = JSON.parse(read('openAPI', 'content', 'v4.json'));

test('documents timestamp word parameters as counted from 0', () => {
  const { parameters } =
    contentApi.paths['/audio/reciters/{reciter_id}/timestamp'].get;

  for (const name of ['word', 'word_from', 'word_to']) {
    const parameter = parameters.find((item) => item.name === name);

    assert.equal(parameter.schema.minimum, 0);
    assert.match(parameter.description, /counted from 0/);
  }
});

test('documents ayah word timings on both ayah audio schemas', () => {
  for (const name of ['audiofile', 'ListSurahRecitationAudioFile']) {
    const { duration, segments } =
      contentApi.components.schemas[name].properties;

    assert.match(duration.description, /whole seconds/);
    assert.match(segments.description, /\[from, to, start_ms, end_ms\]/);
    assert.match(segments.description, /#ayah-word-timings/);
  }
});

test('credits the source of the ayah word timings next to their format', () => {
  const section = read('docs', 'api', 'field-reference.mdx').split(
    '{#ayah-word-timings}',
  )[1];

  assert.match(section, /\[word, start_ms, end_ms\]/);
  assert.match(section, /https:\/\/github\.com\/cpfair\/quran-align/);
  assert.match(section, /https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//);
  assert.match(section, /Changes were made/);
});

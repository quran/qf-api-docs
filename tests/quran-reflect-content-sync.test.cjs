'use strict';

/**
 * Tests for scripts/sync-quran-reflect-content-openapi.cjs, on small documents only.
 *
 * Nothing here compares the real v1.json and v4.json: the backend may publish v1.json first, and
 * that must not fail unrelated pull requests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  sync,
  render,
  ENDPOINTS,
  SKIPPED_FIELDS,
  TARGET_PREFIX,
} = require('../scripts/sync-quran-reflect-content-openapi.cjs');

const repoRoot = path.join(__dirname, '..');
const FEED = '/v1/posts/feed';
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema, rest = {}) => ({ 'application/json': { schema, ...rest } });

const documentWith = (prefix, operation, schemas) => ({
  openapi: '3.0.1',
  paths: Object.fromEntries(
    ENDPOINTS.map((endpoint) => [`${prefix}${endpoint}`, { get: structuredClone(operation) }]),
  ),
  components: { schemas },
});

/** v1.json: has a new parameter, a new response code, new fields and generated examples. */
const makeSource = () =>
  documentWith(
    '',
    {
      operationId: 'generated',
      summary: 'Generated summary',
      parameters: [
        { name: 'sortBy', in: 'query', description: 'New.', schema: { type: 'string' } },
        { name: 'limit', in: 'query', description: 'Limit.', schema: { type: 'number', minimum: 1 } },
      ],
      responses: {
        200: {
          description: 'Generated.',
          content: json(ref('Post'), { example: { id: 1, isEdited: true } }),
        },
        422: { description: 'Invalid query.' },
      },
    },
    {
      Post: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Generated id text.' },
          isPublic: { type: 'boolean', description: 'Generated visibility text.' },
          readsCount: { type: 'number', description: 'Reads.', example: 3 },
          isEdited: { type: 'boolean', default: false },
          tag: ref('Tag'),
        },
        required: ['id', 'isEdited'],
      },
      Tag: { type: 'object', properties: { id: { type: 'number' }, name: { type: 'string' } } },
      Unrelated: { type: 'object' },
    },
  );

const makeTarget = () => {
  const document = documentWith(
    TARGET_PREFIX,
    {
      operationId: 'PostsController',
      summary: 'Hand-written summary',
      description: 'Hand-written description',
      parameters: [
        { name: 'limit', in: 'query', description: 'Posts per page.', schema: { type: 'number' } },
      ],
      responses: {
        200: {
          description: 'Posts.',
          content: json(ref('Post'), { examples: { one: { summary: 'One', value: { id: 101 } } } }),
        },
      },
      tags: ['Quran Reflect'],
      security: [{ 'x-auth-token': [], 'x-client-id': [] }],
      'x-qf-scopes': { anyOf: ['post.read'] },
    },
    {
      Post: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Hand-written id text.' },
          isPublic: { type: 'object', description: 'Old visibility text.', example: {} },
          oldTag: ref('OldTag'),
        },
        required: ['id'],
      },
      OldTag: { type: 'object' },
      Verse: { type: 'object', properties: { id: { type: 'number' } } },
      Orphan: { type: 'object' },
    },
  );
  document.paths['/verses'] = { get: { responses: { 200: { content: json(ref('Verse')) } } } };
  return document;
};

const feedOf = (document) => document.paths[`${TARGET_PREFIX}${FEED}`].get;
const mediaOf = (document) => feedOf(document).responses[200].content['application/json'];

test('structure comes from v1.json: parameters, response codes, fields, limits, schemas', () => {
  const { document, added } = sync(makeSource(), makeTarget());
  const { parameters, responses } = feedOf(document);
  const { Post, Tag } = document.components.schemas;

  assert.deepEqual(parameters.map(({ name }) => name), ['limit', 'sortBy']);
  assert.equal(parameters[0].schema.minimum, 1);
  assert.deepEqual(responses[422], { description: 'Invalid query.' });
  assert.deepEqual(Object.keys(Post.properties), ['id', 'isPublic', 'readsCount', 'isEdited', 'tag']);
  assert.deepEqual(Post.required, ['id', 'isEdited']);
  assert.deepEqual(Tag, makeSource().components.schemas.Tag);
  assert.deepEqual(added, ['Tag']);
});

test('the rest of the operation, other paths and the inputs do not change', () => {
  const source = makeSource();
  const target = makeTarget();
  const { document } = sync(source, target);

  for (const endpoint of ENDPOINTS) {
    const key = `${TARGET_PREFIX}${endpoint}`;
    const { parameters: _p, responses: _r, ...kept } = document.paths[key].get;
    const { parameters: _tp, responses: _tr, ...before } = makeTarget().paths[key].get;
    assert.deepEqual(kept, before);
  }
  assert.deepEqual(document.paths['/verses'], target.paths['/verses']);
  assert.deepEqual(source, makeSource());
  assert.deepEqual(target, makeTarget());
});

test('v4.json keeps its wording, and v1.json fills the gaps', () => {
  const { document } = sync(makeSource(), makeTarget());
  const { id, readsCount } = document.components.schemas.Post.properties;

  assert.equal(feedOf(document).parameters[0].description, 'Posts per page.');
  assert.equal(feedOf(document).parameters[1].description, 'New.');
  assert.equal(feedOf(document).responses[200].description, 'Posts.');
  assert.equal(id.description, 'Hand-written id text.');
  assert.deepEqual(readsCount, { type: 'number', description: 'Reads.', example: 3 });
});

test('a changed type or enum brings the whole entry from v1.json', () => {
  const source = makeSource();
  const target = makeTarget();
  for (const [document, prefix, values] of [
    [source, '', ['latest', 'popular']],
    [target, TARGET_PREFIX, ['latest']],
  ]) {
    document.paths[`${prefix}${FEED}`].get.parameters.push({
      name: 'tab',
      in: 'query',
      description: `${values.length} values`,
      schema: { type: 'string', enum: values },
    });
  }
  const { document } = sync(source, target);

  assert.deepEqual(document.components.schemas.Post.properties.isPublic, {
    type: 'boolean',
    description: 'Generated visibility text.',
  });
  assert.equal(
    feedOf(document).parameters.find(({ name }) => name === 'tab').description,
    '2 values',
  );
});

test('a field named like a schema keyword is a field, not wording', () => {
  const source = makeSource();
  const target = makeTarget();
  source.components.schemas.Post.properties.description = { type: 'string', maxLength: 5 };
  target.components.schemas.Post.properties.description = { type: 'string' };
  source.components.schemas.Post.properties.type = { type: 'string' };
  target.components.schemas.Post.properties.type = { type: 'number' };
  const { properties } = sync(source, target).document.components.schemas.Post;

  assert.deepEqual(properties.description, { type: 'string', maxLength: 5 });
  assert.equal(properties.id.description, 'Hand-written id text.');
});

test('a kept example gains new required fields that have a default', () => {
  const { document, replacedExamples } = sync(makeSource(), makeTarget());
  assert.deepEqual(mediaOf(document).examples.one.value, { id: 101, isEdited: false });
  assert.equal(Object.hasOwn(mediaOf(document), 'example'), false);
  assert.deepEqual(replacedExamples, []);
});

test('an example that no longer fits is replaced by the one in v1.json', () => {
  for (const change of [
    (source) => delete source.components.schemas.Post.properties.isEdited.default,
    (_source, target) => {
      mediaOf(target).examples.one.value.removedField = true;
    },
  ]) {
    const source = makeSource();
    const target = makeTarget();
    change(source, target);
    const { document, replacedExamples } = sync(source, target);
    assert.deepEqual(mediaOf(document).example, { id: 1, isEdited: true });
    assert.equal(Object.hasOwn(mediaOf(document), 'examples'), false);
    assert.ok(replacedExamples.includes(`GET ${TARGET_PREFIX}${FEED} 200`));
  }
});

test('the sync fails when neither example fits the schema', () => {
  const source = makeSource();
  const target = makeTarget();
  mediaOf(target).examples.one.value.id = 'text';
  source.paths[FEED].get.responses[200].content['application/json'].example.id = 'text';
  assert.throws(() => sync(source, target), /feed 200: the example does not match the schema/u);
});

test('skipped fields are left out at every depth, in `required` and in examples', () => {
  assert.ok(Object.values(SKIPPED_FIELDS).every((reason) => reason.length > 0));
  const source = makeSource();
  const { Post, Tag } = source.components.schemas;
  const names = Object.keys(SKIPPED_FIELDS);
  const example = { id: 1, isEdited: true, tag: { id: 1 } };
  for (const name of names) {
    Post.properties[name] = ref('Internal');
    Post.required.push(name);
    Tag.properties[name] = { type: 'string' };
    example[name] = {};
    example.tag[name] = 'x';
  }
  Tag.required = [...names];
  source.components.schemas.Internal = { type: 'object' };
  source.paths[FEED].get.responses[200].content['application/json'].example = example;
  const target = makeTarget();
  delete mediaOf(target).examples;

  const { document, added } = sync(source, target);
  const text = JSON.stringify(document);
  for (const name of names) assert.equal(text.includes(`"${name}"`), false, name);
  assert.deepEqual(mediaOf(document).example, { id: 1, isEdited: true, tag: { id: 1 } });
  assert.equal(Object.hasOwn(document.components.schemas.Tag, 'required'), false);
  assert.deepEqual(added, ['Tag']);
});

test('a schema another endpoint uses is not overwritten', () => {
  const target = makeTarget();
  const shared = { type: 'object', properties: { slug: { type: 'string' } } };
  target.components.schemas.Tag = shared;
  target.paths['/tags'] = { get: { responses: { 200: { content: json(ref('Tag')) } } } };

  const first = sync(makeSource(), target);
  const { schemas } = first.document.components;
  assert.deepEqual(first.renamed, ['Tag']);
  assert.deepEqual(schemas.Tag, shared);
  assert.deepEqual(schemas.QuranReflectTag, makeSource().components.schemas.Tag);
  assert.deepEqual(schemas.Post.properties.tag, ref('QuranReflectTag'));
  assert.deepEqual(sync(makeSource(), first.document).document, first.document);

  target.paths['/tags'].get.responses[404] = { content: json(ref('QuranReflectTag')) };
  target.components.schemas.QuranReflectTag = { type: 'string' };
  assert.throws(() => sync(makeSource(), target), /QuranReflectTag is taken as well/u);
});

test('a shared schema with the same content is reused', () => {
  const target = makeTarget();
  target.components.schemas.Tag = makeSource().components.schemas.Tag;
  target.paths['/tags'] = { get: { responses: { 200: { content: json(ref('Tag')) } } } };
  const { document, renamed } = sync(makeSource(), target);
  assert.deepEqual(renamed, []);
  assert.deepEqual(document.components.schemas.Post.properties.tag, ref('Tag'));
});

test('only schemas these endpoints alone used are dropped', () => {
  const alone = sync(makeSource(), makeTarget());
  assert.deepEqual(alone.dropped, ['OldTag']);
  assert.ok(alone.document.components.schemas.Orphan);

  const target = makeTarget();
  target.paths['/old'] = { get: { responses: { 200: { content: json(ref('OldTag')) } } } };
  assert.deepEqual(sync(makeSource(), target).dropped, []);
});

test('the sync fails for a missing endpoint, a missing schema or another kind of reference', () => {
  const source = makeSource();
  const target = makeTarget();
  delete source.paths[FEED];
  delete target.paths[`${TARGET_PREFIX}/v1/posts/{id}`];
  assert.throws(() => sync(source, makeTarget()), /GET \/v1\/posts\/feed is missing from v1\.json/u);
  assert.throws(
    () => sync(makeSource(), target),
    /GET \/quran-reflect\/v1\/posts\/\{id\} is missing from v4\.json/u,
  );

  const withoutTag = makeSource();
  delete withoutTag.components.schemas.Tag;
  assert.throws(() => sync(withoutTag, makeTarget()), /a schema it does not have: Tag/u);

  const withResponseRef = makeSource();
  withResponseRef.paths[FEED].get.responses[404] = { $ref: '#/components/responses/notFound' };
  assert.throws(() => sync(withResponseRef, makeTarget()), /only schema references can be copied/u);

  const orphanUser = makeTarget();
  orphanUser.components.schemas.Orphan = { items: ref('Gone') };
  assert.throws(() => sync(makeSource(), orphanUser), /something missing: .*Gone/u);
});

test('a second run changes nothing', () => {
  const { document } = sync(makeSource(), makeTarget());
  const second = sync(makeSource(), document);
  assert.deepEqual(second.document, document);
  assert.deepEqual([second.added, second.dropped, second.replacedExamples], [[], [], []]);
});

const runScript = (root, ...args) =>
  spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'sync-quran-reflect-content-openapi.cjs'), ...args],
    { encoding: 'utf8' },
  );

test('the command keeps the formatting, checks without writing and writes nothing on failure', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reflect-sync-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ['sync-quran-reflect-content-openapi.cjs', 'lib/json-schema-lite.cjs']) {
    fs.mkdirSync(path.dirname(path.join(root, 'scripts', file)), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, 'scripts', file), path.join(root, 'scripts', file));
  }
  const sourceFile = path.join(root, 'openAPI', 'user-related-apis', 'v1.json');
  const targetFile = path.join(root, 'openAPI', 'content', 'v4.json');
  for (const file of [sourceFile, targetFile]) fs.mkdirSync(path.dirname(file), { recursive: true });

  // One hand-formatted line, with characters a careless parser could trip over.
  const byHand = '"Verse": { "type": "object", "description": "a \\"{b}\\", [c]: \\\\" }';
  const target = makeTarget();
  target.components.schemas.Verse = 'BY_HAND';
  const before = `${JSON.stringify(target, null, 2).replace('"Verse": "BY_HAND"', byHand)}\n`;
  fs.writeFileSync(targetFile, before);
  fs.writeFileSync(sourceFile, JSON.stringify(makeSource()));
  const targetText = () => fs.readFileSync(targetFile, 'utf8');

  assert.equal(runScript(root, '--check').status, 1);
  assert.equal(targetText(), before);

  assert.equal(runScript(root).status, 0);
  const after = targetText();
  assert.ok(after.includes(byHand));
  assert.deepEqual(JSON.parse(after), sync(makeSource(), JSON.parse(before)).document);
  assert.equal(fs.readFileSync(sourceFile, 'utf8'), JSON.stringify(makeSource()));

  assert.equal(runScript(root, '--check').status, 0);
  assert.equal(runScript(root).status, 0);
  assert.equal(targetText(), after);

  const broken = makeSource();
  delete broken.paths[FEED];
  fs.writeFileSync(sourceFile, JSON.stringify(broken));
  const failed = runScript(root);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /missing from v1\.json/u);
  assert.equal(targetText(), after);
});

test('unchanged text is reused when a document is written', () => {
  const text = '{ "a": [1, 2],\n  "b": {"c": 1} }';
  const value = JSON.parse(text);
  assert.equal(render(value, value, text), text);
  assert.equal(
    render({ ...value, b: { c: 2 } }, value, text),
    '{\n  "a": [1, 2],\n  "b": {\n    "c": 2\n  }\n}',
  );
});

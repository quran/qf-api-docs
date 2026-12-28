'use strict';

/**
 * Tests for scripts/sync-quran-reflect-content-openapi.cjs, on small documents.
 *
 * Only the last test reads the real files. It checks that the sync can run on them, not that v4.json
 * is up to date: the backend publishes v1.json by itself, and that must not fail other pull requests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  sync: syncWith,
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

/** v1.json: has new parameters, a new response code, new fields and generated examples. */
const makeSource = () =>
  documentWith(
    '',
    {
      operationId: 'generated',
      summary: 'Generated summary',
      parameters: [
        { name: 'sortBy', in: 'query', description: 'New.', schema: { type: 'string' } },
        { name: 'limit', in: 'query', description: 'Limit.', schema: { type: 'number', maximum: 20 } },
        {
          name: 'page',
          in: 'query',
          description: 'Page, from 1.',
          schema: { type: 'number', minimum: 1, default: 1 },
        },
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

/** v4.json: behind v1.json, with text from an older version of it. */
const makeTarget = () => {
  const document = documentWith(
    TARGET_PREFIX,
    {
      operationId: 'PostsController',
      summary: 'Hand-written summary',
      description: 'Hand-written description',
      parameters: [
        { name: 'limit', in: 'query', description: 'Old limit.', schema: { type: 'number' } },
      ],
      responses: { 200: { description: 'Old.', content: json(ref('Post'), { example: {} }) } },
      tags: ['Quran Reflect'],
      security: [{ 'x-auth-token': [], 'x-client-id': [] }],
      'x-qf-scopes': { anyOf: ['post.read'] },
    },
    {
      Post: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Old id text.' },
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

const makeWording = () => [
  {
    endpoint: FEED,
    parameter: 'limit',
    replaces: {
      name: 'limit',
      in: 'query',
      description: 'Limit.',
      schema: { type: 'number', maximum: 20 },
    },
    description: 'Hand-written limit, at most 20.',
  },
  {
    endpoint: FEED,
    response: '200',
    replaces: { description: 'Generated.', content: json(ref('Post')) },
    description: 'Hand-written response.',
    examples: { one: { summary: 'One', value: { id: 101 } } },
  },
  {
    schema: 'Post',
    property: 'id',
    replaces: { type: 'number', description: 'Generated id text.' },
    description: 'Hand-written id text.',
    example: 7,
  },
];

const sync = (source, target, wording = makeWording()) => syncWith(source, target, wording);
const feedOf = (document) => document.paths[`${TARGET_PREFIX}${FEED}`].get;
const mediaOf = (document) => feedOf(document).responses[200].content['application/json'];

test('structure comes from v1.json: parameters, response codes, fields, limits, schemas', () => {
  const { document, added } = sync(makeSource(), makeTarget());
  const { parameters, responses } = feedOf(document);
  const { Post, Tag } = document.components.schemas;

  assert.deepEqual(parameters.map(({ name }) => name), ['limit', 'sortBy', 'page']);
  assert.equal(parameters[0].schema.maximum, 20);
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

test('`deprecated` follows v1.json, and an unknown operation key gives a warning', () => {
  const source = makeSource();
  source.paths[FEED].get.deprecated = true;
  const first = sync(source, makeTarget());
  assert.equal(feedOf(first.document).deprecated, true);
  assert.deepEqual(first.warnings, []);

  const second = sync(makeSource(), first.document);
  assert.equal(Object.hasOwn(feedOf(second.document), 'deprecated'), false);

  source.paths[FEED].get.requestBody = {};
  assert.deepEqual(sync(source, makeTarget()).warnings, [
    'not copied: /v1/posts/feed has "requestBody" in v1.json',
  ]);
});

test('hand-written wording survives, and all other text comes from v1.json', () => {
  const { document, warnings } = sync(makeSource(), makeTarget());
  const { id, isPublic } = document.components.schemas.Post.properties;
  const [limit, sortBy] = feedOf(document).parameters;

  assert.equal(limit.description, 'Hand-written limit, at most 20.');
  assert.equal(feedOf(document).responses[200].description, 'Hand-written response.');
  assert.deepEqual(id, { type: 'number', description: 'Hand-written id text.', example: 7 });
  assert.equal(sortBy.description, 'New.');
  assert.deepEqual(isPublic, { type: 'boolean', description: 'Generated visibility text.' });
  assert.deepEqual(warnings, []);
});

test('later changes in v1.json arrive, also where an earlier run copied the old text', () => {
  const { document: first } = sync(makeSource(), makeTarget());
  const source = makeSource();
  const page = source.paths[FEED].get.parameters.find(({ name }) => name === 'page');
  page.description = 'Page, from 2 to 9.';
  Object.assign(page.schema, { minimum: 2, maximum: 9, default: 3 });
  Object.assign(source.components.schemas.Post.properties.readsCount, {
    description: 'New reads text.',
    example: 4,
  });

  const { document } = sync(source, first);
  assert.deepEqual(
    feedOf(document).parameters.find(({ name }) => name === 'page'),
    page,
  );
  assert.deepEqual(document.components.schemas.Post.properties.readsCount, {
    type: 'number',
    description: 'New reads text.',
    example: 4,
  });
  assert.equal(document.components.schemas.Post.properties.id.description, 'Hand-written id text.');
});

test('wording is not used when anything it replaced has changed in v1.json, except examples', () => {
  const replaces = {
    name: 'tab',
    in: 'query',
    description: 'v1 text',
    schema: { type: 'array', items: { type: 'string' } },
  };
  const wording = [{ endpoint: FEED, parameter: 'tab', replaces, description: 'Hand-written.' }];
  const syncTab = (change, schemaChange) => {
    const tab = { ...replaces, ...change, schema: { ...replaces.schema, ...schemaChange } };
    const source = makeSource();
    source.paths[FEED].get.parameters.push(tab);
    const { document, warnings } = sync(source, makeTarget(), wording);
    const synced = feedOf(document).parameters.find(({ name }) => name === 'tab');
    return { synced, tab, warnings };
  };

  const examples = [{ example: ['x'] }, { items: { type: 'string', example: 'z' } }];
  for (const change of [[], examples]) {
    const { synced, tab, warnings } = syncTab(...change);
    assert.deepEqual(synced, { ...tab, description: 'Hand-written.' });
    assert.deepEqual(warnings, []);
  }

  const changes = [
    [{ description: 'v1 text. Drafts are left out.' }],
    [{ required: true }],
    [{}, { maxItems: 3 }],
    [{}, { nullable: true }],
    [{}, { items: { type: 'string', format: 'uuid' } }],
    [{}, { items: { type: 'string', pattern: '^a' } }],
    [{}, { properties: { example: { type: 'string' } } }],
  ];
  for (const change of changes) {
    const { synced, tab, warnings } = syncTab(...change);
    assert.deepEqual(synced, tab);
    assert.deepEqual(warnings, ['wording not used: /v1/posts/feed tab has changed in v1.json']);
  }
});

test('wording for something that is gone only gives a warning', () => {
  const { warnings } = sync(makeSource(), makeTarget(), [
    { schema: 'Post', property: 'gone', replaces: {}, description: 'x' },
    { schema: 'Gone', property: 'id', replaces: {}, description: 'x' },
    { endpoint: FEED, parameter: 'gone', replaces: {}, description: 'x' },
    { endpoint: FEED, response: '418', replaces: {}, description: 'x' },
  ]);
  assert.deepEqual(warnings, [
    'wording not used: Post gone is not in v1.json',
    'wording not used: Gone id is not in v1.json',
    'wording not used: /v1/posts/feed gone is not in v1.json',
    'wording not used: /v1/posts/feed 418 is not in v1.json',
  ]);
});

test('a hand-written example gains new required fields that have a default', () => {
  const { document } = sync(makeSource(), makeTarget());
  assert.deepEqual(mediaOf(document).examples.one.value, { id: 101, isEdited: false });
  assert.equal(Object.hasOwn(mediaOf(document), 'example'), false);
});

test('a hand-written example that does not fit gives way to the one in v1.json', () => {
  const source = makeSource();
  delete source.components.schemas.Post.properties.isEdited.default;
  const wording = makeWording();
  wording[1].examples.one.value = { id: 101, isEdited: false, removedField: true };

  for (const result of [sync(source, makeTarget()), sync(makeSource(), makeTarget(), wording)]) {
    assert.deepEqual(mediaOf(result.document).example, { id: 1, isEdited: true });
    assert.equal(Object.hasOwn(mediaOf(result.document), 'examples'), false);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /example not used: \/v1\/posts\/feed 200/u);
  }
});

/** The warnings for a feed response in v1.json with this schema and example. */
const exampleWarnings = (schema, example) => {
  const source = makeSource();
  source.paths[FEED].get.responses[200].content = json(schema, { example });
  return sync(source, makeTarget(), []).warnings.join();
};

test('examples of combined schemas are checked against all their parts', () => {
  const post = { id: 1, isEdited: true };
  const extra = { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] };
  const cases = [
    [{ allOf: [ref('Post'), extra] }, { ...post, note: 'a' }],
    [{ anyOf: [extra, { allOf: [ref('Post')] }] }, post],
    [{ oneOf: [extra, { allOf: [ref('Post')] }] }, post],
  ];
  for (const [schema, example] of cases) {
    assert.equal(exampleWarnings(schema, example), '');
    assert.match(exampleWarnings(schema, { ...example, gone: 1 }), /no field "gone"/u);
  }
});

test('`additionalProperties` of a schema decides which other fields an example may have', () => {
  const schemaWith = (additionalProperties) => ({
    type: 'object',
    properties: { id: { type: 'number' } },
    additionalProperties,
  });
  assert.equal(exampleWarnings(schemaWith(true), { id: 1, other: 'a' }), '');
  assert.equal(exampleWarnings(schemaWith({ type: 'number' }), { id: 1, other: 2 }), '');
  assert.match(exampleWarnings(schemaWith({ type: 'number' }), { id: 1, other: 'a' }), /not used/u);
  assert.match(exampleWarnings(schemaWith(false), { id: 1, other: 2 }), /not used/u);
});

test('the response gets no example when neither one fits the schema', () => {
  const source = makeSource();
  const wording = makeWording();
  wording[1].examples.one.value.id = 'text';
  source.paths[FEED].get.responses[200].content['application/json'].example.id = 'text';

  const { document, warnings } = sync(source, makeTarget(), wording);
  assert.deepEqual(mediaOf(document), { schema: ref('Post') });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /example not used: \/v1\/posts\/feed 200/u);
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

  const { document, added } = sync(source, makeTarget(), []);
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
  assert.deepEqual([second.added, second.dropped], [[], []]);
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
  const wording = [...makeWording(), { schema: 'Post', property: 'gone', replaces: {} }];
  fs.writeFileSync(
    path.join(root, 'scripts', 'quran-reflect-content-wording.json'),
    JSON.stringify(wording),
  );
  const targetText = () => fs.readFileSync(targetFile, 'utf8');

  assert.equal(runScript(root, '--check').status, 1);
  assert.equal(targetText(), before);

  const written = runScript(root);
  assert.equal(written.status, 0);
  assert.match(written.stderr, /wording not used: Post gone/u);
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

test('the sync runs on the real files', () => {
  const read = (...parts) => JSON.parse(fs.readFileSync(path.join(repoRoot, ...parts), 'utf8'));
  const v1 = read('openAPI', 'user-related-apis', 'v1.json');
  const v4 = read('openAPI', 'content', 'v4.json');
  const wording = read('scripts', 'quran-reflect-content-wording.json');

  assert.doesNotThrow(() => syncWith(v1, v4, wording));
});

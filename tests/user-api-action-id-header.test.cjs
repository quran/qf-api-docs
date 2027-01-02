const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..');

const USER_API_SPECS = [
  'openAPI/user-related-apis/v1.json',
  'openAPI/user-related-apis/pre-live/v1.json',
];

const UUID_V4_LOWERCASE_PATTERN =
  '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
const UUID_V4_LOWERCASE_REGEX = new RegExp(UUID_V4_LOWERCASE_PATTERN);

const PARAM_KEY = 'XActionIdHeader';
const PARAM_REF = `#/components/parameters/${PARAM_KEY}`;

const SUPPORTED_OPERATIONS = [
  ['/v1/bookmarks', 'post'],
  ['/v1/reading-bookmarks', 'post'],
  ['/v1/collections', 'post'],
  ['/v1/collections/{collectionId}/bookmarks', 'post'],
  ['/v1/notes', 'post'],
  ['/v1/notes/{noteId}', 'patch'],
  ['/v1/notes/{noteId}/publish', 'post'],
  ['/v1/goals', 'post'],
  ['/v1/activity-days', 'post'],
  ['/v1/reading-sessions', 'post'],
  ['/v1/sync', 'post'],
  ['/v1/posts', 'post'],
  ['/v1/comments', 'post'],
];

const SUPPORTED_KEYS = new Set(
  SUPPORTED_OPERATIONS.map(([routePath, method]) => `${method.toUpperCase()} ${routePath}`),
);

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

const readSpec = (relativePath) =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));

test('defines a reusable optional lowercase UUIDv4 x-action-id header parameter in both User API specs', () => {
  for (const specPath of USER_API_SPECS) {
    const spec = readSpec(specPath);
    const param = spec.components?.parameters?.[PARAM_KEY];

    assert.ok(param, `${specPath} must define components.parameters.${PARAM_KEY}`);
    assert.equal(param.name, 'x-action-id', `${specPath} header name must be x-action-id`);
    assert.equal(param.in, 'header', `${specPath} parameter must be in header`);
    assert.equal(param.required, false, `${specPath} x-action-id must be optional`);
    assert.deepEqual(
      param.schema,
      {
        type: 'string',
        format: 'uuid',
        pattern: UUID_V4_LOWERCASE_PATTERN,
      },
      `${specPath} x-action-id schema must enforce canonical lowercase RFC 4122 UUIDv4`,
    );
    assert.match(
      param.example,
      UUID_V4_LOWERCASE_REGEX,
      `${specPath} x-action-id example must match the lowercase UUIDv4 pattern`,
    );
  }
});

test('attaches x-action-id strictly to all Auth and QuranReflect write endpoints supported by users-backend#2749', () => {
  for (const specPath of USER_API_SPECS) {
    const spec = readSpec(specPath);
    const attached = [];

    for (const [routePath, pathItem] of Object.entries(spec.paths ?? {})) {
      for (const [method, operation] of Object.entries(pathItem ?? {})) {
        if (!HTTP_METHODS.has(method) || !operation || typeof operation !== 'object') {
          continue;
        }
        const parameters = Array.isArray(operation.parameters) ? operation.parameters : [];
        const matchingRefs = parameters.filter(
          (param) =>
            param.$ref === PARAM_REF ||
            (param.in === 'header' && param.name?.toLowerCase() === 'x-action-id'),
        );

        const opKey = `${method.toUpperCase()} ${routePath}`;
        if (matchingRefs.length > 0) {
          assert.equal(
            matchingRefs.length,
            1,
            `${specPath} ${opKey} must not duplicate x-action-id`,
          );
          assert.deepEqual(
            matchingRefs[0],
            { $ref: PARAM_REF },
            `${specPath} ${opKey} must reference reusable ${PARAM_REF}`,
          );
          attached.push(opKey);
        }
      }
    }

    assert.deepEqual(
      attached.sort(),
      [...SUPPORTED_KEYS].sort(),
      `${specPath} x-action-id coverage must match users-backend#2749 write endpoints exactly`,
    );
  }
});

test('documents single-mutation x-action-id propagation on POST /v1/sync and body aliases on QR create DTOs', () => {
  for (const specPath of USER_API_SPECS) {
    const spec = readSpec(specPath);

    const syncDescription = spec.paths['/v1/sync']?.post?.description ?? '';
    assert.match(
      syncDescription,
      /x-action-id[\s\S]*single mutation/iu,
      `${specPath} POST /v1/sync must explain single-mutation x-action-id propagation`,
    );

    for (const dtoName of ['CreatePostDto', 'CreateCommentDto']) {
      const dto = spec.components?.schemas?.[dtoName];
      assert.ok(dto, `${specPath} must include ${dtoName}`);
      const required = new Set(dto.required ?? []);

      for (const fieldName of ['action_id', 'actionId']) {
        assert.equal(
          required.has(fieldName),
          false,
          `${specPath} ${dtoName}.${fieldName} must remain optional`,
        );
        const prop = dto.properties?.[fieldName];
        assert.ok(prop, `${specPath} ${dtoName} must document optional ${fieldName}`);
        assert.equal(prop.type, 'string');
        assert.equal(prop.format, 'uuid');
        assert.equal(prop.pattern, UUID_V4_LOWERCASE_PATTERN);
        assert.match(prop.example, UUID_V4_LOWERCASE_REGEX);
      }
    }
  }
});

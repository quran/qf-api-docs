#!/usr/bin/env node
/**
 * Copy the public QuranReflect read endpoints from the User API document to the Content API one.
 *
 * Five QuranReflect endpoints are documented twice. `openAPI/user-related-apis/v1.json` is
 * generated from the backend and replaced on every production deploy. `openAPI/content/v4.json` is
 * edited by hand, so its copy of these endpoints falls behind. This script takes the parameters,
 * the responses, the schemas they need and the `deprecated` flag from v1.json and writes them to
 * v4.json.
 *
 * What stays as it is in v4.json: everything else on these five operations (`summary`,
 * `description`, `tags`, `operationId`, `security`, `servers`, `x-qf-scopes`), every other path,
 * every schema another operation uses, and the order of keys. v1.json is only read.
 *
 * All the rest follows v1.json on every run, so an edit to it in v4.json does not last. The only
 * exception is the wording people wrote for the Content API: it lives in
 * `quran-reflect-content-wording.json`, next to this file. Each entry there names one parameter,
 * response or schema property and gives its `description`, `example` or `examples`. `replaces` is
 * the v1.json entry it was written for, without examples. When anything in it is different in
 * v1.json now, also the text, the script uses v1.json and prints a warning. Then check the new
 * v1.json entry, and update or remove the wording.
 *
 * A response example must match the schema. When a hand-written one does not, the script first adds
 * missing required fields that have a default value, then uses the example in v1.json with a
 * warning. When that one does not match either, the response gets no example.
 *
 * Fields in SKIPPED_FIELDS are never copied, at any depth.
 *
 * `yarn gen-all` runs this first, so every build of the docs site shows the current v1.json, even
 * when the committed v4.json is older. If it fails, the build goes on with the committed v4.json,
 * and the test for the real files fails in CI.
 *
 * Run:
 *   node scripts/sync-quran-reflect-content-openapi.cjs
 *   node scripts/sync-quran-reflect-content-openapi.cjs --check     (fails when v4.json is behind)
 */

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { validate } = require('./lib/json-schema-lite.cjs');

const repoRoot = path.join(__dirname, '..');
const sourcePath = path.join(repoRoot, 'openAPI', 'user-related-apis', 'v1.json');
const targetPath = path.join(repoRoot, 'openAPI', 'content', 'v4.json');
const wordingPath = path.join(__dirname, 'quran-reflect-content-wording.json');

const TARGET_PREFIX = '/quran-reflect';
const ENDPOINTS = [
  '/v1/posts/feed',
  '/v1/posts/{id}',
  '/v1/posts/user-posts/{id}',
  '/v1/posts/{id}/comments',
  '/v1/posts/{id}/all-comments',
];

// Fields that v1.json has but the public Content API reference must not show, with the reason.
const SKIPPED_FIELDS = {
  editSource: 'internal: which Quran Foundation app last edited the post',
  media: 'wrong type in v1.json: it says string, production returns an array of objects',
  metadata: 'internal: which Quran Foundation app created the post',
  moderationEvasionSuspected: 'moderation: marks a comment that may try to avoid moderation',
  privacySource: 'internal: which Quran Foundation app last changed the privacy of the post',
  pushedUpAt: 'moderation: when a moderator pushed the post up, or 1970-01-01 when nobody did',
  reviewStatus: 'moderation: whether a moderator has reviewed the post',
};

// Operation keys that v4.json keeps. The script warns about a key that is in neither list.
const KEPT_KEYS = [
  'summary',
  'description',
  'tags',
  'operationId',
  'security',
  'servers',
  'x-qf-scopes',
];
const COPIED_KEYS = ['parameters', 'responses', 'deprecated'];

const MEDIA_TYPE = 'application/json';
const SCHEMA_REF = '#/components/schemas/';
// Used when v4.json already has a different schema with the same name for another endpoint.
const RENAME_PREFIX = 'QuranReflect';

const normalizeEol = (text) => text.split('\r\n').join('\n');
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSkipped = (name) => Object.hasOwn(SKIPPED_FIELDS, name);
const isRef = (value) => typeof value === 'string' && value.startsWith('#/');
const mapValues = (object, change) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));

/** Copy a node without the skipped fields: in `properties`, in `required` and inside examples. */
const withoutSkipped = (node, inExample = false) => {
  if (Array.isArray(node)) return node.map((item) => withoutSkipped(item, inExample));
  if (!isObject(node)) return node;

  const result = {};
  for (const [key, value] of Object.entries(node)) {
    if (inExample) {
      if (!isSkipped(key)) result[key] = withoutSkipped(value, true);
    } else if (key === 'properties' && isObject(value)) {
      result[key] = {};
      for (const [name, schema] of Object.entries(value)) {
        if (!isSkipped(name)) result[key][name] = withoutSkipped(schema);
      }
    } else if (key === 'required' && Array.isArray(value)) {
      const names = value.filter((name) => !isSkipped(name));
      // OpenAPI 3.0 does not allow an empty `required` list.
      if (names.length > 0) result[key] = names;
    } else {
      result[key] = withoutSkipped(value, key === 'example' || key === 'examples');
    }
  }
  return result;
};

/** Every local reference in a node, as written (`#/components/schemas/Name`). */
const refsIn = (node, found = new Set()) => {
  if (isRef(node)) found.add(node);
  else if (node && typeof node === 'object') {
    for (const value of Object.values(node)) refsIn(value, found);
  }
  return found;
};

/** Names of all schemas a node uses, directly or through other schemas. */
const schemasUsedBy = (node, lookup, names = new Set()) => {
  for (const ref of refsIn(node)) {
    if (!ref.startsWith(SCHEMA_REF)) continue;
    const name = ref.slice(SCHEMA_REF.length);
    if (names.has(name)) continue;
    names.add(name);
    schemasUsedBy(lookup(name), lookup, names);
  }
  return names;
};

const renameRefs = (node, renamed) => {
  if (isRef(node)) {
    const name = node.slice(SCHEMA_REF.length);
    return node.startsWith(SCHEMA_REF) && renamed.has(name)
      ? `${SCHEMA_REF}${RENAME_PREFIX}${name}`
      : node;
  }
  if (Array.isArray(node)) return node.map((item) => renameRefs(item, renamed));
  if (!isObject(node)) return node;
  return mapValues(node, (value) => renameRefs(value, renamed));
};

/** Take the content of `next` in the key order of `previous`; new keys go last. */
const inOrderOf = (next, previous) => {
  if (Array.isArray(next)) return next.map((item, index) => inOrderOf(item, previous?.[index]));
  if (!isObject(next)) return next;
  const known = isObject(previous) ? previous : {};
  const keys = new Set([
    ...Object.keys(known).filter((key) => Object.hasOwn(next, key)),
    ...Object.keys(next),
  ]);
  return Object.fromEntries([...keys].map((key) => [key, inOrderOf(next[key], known[key])]));
};

/** The same for a parameter list, where a parameter is known by its place and name. */
const parametersInOrderOf = (next, previous = []) => {
  const rank = (parameter) => {
    const index = previous.findIndex(
      (item) => item.in === parameter.in && item.name === parameter.name,
    );
    return index === -1 ? previous.length : index;
  };
  return [...next]
    .sort((a, b) => rank(a) - rank(b))
    .map((parameter) => inOrderOf(parameter, previous[rank(parameter)]));
};

const withoutExamples = (node) => {
  if (Array.isArray(node)) return node.map(withoutExamples);
  if (!isObject(node)) return node;
  const { example: _example, examples: _examples, properties, ...rest } = node;
  const result = mapValues(rest, withoutExamples);
  // Apart from the rest, because a field may be called `example`.
  if (properties) result.properties = mapValues(properties, withoutExamples);
  return result;
};

/** The parameter, response or schema property a wording entry is about. */
const findPlace = (document, { schema, property, endpoint, parameter, response }) => {
  if (schema) return document.components.schemas[schema]?.properties?.[property];
  const operation = document.paths[endpoint]?.get;
  if (parameter) return operation?.parameters?.find(({ name }) => name === parameter);
  return operation?.responses[response];
};

/** Put the hand-written wording into the document. Returns a warning for each unusable entry. */
const applyWording = (document, wording) => {
  const warnings = [];
  for (const { replaces, description, example, examples, ...place } of wording) {
    const node = findPlace(document, place);
    if (!node || !isDeepStrictEqual(withoutExamples(node), replaces)) {
      const reason = node ? 'has changed in v1.json' : 'is not in v1.json';
      warnings.push(`wording not used: ${Object.values(place).join(' ')} ${reason}`);
      continue;
    }
    if (description !== undefined) node.description = description;
    if (example !== undefined) node.example = example;
    if (examples) {
      // `example` and `examples` exclude each other.
      delete node.content[MEDIA_TYPE].example;
      node.content[MEDIA_TYPE].examples = examples;
    }
  }
  return warnings;
};

const resolveSchema = (schema, schemas) =>
  schema?.$ref ? schemas[schema.$ref.slice(SCHEMA_REF.length)] : schema;

/** Add the required fields an example lacks, when the schema gives them a default value. */
const withRequiredDefaults = (value, schema, schemas) => {
  const resolved = resolveSchema(schema, schemas) ?? {};
  if (Array.isArray(value)) {
    return value.map((item) => withRequiredDefaults(item, resolved.items, schemas));
  }
  if (!isObject(value)) return value;

  let result = { ...value };
  for (const part of resolved.allOf ?? []) result = withRequiredDefaults(result, part, schemas);
  for (const [name, property] of Object.entries(resolved.properties ?? {})) {
    if (Object.hasOwn(result, name)) {
      result[name] = withRequiredDefaults(result[name], property, schemas);
    } else if (resolved.required?.includes?.(name) && Object.hasOwn(property, 'default')) {
      result[name] = property.default;
    }
  }
  return result;
};

/** Translate an OpenAPI 3.0 schema for the JSON Schema validator. */
const toJsonSchema = (schema) => {
  if (!isObject(schema)) return schema ?? true;
  const result = {};
  for (const key of ['type', 'enum', 'minimum', 'maximum', 'minItems', 'maxItems']) {
    if (Object.hasOwn(schema, key)) result[key] = schema[key];
  }
  if (schema.$ref) result.$ref = `#/definitions/${schema.$ref.slice(SCHEMA_REF.length)}`;
  if (Array.isArray(schema.required)) result.required = schema.required;
  if (schema.properties) result.properties = mapValues(schema.properties, toJsonSchema);
  for (const key of ['items', 'additionalProperties']) {
    if (Object.hasOwn(schema, key)) result[key] = toJsonSchema(schema[key]);
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    if (schema[key]) result[key] = schema[key].map(toJsonSchema);
  }
  return schema.nullable ? { anyOf: [{ type: 'null' }, result] } : result;
};

/** The fields in an example that its schema does not have. */
const undocumentedFields = (value, schema, schemas) => {
  const partsOf = (part) => {
    const resolved = resolveSchema(part, schemas) ?? {};
    const { allOf = [], anyOf = [], oneOf = [] } = resolved;
    return [resolved, ...[...allOf, ...anyOf, ...oneOf].flatMap(partsOf)];
  };
  const parts = partsOf(schema);
  if (Array.isArray(value)) {
    const items = { anyOf: parts.flatMap((part) => part.items ?? []) };
    return value.flatMap((item) => undocumentedFields(item, items, schemas));
  }
  const isOpen = parts.some((part) => part.additionalProperties);
  if (!isObject(value) || isOpen || !parts.some((part) => part.properties)) return [];
  return Object.entries(value).flatMap(([name, field]) => {
    const anyOf = parts.flatMap((part) => part.properties?.[name] ?? []);
    return anyOf.length > 0 ? undocumentedFields(field, { anyOf }, schemas) : [name];
  });
};

const mapExamples = (media, change) => {
  const result = { ...media };
  if (Object.hasOwn(media, 'example')) result.example = change(media.example);
  if (media.examples) {
    result.examples = mapValues(media.examples, (example) =>
      Object.hasOwn(example, 'value') ? { ...example, value: change(example.value) } : example,
    );
  }
  return result;
};

const exampleErrors = (media, schemas) => {
  const schema = {
    allOf: [toJsonSchema(media.schema)],
    definitions: mapValues(schemas, toJsonSchema),
  };
  const errors = [];
  mapExamples(media, (value) => {
    errors.push(...validate(value, schema));
    for (const name of undocumentedFields(value, media.schema, schemas)) {
      errors.push(`the schema has no field "${name}"`);
    }
  });
  return errors;
};

/**
 * Build the new Content API document. The inputs are not changed.
 *
 * @param {object} source - parsed v1.json.
 * @param {object} target - parsed v4.json.
 * @param {object[]} wording - parsed quran-reflect-content-wording.json.
 * @returns {{document: object, added: string[], renamed: string[], dropped: string[],
 *   warnings: string[]}} result.
 */
const sync = (source, target, wording) => {
  const document = structuredClone(target);
  const worded = structuredClone(source);
  const fail = (errors) => {
    throw new Error(`QuranReflect OpenAPI sync failed:\n  - ${errors.join('\n  - ')}`);
  };

  const missing = [];
  const operations = ENDPOINTS.map((endpoint) => {
    const from = worded.paths?.[endpoint]?.get;
    const to = document.paths?.[`${TARGET_PREFIX}${endpoint}`]?.get;
    if (!from?.responses) missing.push(`GET ${endpoint} is missing from v1.json`);
    if (!to?.responses) missing.push(`GET ${TARGET_PREFIX}${endpoint} is missing from v4.json`);
    return { from, to };
  });
  if (missing.length > 0) fail(missing);
  const warnings = applyWording(worded, wording);
  operations.forEach(({ from, to }, index) => {
    for (const key of Object.keys(from)) {
      if (KEPT_KEYS.includes(key) || COPIED_KEYS.includes(key)) continue;
      warnings.push(`not copied: ${ENDPOINTS[index]} has "${key}" in v1.json`);
    }
    if (from.deprecated === undefined) delete to.deprecated;
    else to.deprecated = from.deprecated;
  });

  const schemas = document.components.schemas;
  const synced = ({ parameters, responses }) => ({ parameters, responses });
  const usedBefore = schemasUsedBy(
    operations.map(({ to }) => synced(to)),
    (name) => schemas[name],
  );

  // What the rest of v4.json uses. Those schemas must keep their content.
  const rest = structuredClone(target);
  delete rest.components.schemas;
  for (const endpoint of ENDPOINTS) {
    const operation = rest.paths[`${TARGET_PREFIX}${endpoint}`].get;
    delete operation.parameters;
    delete operation.responses;
  }
  const usedElsewhere = schemasUsedBy(rest, (name) => schemas[name]);

  const incoming = operations.map(({ from }) => withoutSkipped(synced(from)));
  const sourceSchema = (name) => withoutSkipped(worded.components.schemas[name]);
  const wanted = new Map(
    [...schemasUsedBy(incoming, sourceSchema)].map((name) => [name, sourceSchema(name)]),
  );

  const errors = [];
  for (const [name, schema] of wanted) {
    if (schema === undefined) errors.push(`v1.json refers to a schema it does not have: ${name}`);
  }
  for (const ref of refsIn([incoming, ...wanted.values()])) {
    if (!ref.startsWith(SCHEMA_REF)) errors.push(`only schema references can be copied: ${ref}`);
  }
  if (errors.length > 0) fail(errors);

  // A renamed schema changes the schemas that refer to it, so repeat until nothing changes.
  const renamed = new Set();
  for (let size = -1; size !== renamed.size; ) {
    size = renamed.size;
    for (const [name, schema] of wanted) {
      if (!usedElsewhere.has(name) || renamed.has(name)) continue;
      if (!isDeepStrictEqual(renameRefs(schema, renamed), schemas[name])) renamed.add(name);
    }
  }
  for (const name of renamed) {
    const newName = `${RENAME_PREFIX}${name}`;
    if (wanted.has(newName) || usedElsewhere.has(newName)) {
      errors.push(`schema ${name} differs in v4.json and the name ${newName} is taken as well`);
    }
  }
  if (errors.length > 0) fail(errors);

  const added = [];
  for (const [name, schema] of wanted) {
    const newName = renamed.has(name) ? `${RENAME_PREFIX}${name}` : name;
    if (!Object.hasOwn(schemas, newName)) added.push(newName);
    schemas[newName] = inOrderOf(renameRefs(schema, renamed), schemas[newName]);
  }

  operations.forEach(({ to }, index) => {
    const { parameters, responses } = renameRefs(incoming[index], renamed);
    if (parameters) to.parameters = parametersInOrderOf(parameters, to.parameters);
    else delete to.parameters;

    for (const [status, response] of Object.entries(responses)) {
      const media = response.content?.[MEDIA_TYPE];
      if (!media?.schema) continue;
      const place = `${ENDPOINTS[index]} ${status}`;
      const own = mapExamples(media, (value) => withRequiredDefaults(value, media.schema, schemas));
      const generated = renameRefs(
        withoutSkipped(source.paths[ENDPOINTS[index]].get.responses[status].content[MEDIA_TYPE]),
        renamed,
      );
      const [ownError] = exampleErrors(own, schemas);
      if (ownError) {
        warnings.push(`example not used: ${place} does not match its schema: ${ownError}`);
        if (exampleErrors(generated, schemas).length > 0) {
          delete generated.example;
          delete generated.examples;
        }
      }
      response.content[MEDIA_TYPE] = ownError ? generated : own;
    }
    to.responses = inOrderOf(responses, to.responses);
  });

  const { schemas: _schemas, ...otherComponents } = document.components;
  const stillUsed = schemasUsedBy(
    [
      document.paths,
      otherComponents,
      Object.entries(schemas).filter(([name]) => !usedBefore.has(name)),
    ],
    (name) => schemas[name],
  );
  const dropped = [...usedBefore].filter((name) => !stillUsed.has(name));
  for (const name of dropped) delete schemas[name];

  for (const ref of refsIn(document)) {
    const found = ref
      .slice(2)
      .split('/')
      .map((part) => decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~'))
      .reduce((node, part) => node?.[part], document);
    if (found === undefined) errors.push(`v4.json would refer to something missing: ${ref}`);
  }
  if (errors.length > 0) fail(errors);

  return { document, added, renamed: [...renamed], dropped, warnings };
};

/** Split the text of a JSON object into the text of each member value. */
const memberTexts = (text) => {
  const members = new Map();
  let depth = 0;
  let key;
  let start;
  for (const { 0: token, index } of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[[\]{},:]/g)) {
    if (token === '{' || token === '[') depth += 1;
    else if (token === '}' || token === ']') depth -= 1;
    else if (depth === 1 && token === ':') start = index + 1;
    else if (depth === 1 && key === undefined && token !== ',') key = JSON.parse(token);

    if (key !== undefined && ((depth === 1 && token === ',') || depth === 0)) {
      members.set(key, text.slice(start, index).trim());
      key = undefined;
    }
  }
  return members;
};

/**
 * Write `next` as JSON, reusing the text of `previous` for every part that did not change. Parts of
 * v4.json are formatted by hand, and writing the whole file again would reformat them.
 */
const render = (next, previous, previousText, indent = '') => {
  if (isDeepStrictEqual(next, previous)) return previousText;
  if (!isObject(next) || !isObject(previous) || Object.keys(next).length === 0) {
    return JSON.stringify(next, null, 2).replaceAll('\n', `\n${indent}`);
  }
  const texts = memberTexts(previousText);
  const inner = `${indent}  `;
  const members = Object.entries(next).map(
    ([key, value]) =>
      `${inner}${JSON.stringify(key)}: ${render(value, previous[key], texts.get(key), inner)}`,
  );
  return `{\n${members.join(',\n')}\n${indent}}`;
};

const main = () => {
  const checkOnly = process.argv.includes('--check');
  const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  const currentText = normalizeEol(fs.readFileSync(targetPath, 'utf8'));
  const current = JSON.parse(currentText);
  const wording = JSON.parse(fs.readFileSync(wordingPath, 'utf8'));
  const { document, added, renamed, dropped, warnings } = sync(source, current, wording);
  // GitHub Actions shows lines that start with ::warning:: on the page of the run.
  const prefix = process.env.GITHUB_ACTIONS ? '::warning::' : 'warning: ';
  for (const warning of warnings) console.warn(`${prefix}${warning}`);

  if (isDeepStrictEqual(document, current)) {
    console.log(`openAPI/content/v4.json is up to date (${ENDPOINTS.length} QuranReflect endpoints)`);
    return;
  }
  if (checkOnly) {
    console.error(
      'openAPI/content/v4.json is behind openAPI/user-related-apis/v1.json.\n' +
        'Run: node scripts/sync-quran-reflect-content-openapi.cjs',
    );
    process.exit(1);
  }

  const nextText = `${render(document, current, currentText.trimEnd())}\n`;
  if (!isDeepStrictEqual(JSON.parse(nextText), document)) {
    throw new Error('QuranReflect OpenAPI sync failed: the new text does not match the new document');
  }
  fs.writeFileSync(targetPath, nextText);
  const list = (names) => names.join(', ') || 'none';
  console.log(
    `wrote openAPI/content/v4.json (${ENDPOINTS.length} QuranReflect endpoints)\n` +
      `  schemas added: ${list(added)}\n` +
      `  schemas renamed to avoid a clash: ${list(renamed)}\n` +
      `  schemas dropped: ${list(dropped)}`,
  );
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { sync, render, ENDPOINTS, SKIPPED_FIELDS, TARGET_PREFIX };

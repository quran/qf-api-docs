#!/usr/bin/env node
/**
 * Copy the public QuranReflect read endpoints from the User API document to the Content API one.
 *
 * Five QuranReflect endpoints are documented twice. `openAPI/user-related-apis/v1.json` is
 * generated from the backend and replaced on every production deploy. `openAPI/content/v4.json` is
 * edited by hand, so its copy of these endpoints falls behind. This script takes the parameters,
 * the responses and the schemas they need from v1.json and writes them to v4.json.
 *
 * What stays as it is in v4.json: everything else on these five operations (`summary`,
 * `description`, `tags`, `operationId`, `security`, `servers`, `x-qf-scopes`), every other path,
 * and every schema another operation uses. v1.json is only read.
 *
 * Structure always comes from v1.json: fields, types, enums, formats, limits, defaults, `required`
 * and response codes. Wording does not: where v4.json already has a description or an example, it
 * keeps its own, unless the type or enum of that field or parameter changed. This also holds for
 * wording an earlier run copied. To take newer wording from v1.json, delete the old text from
 * v4.json and run the script again.
 *
 * A response example must match the new schema. When it does not, the script first adds missing
 * required fields that have a default value, then falls back to the example in v1.json, and fails
 * if that one does not match either.
 *
 * Fields in SKIPPED_FIELDS are never copied, at any depth.
 *
 * The backend's docs workflow runs this file from a checkout without node_modules, so it must not
 * need any package.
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

const SCHEMA_REF = '#/components/schemas/';
// Used when v4.json already has a different schema with the same name for another endpoint.
const RENAME_PREFIX = 'QuranReflect';

const normalizeEol = (text) => text.split('\r\n').join('\n');
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSkipped = (name) => Object.hasOwn(SKIPPED_FIELDS, name);
const isRef = (value) => typeof value === 'string' && value.startsWith('#/');
const mapValues = (object, change) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value, key)]));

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

/** What a schema accepts. When this changes, the old wording may no longer be true. */
const typeKey = (schema) =>
  isObject(schema)
    ? JSON.stringify([
        schema.$ref,
        schema.type,
        schema.enum?.map((value) => JSON.stringify(value)).sort(),
        typeKey(schema.items),
        ...['allOf', 'anyOf', 'oneOf'].map((key) => schema[key]?.map(typeKey)),
      ])
    : undefined;

/** Take the examples of `from`. `example` and `examples` exclude each other, so both are replaced. */
const withExamplesOf = (node, from = {}) => {
  const { example: _example, examples: _examples, ...result } = node;
  for (const key of ['example', 'examples']) {
    if (Object.hasOwn(from, key)) result[key] = from[key];
  }
  return result;
};

const withWordingOf = (next, previous) => {
  const hasExample = Object.hasOwn(previous, 'example') || Object.hasOwn(previous, 'examples');
  const result = hasExample ? withExamplesOf(next, previous) : { ...next };
  if (Object.hasOwn(previous, 'description')) result.description = previous.description;
  return result;
};

/** Merge the entries both objects have; entries only `next` has stay as they are. */
const mergeEntries = (next, previous, merge) =>
  mapValues(next, (value, key) =>
    isObject(previous) && Object.hasOwn(previous, key) ? merge(value, previous[key]) : value,
  );

/** `next` with the wording of `previous`, for the schema and everything inside it. */
const mergeSchema = (next, previous) => {
  if (!isObject(next) || !isObject(previous) || typeKey(next) !== typeKey(previous)) return next;
  const result = withWordingOf(next, previous);
  if (next.properties) {
    result.properties = mergeEntries(next.properties, previous.properties, mergeSchema);
  }
  if (next.items) result.items = mergeSchema(next.items, previous.items);
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    if (next[key]) result[key] = next[key].map((item, i) => mergeSchema(item, previous[key]?.[i]));
  }
  return result;
};

/** The same for a parameter or for one media type of a response. */
const mergeSchemaHolder = (next, previous) => {
  if (typeKey(next.schema) !== typeKey(previous.schema)) return next;
  const result = withWordingOf(next, previous);
  if (next.schema) result.schema = mergeSchema(next.schema, previous.schema);
  return result;
};

const mergeResponse = (next, previous) => {
  const result = withWordingOf(next, previous);
  if (next.content) {
    result.content = mergeEntries(next.content, previous.content, mergeSchemaHolder);
  }
  return result;
};

/** Known parameters keep their place in v4.json; new ones go last. */
const mergeParameters = (next, previous = []) => {
  const identity = (parameter) => `${parameter.in} ${parameter.name}`;
  const position = new Map(previous.map((parameter, index) => [identity(parameter), index]));
  const rank = (parameter) => position.get(identity(parameter)) ?? previous.length;
  return [...next]
    .sort((a, b) => rank(a) - rank(b))
    .map((parameter) => {
      const known = previous[rank(parameter)];
      return known ? inOrderOf(mergeSchemaHolder(parameter, known), known) : parameter;
    });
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

/** Translate an OpenAPI 3.0 schema for the JSON Schema validator. Undocumented fields are errors. */
const toJsonSchema = (schema, isPart = false) => {
  if (!isObject(schema)) return true;
  const result = {};
  for (const key of ['type', 'enum', 'minimum', 'maximum', 'minItems', 'maxItems']) {
    if (Object.hasOwn(schema, key)) result[key] = schema[key];
  }
  if (schema.$ref) result.$ref = `#/definitions/${schema.$ref.slice(SCHEMA_REF.length)}`;
  if (schema.items) result.items = toJsonSchema(schema.items);
  if (Array.isArray(schema.required)) result.required = schema.required;
  if (schema.properties) {
    result.properties = mapValues(schema.properties, (property) => toJsonSchema(property));
    if (!isPart) result.additionalProperties = false;
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    // One part of a combined schema does not know the fields of the other parts.
    if (schema[key]) result[key] = schema[key].map((part) => toJsonSchema(part, true));
  }
  return schema.nullable ? { anyOf: [{ type: 'null' }, result] } : result;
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
    definitions: mapValues(schemas, (definition) => toJsonSchema(definition)),
  };
  const errors = [];
  mapExamples(media, (value) => errors.push(...validate(value, schema)));
  return errors;
};

/**
 * Build the new Content API document. Neither input is changed.
 *
 * @param {object} source - parsed v1.json.
 * @param {object} target - parsed v4.json.
 * @returns {{document: object, added: string[], renamed: string[], dropped: string[],
 *   replacedExamples: string[]}} result.
 */
const sync = (source, target) => {
  const document = structuredClone(target);
  const fail = (errors) => {
    throw new Error(`QuranReflect OpenAPI sync failed:\n  - ${errors.join('\n  - ')}`);
  };

  const missing = [];
  const operations = ENDPOINTS.map((endpoint) => {
    const from = source.paths?.[endpoint]?.get;
    const to = document.paths?.[`${TARGET_PREFIX}${endpoint}`]?.get;
    if (!from?.responses) missing.push(`GET ${endpoint} is missing from v1.json`);
    if (!to?.responses) missing.push(`GET ${TARGET_PREFIX}${endpoint} is missing from v4.json`);
    return { from, to };
  });
  if (missing.length > 0) fail(missing);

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

  const mergedSchema = (schema, previousName) => {
    const previous = withoutSkipped(schemas[previousName]);
    return inOrderOf(mergeSchema(schema, previous), previous);
  };
  const incoming = operations.map(({ from }) => withoutSkipped(synced(from)));
  const sourceSchema = (name) => withoutSkipped(source.components?.schemas?.[name]);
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
      const merged = mergedSchema(renameRefs(schema, renamed), name);
      if (!isDeepStrictEqual(merged, schemas[name])) renamed.add(name);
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
  const merged = [...wanted].map(([name, schema]) => {
    const newName = renamed.has(name) ? `${RENAME_PREFIX}${name}` : name;
    const isKnown = Object.hasOwn(schemas, newName);
    if (!isKnown) added.push(newName);
    return [newName, mergedSchema(renameRefs(schema, renamed), isKnown ? newName : name)];
  });
  for (const [name, schema] of merged) schemas[name] = schema;

  const replacedExamples = [];
  operations.forEach(({ to }, index) => {
    const { parameters, responses } = renameRefs(incoming[index], renamed);
    const previous = withoutSkipped(synced(to));
    if (parameters) to.parameters = mergeParameters(parameters, previous.parameters);
    else delete to.parameters;

    to.responses = inOrderOf(
      mergeEntries(responses, previous.responses, mergeResponse),
      previous.responses,
    );
    for (const [status, response] of Object.entries(to.responses)) {
      for (const [mediaType, media] of Object.entries(response.content ?? {})) {
        if (!media.schema) continue;
        const place = `GET ${TARGET_PREFIX}${ENDPOINTS[index]} ${status}`;
        const own = mapExamples(media, (value) =>
          withRequiredDefaults(value, media.schema, schemas),
        );
        const fallback = withExamplesOf(media, responses[status].content[mediaType]);
        const ownErrors = exampleErrors(own, schemas);
        if (ownErrors.length === 0) {
          response.content[mediaType] = own;
        } else if (exampleErrors(fallback, schemas).length === 0) {
          response.content[mediaType] = fallback;
          replacedExamples.push(place);
        } else {
          errors.push(`${place}: the example does not match the schema: ${ownErrors.join('; ')}`);
        }
      }
    }
  });
  if (errors.length > 0) fail(errors);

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

  return { document, added, renamed: [...renamed], dropped, replacedExamples };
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
  const { document, added, renamed, dropped, replacedExamples } = sync(source, current);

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
      `  schemas dropped: ${list(dropped)}\n` +
      `  examples replaced by the ones in v1.json: ${list(replacedExamples)}`,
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

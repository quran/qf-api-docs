const test = require('node:test');
const assert = require('node:assert/strict');
const { validate } = require('../scripts/lib/json-schema-lite.cjs');

test('json-schema-lite: const and enum treat objects as equal regardless of key order', () => {
  const constSchema = { const: { a: 1, b: { c: 2, d: 3 } } };
  assert.deepEqual(validate({ b: { d: 3, c: 2 }, a: 1 }, constSchema), []);

  const enumSchema = { enum: [{ x: 'foo', y: 'bar' }] };
  assert.deepEqual(validate({ y: 'bar', x: 'foo' }, enumSchema), []);
});

test('json-schema-lite: uniqueItems detects duplicate objects with different key order', () => {
  const schema = { type: 'array', uniqueItems: true };
  const errors = validate([{ a: 1, b: 2 }, { b: 2, a: 1 }], schema);
  assert.equal(errors.length, 1);
});

'use strict';

/**
 * T01 acceptance tests for the pinned content scope contract.
 *
 * These are the shared "golden fixtures" the plan requires: they assert the contract's
 * counts, mappings, precedence and migration rules, and they assert the safety properties
 * that other repositories depend on (no read expansion for content.create, no reflection
 * grant from `content` alone, no granular scope in a quota bucket, no overlap with the
 * user-data `sync` scope or the restricted Qiraat scopes).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { validate } = require('../scripts/lib/json-schema-lite.cjs');
const { build, parseCsv, resolveGatewayPath, resolveService } = require('../scripts/build-content-scope-contract.cjs');

const contractDir = path.join(__dirname, '..', 'contracts', 'content-scopes');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(contractDir, file), 'utf8'));

const contract = readJson('v1.json');
const schema = readJson('v1.schema.json');
const provenance = readJson('provenance.json');
const policy = readJson('policy.json');

const GRANULAR = [
  'content.audio.read',
  'content.quran.read',
  'content.hadith.read',
  'content.translations.read',
  'content.tafsirs.read',
  'content.metadata.read',
  'content.sync.read',
  'content.reflections.read',
  'content.answers.read',
];

const REFLECTION_ROUTES = [
  '/v1/posts/feed',
  '/v1/posts/:id',
  '/v1/posts/user-posts/:id',
  '/v1/posts/:id/comments',
  '/v1/posts/:id/all-comments',
];

/** The migration equivalence rule, implemented exactly as the contract states it. */
const equivalentSuccessors = (scopeSet) => {
  const held = new Set(scopeSet);
  const granted = new Set();

  if (contract.migration.c8Rule.requiresIntersectionWith.some((scope) => held.has(scope))) {
    for (const scope of contract.migration.c8) granted.add(scope);
  }

  const coversEveryReflectionRoute = contract.migration.reflectionsRule.requiredRouteCoverage.every(
    (route) => route.legacyAnyOf.some((scope) => held.has(scope)),
  );
  if (coversEveryReflectionRoute) granted.add('content.reflections.read');

  return granted;
};

test('contract validates against its committed JSON schema', () => {
  assert.deepEqual(validate(contract, schema), []);
});

test('committed artifacts match a fresh build from snapshot + policy', () => {
  const { contract: rebuilt, provenanceDoc } = build();
  assert.deepEqual(rebuilt, contract, 'v1.json is stale or was hand-edited');
  assert.deepEqual(provenanceDoc, provenance, 'provenance.json is stale or was hand-edited');
});

test('contract pins the hashes of both of its inputs', () => {
  const crypto = require('node:crypto');
  const digest = (file) =>
    crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(contractDir, file), 'utf8'))
      .digest('hex');

  assert.equal(contract.inputs.sourceSnapshot.sha256, digest('source/QF_API_Endpoints.snapshot.csv'));
  assert.equal(contract.inputs.policy.sha256, digest('policy.json'));
});

test('all 208 sheet rows are retained with an explicit disposition', () => {
  assert.equal(provenance.rows.length, 208);
  assert.equal(contract.counts.sheetRowsTotal, 208);

  const rowNumbers = provenance.rows.map((row) => row.sheetRow);
  assert.deepEqual(rowNumbers, [...Array(208)].map((_, i) => i + 2), 'rows 2..209 must all be present exactly once');

  for (const row of provenance.rows) {
    assert.ok(row.disposition, `row ${row.sheetRow} has no disposition`);
    assert.ok(
      ['mapped', 'mapped-with-approved-override', 'regression-inventory-not-migrated'].includes(
        row.disposition,
      ),
      `row ${row.sheetRow} has unknown disposition ${row.disposition}`,
    );
  }

  const mapped = provenance.rows.filter((row) => row.disposition.startsWith('mapped'));
  assert.equal(mapped.length, 95, 'all 95 Content entries must be mapped or explicitly blocked');
  assert.equal(contract.counts.regressionInventoryRows, 113);
});

test('family counts match the plan (95 Content / 106 User / 6 OAuth2 / 1 Search)', () => {
  const counts = provenance.rows.reduce((acc, row) => {
    acc[row.family] = (acc[row.family] ?? 0) + 1;
    return acc;
  }, {});

  assert.deepEqual(counts, {
    'Content APIs (v4)': 95,
    'User APIs (v1)': 106,
    'OAuth2 APIs (v1)': 6,
    'Search APIs (v1)': 1,
  });
});

test('nine scopes with the Appendix A1 post-correction operation counts', () => {
  assert.deepEqual(
    contract.scopes.map((scope) => scope.machineName).sort(),
    [...GRANULAR].sort(),
  );

  assert.deepEqual(contract.counts.byScope, {
    'content.audio.read': 18,
    'content.quran.read': 37,
    'content.hadith.read': 3,
    'content.translations.read': 13,
    'content.tafsirs.read': 12,
    'content.metadata.read': 2,
    'content.sync.read': 2,
    'content.reflections.read': 5,
    'content.answers.read': 3,
  });

  const total = Object.values(contract.counts.byScope).reduce((a, b) => a + b, 0);
  assert.equal(total, 95, 'per-scope counts must sum to the 95 source entries');
});

test('all nine granular Content scopes preserve the App credentials token requirement', () => {
  assert.deepEqual(
    [...contract.appCredentialsOnlyScopes.scopes].sort(),
    [...GRANULAR].sort(),
  );

  for (const operation of contract.operations) {
    assert.deepEqual(
      [...operation.appCredentialsOnlyScopes].sort(),
      [...operation.granularAnyOf].sort(),
      `${operation.routeId} must require an application token for every granular alternative`,
    );
  }

  const mappedContentRows = provenance.rows.filter((row) =>
    row.disposition.startsWith('mapped'),
  );
  assert.equal(mappedContentRows.length, 95);
  assert.ok(
    mappedContentRows.every((row) => row.authType.startsWith('App credentials')),
    'the scope split must preserve the endpoint inventory Auth Type',
  );
});

test('display labels stay distinct from machine names', () => {
  for (const scope of contract.scopes) {
    assert.notEqual(scope.displayLabel, scope.machineName);
    assert.equal(
      policy.scopeMap[scope.displayLabel],
      scope.machineName,
      `label ${scope.displayLabel} must map to ${scope.machineName} in policy.json`,
    );
  }
});

test('no unknown machine scope appears anywhere in the contract', () => {
  const allowed = new Set([...GRANULAR, 'content', 'content.read', 'post', 'post.read', 'comment', 'comment.read']);
  for (const op of contract.operations) {
    for (const scope of [...op.granularAnyOf, ...op.legacyAnyOf, ...op.quotaBuckets]) {
      assert.ok(allowed.has(scope), `operation ${op.routeId} references unknown scope ${scope}`);
    }
  }
});

test('D2: rows 47 and 48 are corrected while preserving the original sheet label', () => {
  const byRow = (row) => contract.operations.find((op) => op.sourceRows.includes(row));

  const translations = byRow(47);
  assert.equal(translations.gatewayPath, '/api/v4/quran/translations/:translation_id');
  assert.equal(translations.granularAnyOf[0], 'content.translations.read');
  assert.equal(translations.sheetLabelOriginal, 'Quran Scope');
  assert.equal(translations.labelOverride.requiresDecision, 'D2');

  const tafsirs = byRow(48);
  assert.equal(tafsirs.gatewayPath, '/api/v4/quran/tafsirs/:tafsir_id');
  assert.equal(tafsirs.granularAnyOf[0], 'content.tafsirs.read');
  assert.equal(tafsirs.sheetLabelOriginal, 'Quran Scope');
  assert.equal(tafsirs.labelOverride.requiresDecision, 'D2');

  // Every other sheet-derived operation keeps column F untouched.
  for (const op of contract.operations.filter((o) => o.origin === 'spreadsheet')) {
    if (op.sourceRows.some((row) => [47, 48].includes(row))) continue;
    assert.equal(op.labelOverride, null, `${op.routeId} has an unreviewed override`);
    assert.equal(op.sheetLabel, op.sheetLabelOriginal);
  }

  // An owner-assigned operation has no column F at all, so there is nothing to override.
  for (const op of contract.operations.filter((o) => o.origin === 'owner-assignment')) {
    assert.equal(op.sheetLabelOriginal, null, `${op.routeId} should have no sheet label`);
    assert.equal(op.labelOverride, null);
    assert.deepEqual(op.sourceRows, []);
  }
});

test('D2 rejected: without the override, rows 47/48 stay on the Quran scope', () => {
  // Proves the corrections are policy-driven, not hard-coded, and that the un-approved
  // mapping is exactly the sheet's original.
  const original = provenance.rows.filter((row) => [47, 48].includes(row.sheetRow));
  assert.deepEqual(
    original.map((row) => row.sheetLabel),
    ['Quran Scope', 'Quran Scope'],
  );
  assert.deepEqual(
    original.map((row) => row.approvedLabel),
    ['Translation Scope', 'Tafsir Scope'],
  );
  assert.equal(policy.scopeMap['Quran Scope'], 'content.quran.read');
});

test('every operation carries exactly one granular successor and no implied hierarchy', () => {
  for (const op of contract.operations) {
    assert.equal(op.granularAnyOf.length, 1, `${op.routeId} must have exactly one successor`);
  }

  // A scope must never appear as an alternative on an operation it does not own: no granular
  // scope implies another, and a shared `content.` prefix is not authorization.
  for (const op of contract.operations) {
    const others = GRANULAR.filter((scope) => scope !== op.granularAnyOf[0]);
    for (const scope of others) {
      assert.ok(
        !op.granularAnyOf.includes(scope),
        `${op.routeId} must not accept ${scope}`,
      );
    }
  }
});

test('normalized route keys are unique and route ids are stable', () => {
  const keys = new Set();
  const ids = new Set();
  for (const op of contract.operations) {
    const key = `${op.service}|${op.method}|${op.gatewayPath}|${op.environments.join(',')}`;
    assert.ok(!keys.has(key), `duplicate normalized key ${key}`);
    keys.add(key);
    assert.ok(!ids.has(op.routeId), `duplicate routeId ${op.routeId}`);
    ids.add(op.routeId);
  }
  assert.equal(keys.size, contract.counts.operationsTotal);
});

test('public reflection operations and the user-token surface stay separate', () => {
  const reflect = contract.operations.filter((op) => op.service === 'quran-reflect');
  assert.equal(reflect.length, 5);
  assert.deepEqual(reflect.map((op) => op.gatewayPath).sort(), [...REFLECTION_ROUTES].sort());

  for (const op of reflect) {
    assert.equal(op.granularAnyOf[0], 'content.reflections.read');
    assert.equal(op.authContext, 'app-compatible-public-read');
    // The same controller operations also appear in the sheet's User family under an
    // OAuth2 user token. They are NOT merged: same operationId, different auth context.
    const userTwin = provenance.rows.find(
      (row) => row.family === 'User APIs (v1)' && row.operationId === op.operationId,
    );
    assert.ok(userTwin, `expected a User-family twin for ${op.operationId}`);
    assert.equal(userTwin.disposition, 'regression-inventory-not-migrated');
  }
});

test('reflection routes keep their real legacy alternatives, not a rewritten post/comment scope', () => {
  const byPath = (p) => contract.operations.find((op) => op.gatewayPath === p);
  assert.deepEqual(byPath('/v1/posts/feed').legacyAnyOf, ['post.read', 'post']);
  assert.deepEqual(byPath('/v1/posts/:id').legacyAnyOf, ['post.read', 'post']);
  assert.deepEqual(byPath('/v1/posts/user-posts/:id').legacyAnyOf, ['post.read', 'post']);
  assert.deepEqual(byPath('/v1/posts/:id/comments').legacyAnyOf, ['comment.read', 'comment', 'post']);
  assert.deepEqual(byPath('/v1/posts/:id/all-comments').legacyAnyOf, ['comment.read', 'comment', 'post']);
});

test('content operations keep the legacy wildcard alternatives and never accept content.create', () => {
  for (const op of contract.operations.filter((o) => o.service === 'content')) {
    assert.deepEqual(op.legacyAnyOf, ['content.read', 'content'], op.routeId);
    assert.ok(!op.legacyAnyOf.includes('content.create'), `${op.routeId} must not accept content.create`);
    assert.deepEqual(op.deprecatedForNewClients, ['content.read', 'content']);
  }
});

test('MIGRATION: legacy content client gains C8 and nothing else', () => {
  for (const legacy of [['content'], ['content.read'], ['content', 'offline_access']]) {
    const granted = equivalentSuccessors(legacy);
    assert.deepEqual([...granted].sort(), [...contract.migration.c8].sort(), `for ${legacy}`);
    assert.ok(!granted.has('content.reflections.read'), '`content` alone must never grant reflections');
  }
});

test('MIGRATION: content.create-only client gains no read scopes', () => {
  assert.deepEqual([...equivalentSuccessors(['content.create'])], []);
});

test('MIGRATION: partial reflection rights are preserved, never completed', () => {
  assert.ok(!equivalentSuccessors(['post.read']).has('content.reflections.read'));
  assert.ok(!equivalentSuccessors(['comment.read']).has('content.reflections.read'));
  assert.ok(!equivalentSuccessors(['content', 'post.read']).has('content.reflections.read'));
  assert.ok(!equivalentSuccessors(['content', 'comment.read']).has('content.reflections.read'));
});

test('MIGRATION: both public read rights grant the reflection successor', () => {
  assert.ok(equivalentSuccessors(['post.read', 'comment.read']).has('content.reflections.read'));
  // The `post` umbrella is genuinely accepted on all five routes today, so it qualifies.
  // This follows from actual route alternatives, not an assumed hierarchy: see D3.
  assert.ok(equivalentSuccessors(['post']).has('content.reflections.read'));
  assert.ok(equivalentSuccessors(['comment', 'post.read']).has('content.reflections.read'));
});

test('MIGRATION: no client gains out-of-scope permissions', () => {
  const forbidden = new Set(contract.outOfScopeScopes);
  for (const legacy of [['content'], ['content.read'], ['post.read', 'comment.read'], ['content', 'post']]) {
    for (const scope of equivalentSuccessors(legacy)) {
      assert.ok(!forbidden.has(scope), `${legacy} must not gain ${scope}`);
    }
  }
  // content.sync.read must never be confused with the user-data `sync` scope.
  assert.ok(forbidden.has('sync'));
  assert.ok(!contract.migration.c8.includes('sync'));
  assert.ok(contract.migration.c8.includes('content.sync.read'));
  for (const scope of ['qiraat', 'qiraat.read', 'search', 'analytics.events.write']) {
    assert.ok(forbidden.has(scope), `${scope} must be listed out of scope`);
  }
});

test('QUOTA: buckets are frozen to the pre-migration alternatives', () => {
  for (const op of contract.operations) {
    assert.deepEqual(
      op.quotaBuckets,
      op.legacyAnyOf,
      `${op.routeId} quota buckets must equal the pre-migration alternatives`,
    );
    for (const scope of GRANULAR) {
      assert.ok(
        !op.quotaBuckets.includes(scope),
        `${op.routeId} must not add granular scope ${scope} as a quota bucket`,
      );
    }
    assert.ok(op.rateLimitPolicyId, `${op.routeId} has no rateLimitPolicyId`);
  }
  assert.equal(contract.quotaPolicy.globalBucketAlwaysCharged, true);
});

test('aliases resolve to the same scope as the route they mirror', () => {
  assert.ok(contract.aliasReconciliation.length >= 4);
  for (const group of contract.aliasReconciliation) {
    assert.equal(group.equivalentPolicy, true);
    assert.ok(group.members.length >= 2);
  }
  const shapes = contract.aliasReconciliation.map((group) => group.shape);
  assert.ok(shapes.includes('/api/v4/verses/by_rub/:p'), 'by_rub / by_rub_el_hizb pair must be reconciled');
});

test('literal routes that shadow a dynamic sibling resolve to the same scope', () => {
  assert.ok(contract.precedencePairs.length > 0);
  for (const pair of contract.precedencePairs) {
    assert.equal(pair.winner, 'literal');
    const literal = contract.operations.find((op) => op.gatewayPath === pair.literal.gatewayPath);
    const dynamic = contract.operations.find((op) => op.gatewayPath === pair.dynamic.gatewayPath);
    assert.equal(literal.granularAnyOf[0], dynamic.granularAnyOf[0], `${pair.literal.gatewayPath} vs ${pair.dynamic.gatewayPath}`);
  }
  // The generic script route and its eight concrete siblings are the case Appendix A2 names.
  const scriptPairs = contract.precedencePairs.filter(
    (pair) => pair.dynamic.gatewayPath === '/api/v4/quran/verses/:script',
  );
  assert.equal(scriptPairs.length, 8);
});

test('gateway paths are derived per service, not by substring replacement', () => {
  assert.equal(resolveService('/chapters'), 'content');
  assert.equal(resolveService('/quran-reflect/v1/posts/feed'), 'quran-reflect');
  assert.equal(resolveGatewayPath('content', '/chapters'), '/api/v4/chapters');
  assert.equal(
    resolveGatewayPath('content', '/audio/reciters/{reciter_id}/timestamp'),
    '/api/v4/audio/reciters/:reciter_id/timestamp',
  );
  assert.equal(resolveGatewayPath('quran-reflect', '/quran-reflect/v1/posts/feed'), '/v1/posts/feed');

  // A content path that merely contains the word "content" must not be mangled.
  assert.equal(resolveGatewayPath('content', '/resources/content'), '/api/v4/resources/content');
});

test('every documented content operation matches a path in the content OpenAPI document', () => {
  const openApi = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'openAPI', 'content', 'v4.json'), 'utf8'),
  );
  // Owner-assigned operations were absent from the OpenAPI documents when they were assigned;
  // that is why the spreadsheet never covered them. They have since been published and are
  // checked here too.
  for (const op of contract.operations.filter((o) => o.openApiPath)) {
    const node = openApi.paths[op.openApiPath];
    assert.ok(node, `${op.routeId}: ${op.openApiPath} is missing from ${op.openApiDocument}`);
    const operation = node[op.method.toLowerCase()];
    assert.ok(operation, `${op.routeId}: no ${op.method} on ${op.openApiPath}`);
    assert.equal(operation.operationId, op.operationId, `${op.routeId}: operationId drift`);
  }
});

test('environments come from the sheet, never from a branch name', () => {
  for (const op of contract.operations) {
    for (const environment of op.environments) {
      assert.ok(['production', 'prelive'].includes(environment));
    }
  }
  // Branch spellings must never appear as environment values.
  const serialized = JSON.stringify(contract.operations);
  for (const branchish of ['testing-warsh', 'do-staging', '"pre-live"', '"testing"', '"main"', '"do"']) {
    assert.ok(!serialized.includes(branchish), `branch-like value ${branchish} leaked into operations`);
  }
});

test('contract is approved, and decisions.md records every approval against its hashes', () => {
  assert.equal(contract.status, 'approved');
  assert.match(contract.statusNote, /^Approved\./u);
  assert.equal(contract.responseBoundary.requiresDecision, 'D4');
  assert.equal(contract.migration.reflectionsRule.requiresDecision, 'D3');
  assert.equal(contract.newClientBaseline.requiresDecision, 'D5');

  const decisions = fs.readFileSync(path.join(contractDir, 'decisions.md'), 'utf8');
  for (const id of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6']) {
    assert.ok(decisions.includes(`## ${id} `), `decisions.md must carry a ${id} section`);
  }
  assert.doesNotMatch(decisions, /\| _open_ \|/u, 'no decision may still read open');
  const approvals = decisions
    .split('\n')
    .filter((line) => /\| \*\*approved\*\*, on merge of this PR \|/u.test(line));
  assert.equal(approvals.length, 6, 'D1 to D6 each need one approved row');
  const contractSha256 = fs.readFileSync(path.join(contractDir, 'v1.sha256'), 'utf8').split(/\s+/u)[0];
  for (const row of approvals) {
    assert.ok(row.includes('| 2026-11-04 |'), row);
    assert.ok(row.includes(`\`${contract.inputs.policy.sha256}\``), 'approval must cite the policy hash');
    assert.ok(row.includes(`\`${contractSha256}\``), 'approval must cite the contract hash');
  }
});

test('D5: a new confidential client trades the legacy content scopes for C8', () => {
  const baseline = contract.newClientBaseline;
  const confidential = baseline.byClientKind.confidential;
  assert.deepEqual([...confidential.removeFromBaseline].sort(), ['content', 'content.read']);
  assert.deepEqual([...confidential.addToBaseline].sort(), [...contract.migration.c8].sort());
  assert.ok(!confidential.addToBaseline.includes('content.reflections.read'));
  assert.equal(confidential.addOnlyIfBaselineHeldLegacyContentRead, true);
  assert.equal(confidential.addReflectionSuccessorOnlyIfBaselineCoversAllPublicReflectionRoutes, true);
  assert.equal(baseline.activation.requiresContractStatus, 'approved');
  assert.equal(baseline.activation.whileInactive, 'legacy-baseline-unchanged');
});

test('D5: a new public client receives no Content scope at all', () => {
  const baseline = contract.newClientBaseline;
  const publicKind = baseline.byClientKind.public;
  assert.deepEqual(publicKind.addToBaseline, []);
  assert.deepEqual(
    [...publicKind.removeFromBaseline].sort(),
    ['content', 'content.read', ...GRANULAR].sort(),
  );
  assert.equal(baseline.unknownClientKindTreatedAs, 'public');
});

const brokenPolicy = (mutate) => {
  const copy = structuredClone(policy);
  mutate(copy);
  return copy;
};

test('D5: the generator refuses a baseline that gives a public client a Content scope', () => {
  // The policy is injected, so the committed policy.json is never rewritten by a test.
  const before = fs.readFileSync(path.join(contractDir, 'policy.json'), 'utf8');
  assert.throws(
    () => build({ policy: brokenPolicy((p) => { p.newClientBaseline.byClientKind.public.addToBaseline = ['content.quran.read']; }) }),
    /public clients must gain no scope/u,
  );
  assert.equal(fs.readFileSync(path.join(contractDir, 'policy.json'), 'utf8'), before);
});

test('D5: the confidential branch needs both the confidential type and client_credentials', () => {
  const confidential = contract.newClientBaseline.byClientKind.confidential;
  assert.equal(confidential.requiresClientType, 'confidential');
  assert.equal(confidential.requiresGrantType, 'client_credentials');
  assert.match(contract.newClientBaseline.byClientKind.public.definition, /without the client_credentials grant/u);
  assert.equal('removeFromBaseline' in contract.newClientBaseline, false);
  assert.equal('addToBaseline' in contract.newClientBaseline, false);
  assert.throws(
    () => build({ policy: brokenPolicy((p) => { delete p.newClientBaseline.byClientKind.confidential.requiresGrantType; }) }),
    /must require type confidential and client_credentials/u,
  );
});

test('a missing or malformed policy section is reported, never a TypeError', () => {
  const cases = [
    [(p) => { delete p.granularIssuance; }, /granularIssuance must require an approved contract/u],
    [(p) => { delete p.outOfScopeOperations; }, /outOfScopeOperations\.groups must be an array/u],
    [(p) => { delete p.newClientBaseline.byClientKind.public.addToBaseline; }, /public clients must gain no scope/u],
    [(p) => { p.newClientBaseline.byClientKind.confidential.addToBaseline = 'content.quran.read'; }, /must gain exactly the C8 scopes/u],
    [(p) => { delete p.outOfScopeOperations.groups[0].acceptedScopes; }, /acceptedScopes must be a non-empty list/u],
    [(p) => { delete p.outOfScopeOperations.groups[0].disposition; }, /disposition is required/u],
    [(p) => { delete p.outOfScopeOperations.groups[0].operations[0].operationId; }, /need openApiPath and operationId/u],
    [(p) => { p.outOfScopeOperations.groups[0].operations[0].method = 'FETCH'; }, /is not an HTTP method/u],
    [(p) => { p.newClientBaseline.removeFromBaseline = ['content', 'content.read']; }, /must not carry top-level add\/remove lists/u],
    [(p) => { delete p.newClientBaseline.byClientKind.confidential.addOnlyIfBaselineHeldLegacyContentRead; }, /addOnlyIfBaselineHeldLegacyContentRead to true/u],
    [(p) => { p.newClientBaseline.byClientKind.confidential.addOnlyIfBaselineHeldLegacyContentRead = false; }, /addOnlyIfBaselineHeldLegacyContentRead to true/u],
    [(p) => { p.newClientBaseline.byClientKind.confidential.addReflectionSuccessorOnlyIfBaselineCoversAllPublicReflectionRoutes = 'true'; }, /addReflectionSuccessorOnlyIfBaselineCoversAllPublicReflectionRoutes to true/u],
    [(p) => { p.supplementalOperations.operations[0].assignmentDate = ''; }, /assignmentDate must be a non-empty string/u],
    [(p) => { p.supplementalOperations.operations[0].assignmentSource = null; }, /assignmentSource must be a non-empty string/u],
  ];
  for (const [mutate, expected] of cases) {
    let error;
    try {
      build({ policy: brokenPolicy(mutate) });
    } catch (caught) {
      error = caught;
    }
    assert.ok(error, `expected a build failure for ${expected}`);
    assert.ok(!(error instanceof TypeError), `TypeError instead of a build error: ${error.message}`);
    assert.match(error.message, expected);
  }
});

test('granular scopes are not issuable before approval, except to allowlisted test clients', () => {
  assert.equal(contract.granularIssuance.requiresContractStatus, 'approved');
  assert.equal(contract.granularIssuance.beforeApproval, 'refuse-except-allowlisted-test-clients');
  assert.equal(contract.granularIssuance.requiresApplicationTokenCapability, true);
  assert.equal(contract.granularIssuance.requiresDecision, 'D1');
  assert.equal(contract.granularIssuance.allowlist, 'controlled-internal-test-identities-only');
  assert.equal(contract.granularIssuance.allowlistedGrantsMakeNamesPermanent, false);
  assert.equal(contract.granularIssuance.allowlistedGrantsOnD1Rename, 'revoke');
});

test('the app-token rule is recorded with the app-credentials-only scopes', () => {
  assert.match(contract.appCredentialsOnlyScopes.$comment, /App-token rule \(D1, D5\)/u);
  assert.match(contract.appCredentialsOnlyScopes.$comment, /client_credentials token to read Content/u);
});

test("Qira'at operations are out of scope with their existing scope, not unmapped", () => {
  const ops = contract.outOfScopeOperations.operations;
  assert.equal(ops.length, 11);
  assert.equal(contract.counts.outOfScopeOperations, 11);
  const mapped = new Set(contract.operations.map((op) => `${op.method} ${op.openApiPath}`));
  for (const op of ops) {
    assert.ok(!mapped.has(`${op.method} ${op.openApiPath}`), `${op.openApiPath} is also mapped`);
    assert.equal(op.disposition, 'out-of-scope-existing-scope-policy');
    assert.ok(op.gatewayPath.startsWith('/api/v4/qiraat/'));
    // Gateway spelling (qiraat.ts uses camelCase params), never the OpenAPI snake_case names.
    assert.doesNotMatch(op.gatewayPath, /[{}]|:[a-z]+_[a-z]/u, op.gatewayPath);
    for (const scope of op.acceptedScopes) {
      assert.ok(contract.outOfScopeScopes.includes(scope), `${scope} must be an out-of-scope scope`);
    }
  }
});

test('legacy umbrella is documented as still broad, with no sunset date', () => {
  const umbrella = contract.legacyScopes.find((scope) => scope.machineName === 'content');
  assert.equal(umbrella.deprecatedForNewClients, true);
  assert.equal(umbrella.stillValidForExistingIdentities, true);
  assert.match(umbrella.note, /remains broad/iu);
  assert.ok(!JSON.stringify(contract).match(/sunset(Date)?"\s*:/u), 'no sunset date may be assumed');
});

test('the CSV parser handles quoted fields containing commas and quotes', () => {
  const rows = parseCsv('a,b\n"x,1","he said ""hi"""\n');
  assert.deepEqual(rows, [{ a: 'x,1', b: 'he said "hi"' }]);
});

// Routes that a later owner instruction assigned, by the date of that instruction.
const laterAssignmentDate = (gatewayPath) => {
  if (gatewayPath.startsWith('/api/v4/related_verses/')) return '2026-12-11';
  if (gatewayPath.startsWith('/api/v4/mutashabihat/')) return '2026-12-30';
  return undefined;
};

test('owner-assigned operations are recorded with their rule and OpenAPI linkage to the same route', () => {
  const supplemental = contract.operations.filter((op) => op.origin === 'owner-assignment');

  assert.equal(supplemental.length, contract.counts.supplementalOperationsAssigned);
  assert.equal(supplemental.length, contract.supplementalOperations.assigned.length);
  assert.ok(contract.supplementalOperations.assignmentDate);
  assert.ok(contract.supplementalOperations.assignmentSource);

  for (const op of supplemental) {
    // No spreadsheet row. Every assigned endpoint has since been published, so each one links to
    // its OpenAPI operation, and the link names the same route as the gateway path.
    assert.deepEqual(op.sourceRows, [], op.routeId);
    assert.equal(op.openApiDocument, 'openAPI/content/v4.json', op.routeId);
    assert.ok(op.operationId, `${op.routeId} has no operationId`);
    assert.equal(
      `/api/v4${op.openApiPath.replace(/\{([^}]+)\}/gu, ':$1')}`,
      op.gatewayPath,
      `${op.routeId}: openApiPath names a different route`,
    );
    // The rule that produced the assignment is recorded, so a reviewer can check the mapping
    // rather than take it on trust.
    assert.ok(op.assignmentRule, `${op.routeId} has no assignment rule`);
    // The original instruction's date, unless the route was assigned by a later instruction.
    assert.equal(
      op.assignmentDate,
      laterAssignmentDate(op.gatewayPath) ?? contract.supplementalOperations.assignmentDate,
      op.routeId,
    );
    assert.equal(op.assignmentSource, 'owner instruction', op.routeId);
    assert.equal(op.granularAnyOf.length, 1);
  }

  // The summary shows the later instruction's date on the routes it assigned, and leaves every
  // other entry on the block-level date.
  for (const entry of contract.supplementalOperations.assigned) {
    const laterDate = laterAssignmentDate(entry.gatewayPath);
    if (laterDate) {
      assert.equal(entry.assignmentDate, laterDate, entry.gatewayPath);
      assert.equal(entry.assignmentSource, 'owner instruction', entry.gatewayPath);
    } else {
      assert.equal('assignmentDate' in entry, false, entry.gatewayPath);
      assert.equal('assignmentSource' in entry, false, entry.gatewayPath);
    }
  }
});

test('owner-assigned operations are additive in exactly the same way', () => {
  for (const op of contract.operations.filter((o) => o.origin === 'owner-assignment')) {
    // Legacy access is preserved, so an existing client is unaffected.
    assert.deepEqual(op.legacyAnyOf, ['content.read', 'content'], op.routeId);
    // Quota buckets stay frozen to the pre-migration set.
    assert.deepEqual(op.quotaBuckets, op.legacyAnyOf, op.routeId);
    for (const scope of GRANULAR) {
      assert.ok(!op.quotaBuckets.includes(scope), `${op.routeId} charges ${scope}`);
    }
    assert.deepEqual(op.deprecatedForNewClients, ['content.read', 'content']);
  }
});

test('the owner assignment rules produced the expected scopes', () => {
  const assigned = new Map(
    contract.supplementalOperations.assigned.map((entry) => [
      entry.gatewayPath,
      entry.granularAnyOf[0],
    ]),
  );

  assert.deepEqual(
    [...assigned.entries()].sort(),
    [
      ['/api/v4/audio/qaris', 'content.audio.read'],
      ['/api/v4/audio/qaris/:id', 'content.audio.read'],
      ['/api/v4/audio/qaris/:id/audio_files/:ext', 'content.audio.read'],
      ['/api/v4/audio/qaris/related/:id', 'content.audio.read'],
      ['/api/v4/audio/sections', 'content.audio.read'],
      ['/api/v4/audio/surahs', 'content.audio.read'],
      ['/api/v4/audio/surahs/:id', 'content.audio.read'],
      ['/api/v4/hadith_references/by_urn/:urn', 'content.hadith.read'],
      ['/api/v4/mushafs', 'content.quran.read'],
      ['/api/v4/mutashabihat/by_key/:verse_key', 'content.quran.read'],
      ['/api/v4/mutashabihat/groups', 'content.quran.read'],
      ['/api/v4/mutashabihat/groups/:id', 'content.quran.read'],
      ['/api/v4/related_verses/by_key/:verse_key', 'content.quran.read'],
      ['/api/v4/related_verses/by_key/:verse_key/grouped', 'content.quran.read'],
      ['/api/v4/related_verses/relations', 'content.quran.read'],
      ['/api/v4/related_verses/relations/:id', 'content.quran.read'],
      ['/api/v4/related_verses/relations/:id/:sub_relation_id', 'content.quran.read'],
      ['/api/v4/resources/word_by_word_translations', 'content.translations.read'],
      ['/api/v4/verses/filter', 'content.quran.read'],
    ].sort(),
  );
});

test('routes left unassigned are recorded with a reason, not omitted', () => {
  const unassigned = contract.supplementalOperations.deliberatelyUnassigned;

  assert.equal(unassigned.length, contract.counts.supplementalOperationsUnassigned);
  assert.deepEqual(
    unassigned.map((entry) => entry.gatewayPath).sort(),
    ['/api/v4/resources/changes', '/api/v4/search', '/api/v4/suggest'],
  );
  for (const entry of unassigned) {
    assert.ok(entry.reason, `${entry.gatewayPath} has no reason`);
    // None of them may appear as an operation: they stay on legacy-only access.
    assert.ok(
      !contract.operations.some((op) => op.gatewayPath === entry.gatewayPath),
      `${entry.gatewayPath} must not become a contract operation`,
    );
  }
});

test('the separately approved search surface gains no content successor', () => {
  // Giving these a successor would make the new scopes a second route to the `search` permission.
  for (const gatewayPath of ['/api/v4/search', '/api/v4/suggest']) {
    assert.ok(!contract.operations.some((op) => op.gatewayPath === gatewayPath));
  }
});

test('per-scope counts separate sheet-derived from owner-assigned operations', () => {
  for (const scope of contract.scopes) {
    const owned = contract.operations.filter((op) => op.granularAnyOf[0] === scope.machineName);
    const fromSheet = owned.filter((op) => op.origin === 'spreadsheet');

    assert.equal(scope.operationCount, fromSheet.length, scope.machineName);
    assert.equal(
      scope.supplementalOperationCount,
      owned.length - fromSheet.length,
      scope.machineName,
    );
    // The sheet-derived numbers must still match Appendix A1 exactly.
    assert.equal(scope.sourceRows.length, fromSheet.length);
  }

  // Appendix A1's totals are unchanged by the owner assignment.
  const sheetTotal = contract.scopes.reduce((sum, scope) => sum + scope.operationCount, 0);
  assert.equal(sheetTotal, 95);
});

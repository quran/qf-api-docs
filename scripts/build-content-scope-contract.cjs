#!/usr/bin/env node
/**
 * Build the pinned content-scopes contract from the immutable spreadsheet snapshot
 * plus the reviewed policy inputs.
 *
 * Inputs (both committed, both hashed into the output):
 *   contracts/content-scopes/source/QF_API_Endpoints.snapshot.csv
 *   contracts/content-scopes/policy.json
 *
 * Outputs:
 *   contracts/content-scopes/v1.json                 the contract consumers pin
 *   contracts/content-scopes/provenance.json         all 208 rows, mapped or explicitly not
 *
 * Nothing here reads a live spreadsheet, and nothing here decides policy: policy.json
 * carries the owner decisions and the observed gateway behavior, each with its source.
 *
 * Usage:
 *   node scripts/build-content-scope-contract.cjs [--check]
 *
 * --check re-generates in memory and fails if the committed artifacts differ, which is
 * what CI runs so a stale contract or an edited-by-hand contract cannot merge.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const repoRoot = path.join(__dirname, '..');
const contractDir = path.join(repoRoot, 'contracts', 'content-scopes');
const snapshotPath = path.join(contractDir, 'source', 'QF_API_Endpoints.snapshot.csv');
const policyPath = path.join(contractDir, 'policy.json');
const contractPath = path.join(contractDir, 'v1.json');
const provenancePath = path.join(contractDir, 'provenance.json');
// Canonical hash consumers pin. Each consumer records this value alongside its copy of the
// contract (or of the OpenAPI metadata generated from it). Whether a consumer's own CI checks its
// recorded hash is up to that repository; `--check` here only guards this repository's artifacts.
const hashPath = path.join(contractDir, 'v1.sha256');

const CONTENT_FAMILY = 'Content APIs (v4)';
const CONTENT_UPSTREAM_PREFIX = '/api/v4';
const REFLECT_SHEET_PREFIX = '/quran-reflect/';

/**
 * Normalize line endings before hashing or parsing.
 *
 * The repository is checked out with core.autocrlf on some platforms, so the same committed
 * blob can reach disk as LF or CRLF. The contract pins the sha256 of its inputs and consumers
 * pin the contract hash, so hashing raw bytes would make those hashes platform-dependent and
 * break `contract:check` on a fresh Windows checkout. .gitattributes also pins these paths to
 * eol=lf; this keeps the hash correct even in a tree that predates that.
 */
const normalizeEol = (text) => text.split('\r\n').join('\n');

const sha256 = (value) => crypto.createHash('sha256').update(normalizeEol(value)).digest('hex');

/**
 * policy.json carries `$comment` keys so every policy input can cite its owner decision or
 * source file inline. They are documentation, never data: strip them before use so a comment
 * can never be mistaken for a scope label, a scope name or a route.
 */
const withoutComments = (object) =>
  Object.fromEntries(Object.entries(object).filter(([key]) => !key.startsWith('$')));

/** Minimal RFC 4180 CSV parser: the snapshot is committed, so this only needs to be correct. */
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const [header, ...body] = rows;
  return body
    .filter((cells) => cells.some((cell) => cell !== ''))
    .map((cells) => Object.fromEntries(header.map((key, idx) => [key, cells[idx] ?? ''])));
};

/** `{reciter_id}` -> `:reciter_id`, matching the gateway's dynamic-segment spelling. */
const toGatewayTemplate = (openApiPath) => openApiPath.replace(/\{([^}]+)\}/gu, ':$1');

/** Path parameter names, in order, so aliases can be compared on shape rather than spelling. */
const pathParams = (openApiPath) =>
  [...openApiPath.matchAll(/\{([^}]+)\}/gu)].map((match) => match[1]);

const resolveService = (sheetPath) =>
  sheetPath.startsWith(REFLECT_SHEET_PREFIX) ? 'quran-reflect' : 'content';

/**
 * Gateway route key path: what remains after the gateway strips the leading service segment.
 * content        https://apis.quran.foundation/content/api/v4/chapters   -> /api/v4/chapters
 * quran-reflect  https://apis.quran.foundation/quran-reflect/v1/posts/feed -> /v1/posts/feed
 * Derived per service, never by unrestricted substring replacement (Appendix A2).
 */
const resolveGatewayPath = (service, sheetPath) => {
  if (service === 'quran-reflect') {
    return toGatewayTemplate(sheetPath.slice('/quran-reflect'.length));
  }
  return toGatewayTemplate(`${CONTENT_UPSTREAM_PREFIX}${sheetPath}`);
};

const resolveRouteId = (service, operationId) =>
  service === 'quran-reflect'
    ? `quran-reflect.v1.public.${operationId}`
    : `content.v4.${operationId}`;

/** Pick the observed legacy rule for an operation. Exact route rules win over the wildcard. */
const matchLegacyRule = (rules, { gatewayService, method, gatewayPath }) => {
  const routeRule = rules.find(
    (rule) =>
      rule.appliesTo.gatewayService === gatewayService &&
      rule.appliesTo.method === method &&
      Array.isArray(rule.appliesTo.gatewayPaths) &&
      rule.appliesTo.gatewayPaths.includes(gatewayPath),
  );
  if (routeRule) return routeRule;

  return rules.find(
    (rule) =>
      rule.appliesTo.gatewayService === gatewayService &&
      rule.appliesTo.method === method &&
      !rule.appliesTo.gatewayPaths,
  );
};

/**
 * @param {{ policy?: object }} [options] - `policy` replaces the committed policy.json, so tests
 *   can exercise a malformed policy without touching the file on disk.
 */
const build = ({ policy: injectedPolicy } = {}) => {
  const snapshotRaw = normalizeEol(fs.readFileSync(snapshotPath, 'utf8'));
  const policyRaw =
    injectedPolicy === undefined
      ? normalizeEol(fs.readFileSync(policyPath, 'utf8'))
      : `${JSON.stringify(injectedPolicy, null, 2)}\n`;
  const policy = JSON.parse(policyRaw);
  const scopeMap = withoutComments(policy.scopeMap);
  const labelOverrides = withoutComments(policy.labelOverrides);
  const rows = parseCsv(snapshotRaw);

  const errors = [];
  const fail = (message) => errors.push(message);

  if (rows.length !== 208) {
    fail(`snapshot must hold 208 data rows, found ${rows.length}`);
  }

  const operations = [];
  const provenance = [];
  const seenNormalizedKeys = new Map();
  const seenRouteIds = new Map();

  for (const row of rows) {
    const sheetRow = Number(row.sheet_row);
    const family = row['API Family'];
    const method = row.Method.toUpperCase();
    const sheetPath = row['API Path'];
    const operationId = row['Operation ID'];
    const labelOriginal = row['Proposed scope'];
    const environment = policy.environmentMap[row.Environment];

    if (!environment) {
      fail(`row ${sheetRow}: unmapped Environment ${JSON.stringify(row.Environment)}`);
    }

    if (family !== CONTENT_FAMILY) {
      // Appendix A3: User / OAuth2 / Search rows are regression inventory. They keep full
      // provenance, they are never migrated, and their permissions are never merged with the
      // new content scopes.
      provenance.push({
        sheetRow,
        family,
        method,
        sheetPath,
        operationId,
        sheetLabel: labelOriginal,
        authType: row['Auth Type'],
        consentCategory: row['Consent category'],
        environment,
        disposition: 'regression-inventory-not-migrated',
        dispositionReason:
          'Non-content API family. Appendix A3: preserve existing independent policy; requires separate approval to change.',
      });
      continue;
    }

    const override = labelOverrides[String(sheetRow)];
    const label = override ? override.label : labelOriginal;
    const granular = scopeMap[label];

    if (!granular) {
      fail(`row ${sheetRow}: no machine scope mapped for label ${JSON.stringify(label)}`);
      continue;
    }

    const service = resolveService(sheetPath);
    const gatewayPath = resolveGatewayPath(service, sheetPath);
    const routeId = resolveRouteId(service, operationId);
    const legacyRule = matchLegacyRule(policy.observedLegacyPolicy.rules, {
      gatewayService: service,
      method,
      gatewayPath,
    });

    if (!legacyRule) {
      fail(
        `row ${sheetRow}: no observed legacy authorization rule for ${service} ${method} ${gatewayPath}`,
      );
      continue;
    }

    // A2: conflicting normalized keys are build failures, never last-row-wins.
    const normalizedKey = `${service}|${method}|${gatewayPath}|${environment}`;
    if (seenNormalizedKeys.has(normalizedKey)) {
      fail(
        `row ${sheetRow}: normalized key collision with row ${seenNormalizedKeys.get(normalizedKey)} (${normalizedKey})`,
      );
      continue;
    }
    seenNormalizedKeys.set(normalizedKey, sheetRow);

    if (seenRouteIds.has(routeId)) {
      fail(`row ${sheetRow}: routeId collision with row ${seenRouteIds.get(routeId)} (${routeId})`);
      continue;
    }
    seenRouteIds.set(routeId, sheetRow);

    const operation = {
      routeId,
      origin: 'spreadsheet',
      service,
      gatewayService: service,
      method,
      gatewayPath,
      upstreamPath: service === 'content' ? `${CONTENT_UPSTREAM_PREFIX}${sheetPath}` : gatewayPath,
      openApiPath: service === 'content' ? sheetPath : sheetPath,
      openApiDocument:
        service === 'content' ? 'openAPI/content/v4.json' : 'openAPI/content/v4.json',
      operationId,
      pathParams: pathParams(sheetPath),
      sourceRows: [sheetRow],
      sheetLabel: label,
      sheetLabelOriginal: labelOriginal,
      labelOverride: override
        ? { from: labelOriginal, to: label, reason: override.reason, requiresDecision: override.requiresDecision }
        : null,
      environments: [environment],
      authContext: policy.authContexts[service],
      legacyAnyOf: legacyRule.anyOf,
      legacyMatchSource: legacyRule.source,
      legacyRuleId: legacyRule.id,
      granularAnyOf: [granular],
      quotaBuckets: legacyRule.anyOf,
      rateLimitPolicyId: policy.quotaPolicy.rateLimitPolicyIds[legacyRule.id],
      responseBoundary: policy.responseBoundary.value,
      // Scopes on this operation that must never authorize a user-bound token.
      appCredentialsOnlyScopes: [granular].filter((scope) =>
        policy.appCredentialsOnlyScopes.scopes.includes(scope),
      ),
      deprecatedForNewClients: legacyRule.anyOf.filter((scope) =>
        policy.deprecatedForNewClients.scopes.includes(scope),
      ),
    };

    operations.push(operation);
    provenance.push({
      sheetRow,
      family,
      method,
      sheetPath,
      operationId,
      sheetLabel: labelOriginal,
      approvedLabel: label,
      authType: row['Auth Type'],
      consentCategory: row['Consent category'],
      environment,
      disposition: override ? 'mapped-with-approved-override' : 'mapped',
      dispositionReason: override ? override.reason : null,
      routeId,
      granularAnyOf: [granular],
      legacyAnyOf: legacyRule.anyOf,
    });
  }

  // ---- supplemental operations (not in the spreadsheet) -------------------------
  // Live routes the sheet never covered. Without them a granular-only client would be refused on
  // endpoints an existing client can call, narrowing access by omission rather than by review.
  // Their scope assignments are an owner instruction, recorded in policy.json with the rule that
  // produced each one; they are not inferred from the path here.
  const supplemental = policy.supplementalOperations ?? {};
  const supplementalOperations = [];

  for (const entry of supplemental.operations ?? []) {
    const granular = scopeMap[entry.label];
    if (!granular) {
      fail(
        `supplemental ${entry.gatewayPath}: no machine scope mapped for label ${JSON.stringify(entry.label)}`,
      );
      continue;
    }

    // Supplemental routes are content-service GETs reached through the wildcard today, so they
    // inherit exactly the same observed legacy policy as every other content operation.
    const legacyRule = matchLegacyRule(policy.observedLegacyPolicy.rules, {
      gatewayService: 'content',
      method: 'GET',
      gatewayPath: entry.gatewayPath,
    });
    if (!legacyRule) {
      fail(`supplemental ${entry.gatewayPath}: no observed legacy authorization rule`);
      continue;
    }

    const normalizedKey = `content|GET|${entry.gatewayPath}|production`;
    if (seenNormalizedKeys.has(normalizedKey)) {
      fail(
        `supplemental ${entry.gatewayPath}: collides with sheet row ${seenNormalizedKeys.get(normalizedKey)}`,
      );
      continue;
    }
    seenNormalizedKeys.set(normalizedKey, `supplemental:${entry.gatewayPath}`);

    const routeId = `content.v4.supplemental.${entry.gatewayPath
      .replace(/^\/api\/v4\//u, '')
      .replace(/\//gu, '.')
      .replace(/:/gu, '')}`;
    if (seenRouteIds.has(routeId)) {
      fail(`supplemental ${entry.gatewayPath}: routeId collision (${routeId})`);
      continue;
    }
    seenRouteIds.set(routeId, `supplemental:${entry.gatewayPath}`);

    // Supplemental routes were not published in the OpenAPI documents when they were assigned. One
    // that has since been documented names its path and operationId here, both or neither, and
    // the path must be the same route as the gateway path so the link cannot point at a different
    // operation.
    const hasOpenApiPath = entry.openApiPath !== undefined && entry.openApiPath !== null;
    const hasOperationId = entry.operationId !== undefined && entry.operationId !== null;
    if (hasOpenApiPath !== hasOperationId) {
      fail(`supplemental ${entry.gatewayPath}: openApiPath and operationId go together`);
      continue;
    }
    if (hasOpenApiPath) {
      const nonEmpty = (value) => typeof value === 'string' && value !== '';
      if (!nonEmpty(entry.openApiPath) || !nonEmpty(entry.operationId)) {
        fail(`supplemental ${entry.gatewayPath}: openApiPath and operationId must be non-empty strings`);
        continue;
      }
      if (toGatewayTemplate(`${CONTENT_UPSTREAM_PREFIX}${entry.openApiPath}`) !== entry.gatewayPath) {
        fail(`supplemental ${entry.gatewayPath}: openApiPath ${entry.openApiPath} is a different route`);
        continue;
      }
    }

    // An entry assigned by a later owner instruction records its own date and source; the
    // block-level values cover every entry that does not.
    const assignmentDate = entry.assignmentDate ?? supplemental.assignmentDate ?? null;
    const assignmentSource = entry.assignmentSource ?? supplemental.assignmentSource ?? null;
    for (const [field, value] of [
      ['assignmentDate', entry.assignmentDate],
      ['assignmentSource', entry.assignmentSource],
    ]) {
      if (value !== undefined && (typeof value !== 'string' || value === '')) {
        fail(`supplemental ${entry.gatewayPath}: ${field} must be a non-empty string`);
      }
    }

    supplementalOperations.push({
      routeId,
      origin: 'owner-assignment',
      service: 'content',
      gatewayService: 'content',
      method: 'GET',
      gatewayPath: entry.gatewayPath,
      upstreamPath: entry.gatewayPath,
      // Null for routes absent from the OpenAPI documents: they were not published there, which
      // is why the sheet never covered them. Consumers that key off OpenAPI will not see those.
      openApiPath: hasOpenApiPath ? entry.openApiPath : null,
      openApiDocument: hasOpenApiPath ? 'openAPI/content/v4.json' : null,
      operationId: hasOpenApiPath ? entry.operationId : null,
      pathParams: [...entry.gatewayPath.matchAll(/:([^/]+)/gu)].map((match) => match[1]),
      sourceRows: [],
      assignmentRule: entry.rule,
      assignmentDate,
      assignmentSource,
      sheetLabel: entry.label,
      sheetLabelOriginal: null,
      labelOverride: null,
      environments: ['production'],
      authContext: policy.authContexts.content,
      legacyAnyOf: legacyRule.anyOf,
      legacyMatchSource: legacyRule.source,
      legacyRuleId: legacyRule.id,
      granularAnyOf: [granular],
      quotaBuckets: legacyRule.anyOf,
      rateLimitPolicyId: policy.quotaPolicy.rateLimitPolicyIds[legacyRule.id],
      responseBoundary: policy.responseBoundary.value,
      appCredentialsOnlyScopes: [granular].filter((scope) =>
        policy.appCredentialsOnlyScopes.scopes.includes(scope),
      ),
      deprecatedForNewClients: legacyRule.anyOf.filter((scope) =>
        policy.deprecatedForNewClients.scopes.includes(scope),
      ),
    });
  }

  operations.sort((a, b) => a.sourceRows[0] - b.sourceRows[0]);
  supplementalOperations.sort((a, b) => a.gatewayPath.localeCompare(b.gatewayPath));
  operations.push(...supplementalOperations);
  provenance.sort((a, b) => a.sheetRow - b.sheetRow);

  // ---- alias reconciliation (A2) -------------------------------------------------
  // Routes whose path differs only in an aliased segment must resolve to the same scope,
  // otherwise the alias silently grants different rights than the route it mirrors.
  const aliasGroups = new Map();
  for (const op of operations) {
    if (op.service !== 'content') continue;
    const shape = op.gatewayPath
      .replace(/\/by_rub_el_hizb\//u, '/by_rub/')
      .replace(/:[^/]+/gu, ':p');
    if (!aliasGroups.has(shape)) aliasGroups.set(shape, []);
    aliasGroups.get(shape).push(op);
  }
  const aliasReconciliation = [];
  for (const [shape, group] of [...aliasGroups].sort(([a], [b]) => a.localeCompare(b))) {
    if (group.length < 2) continue;
    const scopes = [...new Set(group.map((op) => op.granularAnyOf[0]))];
    if (scopes.length !== 1) {
      fail(
        `alias group ${shape} resolves to conflicting scopes ${scopes.join(', ')} (rows ${group
          .map((op) => op.sourceRows[0])
          .join(', ')})`,
      );
    }
    aliasReconciliation.push({
      shape,
      members: group.map((op) => ({ sheetRow: op.sourceRows[0], gatewayPath: op.gatewayPath })),
      resolvedScope: scopes[0],
      equivalentPolicy: scopes.length === 1,
    });
  }

  // ---- dynamic-vs-literal precedence (A2) ---------------------------------------
  // The gateway checks exact keys before dynamic ones (src/libs/oauth.ts), so a literal
  // route always wins over a dynamic sibling. Record every such pair explicitly and require
  // that both sides resolve to the same scope, so precedence can never change effective rights.
  const precedencePairs = [];
  for (const dynamic of operations) {
    if (!dynamic.gatewayPath.includes(':')) continue;
    const prefix = dynamic.gatewayPath.slice(0, dynamic.gatewayPath.lastIndexOf('/') + 1);
    if (dynamic.gatewayPath.slice(prefix.length).includes('/')) continue;
    for (const literal of operations) {
      if (literal === dynamic || literal.service !== dynamic.service) continue;
      if (literal.gatewayPath.includes(':')) continue;
      if (!literal.gatewayPath.startsWith(prefix)) continue;
      if (literal.gatewayPath.slice(prefix.length).includes('/')) continue;
      if (literal.granularAnyOf[0] !== dynamic.granularAnyOf[0]) {
        fail(
          `precedence hazard: literal ${literal.gatewayPath} (row ${literal.sourceRows[0]}, ${literal.granularAnyOf[0]}) ` +
            `shadows dynamic ${dynamic.gatewayPath} (row ${dynamic.sourceRows[0]}, ${dynamic.granularAnyOf[0]}) with a different scope`,
        );
      }
      precedencePairs.push({
        literal: { sheetRow: literal.sourceRows[0], gatewayPath: literal.gatewayPath },
        dynamic: { sheetRow: dynamic.sourceRows[0], gatewayPath: dynamic.gatewayPath },
        resolvedScope: literal.granularAnyOf[0],
        winner: 'literal',
        winnerSource: 'src/libs/oauth.ts :: getOauth2ScopeMatch checks exact keys before dynamic keys',
      });
    }
  }

  // ---- scope catalog -------------------------------------------------------------
  const scopeCatalog = Object.entries(scopeMap).map(([label, machineName]) => {
    const owned = operations.filter((op) => op.granularAnyOf[0] === machineName);
    const fromSheet = owned.filter((op) => op.origin === 'spreadsheet');
    return {
      machineName,
      displayLabel: label,
      description: policy.scopeDescriptions[machineName],
      grantType: 'read',
      // Sheet-derived count, so it stays comparable with Appendix A1's per-scope numbers.
      operationCount: fromSheet.length,
      supplementalOperationCount: owned.length - fromSheet.length,
      sourceRows: fromSheet.map((op) => op.sourceRows[0]),
      partOfC8: machineName !== 'content.reflections.read',
    };
  });

  const c8 = scopeCatalog.filter((s) => s.partOfC8).map((s) => s.machineName);
  const reflectionRoutes = operations.filter(
    (op) => op.granularAnyOf[0] === 'content.reflections.read',
  );
  const granularScopes = scopeCatalog.map((s) => s.machineName);
  const legacyContentScopes = policy.deprecatedForNewClients.scopes;
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isStringArray = (value) =>
    Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '');
  const isNonEmptyString = (value) => typeof value === 'string' && value !== '';
  // False, never a TypeError, for a missing or malformed list, so the build reports its own error.
  const sameSet = (a, b) =>
    isStringArray(a) &&
    a.length === b.length &&
    new Set(a).size === a.length &&
    a.every((scope) => b.includes(scope));
  const commentText = (comment) =>
    Array.isArray(comment) ? comment.join(' ') : typeof comment === 'string' ? comment : '';

  // ---- out-of-scope operations (A3) -------------------------------------------------
  // Published Content operations this contract deliberately does not map (today: Qira'at). Each
  // is listed by method, path and operationId so the OpenAPI metadata check still fails on any
  // operation nobody has assigned a disposition to. They keep their existing scope policy, which
  // must be one of the out-of-scope scopes: never a granular scope and never `content`.
  const outOfScopeOperations = [];
  const coveredOpenApiKeys = new Set(
    operations
      .filter((op) => op.openApiPath)
      .map((op) => `${op.method} ${op.openApiPath}`),
  );
  const outOfScopePolicy = policy.outOfScopeOperations;
  if (!isObject(outOfScopePolicy) || !Array.isArray(outOfScopePolicy.groups)) {
    fail('policy.outOfScopeOperations.groups must be an array');
  }
  const outOfScopeGroups = Array.isArray(outOfScopePolicy?.groups) ? outOfScopePolicy.groups : [];
  const outOfScopeScopes = isStringArray(policy.outOfScope?.scopes) ? policy.outOfScope.scopes : [];
  const HTTP_METHOD_NAMES = new Set(['GET', 'PUT', 'POST', 'DELETE', 'PATCH']);
  for (const [index, group] of outOfScopeGroups.entries()) {
    const label = `out-of-scope group ${isObject(group) && group.id ? group.id : `#${index}`}`;
    if (!isObject(group)) {
      fail(`${label} must be an object`);
      continue;
    }
    for (const field of ['id', 'disposition', 'acceptedScopesSource', 'reason']) {
      if (!isNonEmptyString(group[field])) fail(`${label}: ${field} is required`);
    }
    if (group.disposition !== 'out-of-scope-existing-scope-policy') {
      fail(`${label}: disposition must be out-of-scope-existing-scope-policy`);
    }
    if (!isStringArray(group.acceptedScopes) || group.acceptedScopes.length === 0) {
      fail(`${label}: acceptedScopes must be a non-empty list of scopes`);
    } else {
      for (const scope of group.acceptedScopes) {
        if (!outOfScopeScopes.includes(scope)) {
          fail(`${label}: accepted scope ${scope} is not listed in outOfScope.scopes`);
        }
      }
    }
    if (!Array.isArray(group.operations) || group.operations.length === 0) {
      fail(`${label}: operations must be a non-empty array`);
      continue;
    }
    for (const entry of group.operations) {
      if (!isObject(entry)) {
        fail(`${label}: every operation must be an object`);
        continue;
      }
      const method = typeof entry.method === 'string' ? entry.method.toUpperCase() : '';
      if (!HTTP_METHOD_NAMES.has(method)) {
        fail(`${label}: ${JSON.stringify(entry.method)} is not an HTTP method`);
        continue;
      }
      if (!isNonEmptyString(entry.openApiPath) || !isNonEmptyString(entry.operationId)) {
        fail(`${label}: ${method} entries need openApiPath and operationId`);
        continue;
      }
      // The gateway's own spelling (e.g. :verseKey), recorded from its route file. It must have
      // the same shape as the OpenAPI path; only parameter names may differ.
      const shape = (value) => value.replace(/\{[^}]+\}|:[^/]+/gu, ':p');
      if (
        !isNonEmptyString(entry.gatewayPath) ||
        shape(entry.gatewayPath) !== shape(`${CONTENT_UPSTREAM_PREFIX}${entry.openApiPath}`)
      ) {
        fail(`${label}: ${method} ${entry.openApiPath} needs a gatewayPath of the same shape`);
        continue;
      }
      const key = `${method} ${entry.openApiPath}`;
      if (coveredOpenApiKeys.has(key)) {
        fail(`out-of-scope ${key} is also mapped by the contract`);
        continue;
      }
      coveredOpenApiKeys.add(key);
      outOfScopeOperations.push({
        group: group.id,
        disposition: group.disposition,
        method,
        openApiPath: entry.openApiPath,
        openApiDocument: 'openAPI/content/v4.json',
        operationId: entry.operationId,
        gatewayService: 'content',
        gatewayPath: entry.gatewayPath,
        acceptedScopes: group.acceptedScopes,
        acceptedScopesSource: group.acceptedScopesSource,
        reason: group.reason,
      });
    }
  }

  // ---- new-client baseline (D5) -------------------------------------------------------
  // The client-kind split must agree with the scope sets above, so a policy edit cannot give a
  // public client a scope it can never use or hand a confidential client anything beyond C8.
  const baseline = isObject(policy.newClientBaseline) ? policy.newClientBaseline : {};
  const confidential = baseline.byClientKind?.confidential;
  const publicKind = baseline.byClientKind?.public;
  if (!isObject(confidential) || !isObject(publicKind)) {
    fail('newClientBaseline must define byClientKind.confidential and byClientKind.public');
  } else {
    if ('removeFromBaseline' in baseline || 'addToBaseline' in baseline) {
      fail('newClientBaseline must not carry top-level add/remove lists; use byClientKind');
    }
    if (
      confidential.requiresClientType !== 'confidential' ||
      confidential.requiresGrantType !== 'client_credentials'
    ) {
      fail('newClientBaseline confidential clients must require type confidential and client_credentials');
    }
    if (!sameSet(confidential.removeFromBaseline, legacyContentScopes)) {
      fail('newClientBaseline confidential clients must lose exactly the legacy content scopes');
    }
    if (!sameSet(confidential.addToBaseline, c8)) {
      fail('newClientBaseline confidential clients must gain exactly the C8 scopes');
    }
    // Platform's apply_new_client_baseline adds these only when the baseline held legacy content
    // read, and only when it covers every public reflection route. Both must stay true.
    for (const flag of [
      'addOnlyIfBaselineHeldLegacyContentRead',
      'addReflectionSuccessorOnlyIfBaselineCoversAllPublicReflectionRoutes',
    ]) {
      if (confidential[flag] !== true) {
        fail(`newClientBaseline confidential clients must set ${flag} to true (Platform enforces it)`);
      }
    }
    if (!sameSet(publicKind.removeFromBaseline, [...legacyContentScopes, ...granularScopes])) {
      fail('newClientBaseline public clients must lose every legacy and granular Content scope');
    }
    if (!Array.isArray(publicKind.addToBaseline) || publicKind.addToBaseline.length !== 0) {
      fail('newClientBaseline public clients must gain no scope');
    }
    if (baseline.unknownClientKindTreatedAs !== 'public') {
      fail('newClientBaseline must treat an unknown client kind as public (fail closed)');
    }
  }

  // ---- granular issuance gate (D1, C7 stage 1) ---------------------------------------
  const issuance = isObject(policy.granularIssuance) ? policy.granularIssuance : null;
  if (!issuance || issuance.requiresContractStatus !== 'approved') {
    fail('granularIssuance must require an approved contract before granular scopes are issued');
  } else if (
    issuance.allowlistedGrantsMakeNamesPermanent !== false ||
    issuance.allowlistedGrantsOnD1Rename !== 'revoke'
  ) {
    fail('granularIssuance must keep allowlisted test grants provisional and revocable');
  }

  // ---- status (decisions.md) ---------------------------------------------------------
  // The note travels with the status in policy.json, so flipping one without the other is a
  // reviewed policy edit rather than a stale string left behind in the generator.
  if (!['proposed-pending-approval', 'approved'].includes(policy.status)) {
    fail('policy status must be proposed-pending-approval or approved');
  }
  if (!isNonEmptyString(policy.statusNote)) {
    fail('policy must carry a statusNote describing its status');
  }

  const contract = {
    contractVersion: policy.contractVersion,
    status: policy.status,
    statusNote: policy.statusNote,
    generatedBy: 'scripts/build-content-scope-contract.cjs',
    inputs: {
      sourceSnapshot: {
        path: 'contracts/content-scopes/source/QF_API_Endpoints.snapshot.csv',
        sha256: sha256(snapshotRaw),
        rowCount: rows.length,
      },
      policy: {
        path: 'contracts/content-scopes/policy.json',
        sha256: sha256(policyRaw),
      },
    },
    responseBoundary: {
      value: policy.responseBoundary.value,
      requiresDecision: 'D4',
      note: policy.responseBoundary.$comment.join(' '),
    },
    scopes: scopeCatalog,
    legacyScopes: policy.deprecatedForNewClients.scopes.map((scope) => ({
      machineName: scope,
      deprecatedForNewClients: true,
      stillValidForExistingIdentities: true,
      note:
        scope === 'content'
          ? 'Umbrella. Remains broad after migration: removing one granular successor does not narrow a client that still holds it. Retirement is a separate, unscheduled project with no assumed sunset date.'
          : 'Legacy read alternative. Continues to authorize every previously covered read.',
    })),
    outOfScopeScopes: policy.outOfScope.scopes,
    appCredentialsOnlyScopes: {
      $comment: policy.appCredentialsOnlyScopes.$comment.join(' '),
      scopes: policy.appCredentialsOnlyScopes.scopes,
    },
    migration: {
      c8,
      c8Rule: policy.migration.c8Rule,
      reflectionsRule: {
        ...policy.migration.reflectionsRule,
        requiredRouteCoverage: reflectionRoutes.map((op) => ({
          routeId: op.routeId,
          gatewayPath: op.gatewayPath,
          legacyAnyOf: op.legacyAnyOf,
        })),
      },
      equivalentSuccessors: {
        $comment:
          "A' = A union equivalentSuccessors_v1(A). Finite and approved; never 'every scope starting with content.'",
        rules: [
          {
            id: 'c8-from-legacy-content-read',
            whenScopeSetIntersects: policy.migration.c8Rule.requiresIntersectionWith,
            grants: c8,
          },
          {
            id: 'reflections-from-full-public-coverage',
            whenScopeSetCoversAllOf: reflectionRoutes.map((op) => op.legacyAnyOf),
            grants: ['content.reflections.read'],
            requiresDecision: 'D3',
          },
        ],
      },
      preservedFields: [
        'clientId',
        'clientSecret',
        'redirectUris',
        'audience',
        'grantTypes',
        'responseTypes',
        'tokenEndpointAuthMethod',
        'metadata',
        'lifecycleState',
        'quotaConfiguration',
      ],
    },
    newClientBaseline: policy.newClientBaseline,
    granularIssuance: { ...issuance, $comment: commentText(issuance?.$comment) },
    outOfScopeOperations: {
      $comment: commentText(outOfScopePolicy?.$comment),
      operations: outOfScopeOperations,
    },
    quotaPolicy: {
      globalBucketAlwaysCharged: policy.quotaPolicy.globalBucketAlwaysCharged,
      note: policy.quotaPolicy.$comment.join(' '),
    },
    aliasReconciliation,
    precedencePairs,
    supplementalOperations: {
      $comment:
        'Routes absent from the spreadsheet. Assignments are an owner instruction, not inferred here.',
      assignmentDate: supplemental.assignmentDate ?? null,
      assignmentSource: supplemental.assignmentSource ?? null,
      // An entry assigned by a later owner instruction carries its own date and source here too,
      // so the summary never presents it as covered by the block-level instruction.
      assigned: supplementalOperations.map((op) => {
        const entry = (supplemental.operations ?? []).find(
          (candidate) => candidate.gatewayPath === op.gatewayPath,
        );
        return {
          gatewayPath: op.gatewayPath,
          granularAnyOf: op.granularAnyOf,
          rule: op.assignmentRule,
          ...(entry?.assignmentDate !== undefined && { assignmentDate: op.assignmentDate }),
          ...(entry?.assignmentSource !== undefined && { assignmentSource: op.assignmentSource }),
        };
      }),
      deliberatelyUnassigned: supplemental.deliberatelyUnassigned ?? [],
    },
    counts: {
      sheetRowsTotal: rows.length,
      contentRowsMapped: operations.filter((op) => op.origin === 'spreadsheet').length,
      supplementalOperationsAssigned: supplementalOperations.length,
      supplementalOperationsUnassigned: (supplemental.deliberatelyUnassigned ?? []).length,
      operationsTotal: operations.length,
      outOfScopeOperations: outOfScopeOperations.length,
      regressionInventoryRows: provenance.filter(
        (p) => p.disposition === 'regression-inventory-not-migrated',
      ).length,
      byScope: Object.fromEntries(scopeCatalog.map((s) => [s.machineName, s.operationCount])),
    },
    operations,
  };

  const provenanceDoc = {
    contractVersion: policy.contractVersion,
    sourceSnapshotSha256: sha256(snapshotRaw),
    sheetUrl:
      'https://docs.google.com/spreadsheets/d/1eyyhzsAq925Hj9mE-FgvncOoENVLxZdqV3NB9s4fNhI/edit',
    sheetTab: 'QF_API_Endpoints.csv',
    rows: provenance,
  };

  if (errors.length > 0) {
    const err = new Error(`contract build failed:\n  - ${errors.join('\n  - ')}`);
    err.buildErrors = errors;
    throw err;
  }

  return { contract, provenanceDoc };
};

const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;

const main = () => {
  const checkOnly = process.argv.includes('--check');
  const { contract, provenanceDoc } = build();
  const nextContract = serialize(contract);
  const nextProvenance = serialize(provenanceDoc);

  const nextHash = `${sha256(nextContract)}  contracts/content-scopes/v1.json
`;

  if (checkOnly) {
    const drift = [];
    for (const [file, next] of [
      [contractPath, nextContract],
      [provenancePath, nextProvenance],
      [hashPath, nextHash],
    ]) {
      const current = fs.existsSync(file) ? normalizeEol(fs.readFileSync(file, 'utf8')) : null;
      if (current !== next) drift.push(path.relative(repoRoot, file));
    }
    if (drift.length > 0) {
      console.error(
        `Committed contract artifacts are stale or hand-edited: ${drift.join(', ')}\n` +
          'Run: node scripts/build-content-scope-contract.cjs',
      );
      process.exit(1);
    }
    console.log(`content-scopes contract up to date (${contract.operations.length} operations)`);
    return;
  }

  fs.writeFileSync(contractPath, nextContract);
  fs.writeFileSync(provenancePath, nextProvenance);
  fs.writeFileSync(hashPath, nextHash);
  console.log(
    `wrote ${path.relative(repoRoot, contractPath)} ` +
      `(${contract.operations.length} operations, contract sha256 ${sha256(nextContract)})`,
  );
  console.log(`wrote ${path.relative(repoRoot, provenancePath)} (${provenanceDoc.rows.length} rows)`);
  console.log(`wrote ${path.relative(repoRoot, hashPath)}`);
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { build, parseCsv, toGatewayTemplate, resolveGatewayPath, resolveService, sha256, normalizeEol };

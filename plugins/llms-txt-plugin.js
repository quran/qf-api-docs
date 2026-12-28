'use strict';

/**
 * Docusaurus plugin: generates /llms.txt from the docs/ source files at build time.
 *
 * Runs in the postBuild hook so the output file in the build directory is always
 * up to date, regardless of what is committed to static/llms.txt.
 *
 * The static/llms.txt file is kept as a fallback for the dev server and as a
 * human-readable reference, but the deployed copy is always freshly generated.
 */

const fs = require('fs');
const path = require('path');
const { exportMarkdownFiles } = require('../src/build-markdown.cjs');

const BASE_URL = 'https://api-docs.quran.foundation';
const API_VERSION_ROOTS = {
  analytics_apis_versioned: '1.0.0',
  content_apis_versioned: '4.0.0',
  oauth2_apis_versioned: '1.0.0',
  search_apis_versioned: '1.0.0',
  user_related_apis_versioned: '1.0.0',
};

function canonicalDocsUrl(url) {
  if (!url.startsWith(`${BASE_URL}/docs`)) return url;
  return url.endsWith('/') ? url : `${url}/`;
}

function canonicalApiDocPath(rel) {
  const [family, slug, ...rest] = rel.split('/');
  const currentVersion = API_VERSION_ROOTS[family];

  if (!currentVersion || slug === currentVersion || rest.length > 0) {
    return rel;
  }

  if (family === 'user_related_apis_versioned' && slug === 'scopes') {
    return rel;
  }

  return `${family}/${currentVersion}/${slug}`;
}

const SECTION_ORDER = [
  'Getting Started',
  'SDKs',
  'Content APIs v4',
  'User APIs v1',
  'User APIs v1 (Pre-live)',
  'OAuth2 APIs v1',
  'Search APIs v1',
  'Analytics APIs v1',
  'Tutorials',
];

const URL_PRIORITY = [
  `${BASE_URL}/docs/developer-journey/`,
  `${BASE_URL}/docs/connected-apps/`,
  `${BASE_URL}/docs/api-reference/`,
  `${BASE_URL}/docs/tutorials/oidc/starter-with-npx/`,
  `${BASE_URL}/docs/sdk/javascript/`,
  `${BASE_URL}/docs/sdk/javascript/app-shapes/`,
  `${BASE_URL}/docs/sdk/javascript/runtime-matrix/`,
  `${BASE_URL}/docs/sdk/javascript/auth-matrix/`,
  `${BASE_URL}/docs/sdk/javascript/entrypoint-matrix/`,
  `${BASE_URL}/docs/sdk/javascript/apis-by-runtime/`,
  `${BASE_URL}/docs/sdk/javascript/server-quickstart/`,
  `${BASE_URL}/docs/sdk/javascript/public-quickstart/`,
  `${BASE_URL}/docs/sdk/javascript/full-stack/`,
  `${BASE_URL}/docs/sdk/javascript/common-errors/`,
  `${BASE_URL}/docs/sdk/javascript/migration-cheat-sheet/`,
  `${BASE_URL}/docs/sdk/python/`,
  `${BASE_URL}/docs/sdk/python/authentication/`,
  `${BASE_URL}/docs/sdk/python/content/`,
  `${BASE_URL}/docs/sdk/python/search/`,
  `${BASE_URL}/docs/sdk/python/user-apis/`,
  `${BASE_URL}/docs/sdk/python/common-errors/`,
  `${BASE_URL}/docs/tutorials/oidc/user-apis-quickstart/`,
  `${BASE_URL}/docs/tutorials/oidc/getting-started-with-oauth2/`,
].map(canonicalDocsUrl);

// Directories to skip during the docs walk
const VERSIONED_DIR_RE = /^\d+\.\d+\.\d+$/;

const OPENAPI_HEADER = [
  '# Quran Foundation API',
  '',
  '> API documentation for Quran.com analytics, content, search, user, and authentication APIs.',
  '',
  '## Create an app and get credentials',
  '',
  'Quran Foundation API requests need credentials from an app. Create the app in Developer Console or from the terminal. Both ways create it in pre-live and production.',
  '',
  '- **Developer Console:** [create the app in a browser](https://dev-console.quran.foundation/projects/new).',
  '- **Terminal:** use `@quranjs/create-app` 0.4.0 or later, in this order:',
  '  1. Sign in with `npx @quranjs/create-app@latest login`, which opens a browser for the developer. An agent without a browser needs a Personal CLI Key instead: the developer creates it on the Developer Console Account page and sets it as `QF_CLI_TOKEN`. Never commit that key or write it to the app\'s env file.',
  '  2. Ask the developer to read the Developer Terms (linked under Policies and Rendering below). Pass `--accept-terms` only after they confirm that they accept them.',
  '  3. Create one app, with the command that fits. Every run creates a new app and replaces the credentials already in `.env`.',
  '     - Quran content only: `npx @quranjs/create-app@latest apps create --name "YOUR_APP_NAME" --capability api-access --env production --accept-terms --yes`',
  '     - Quran ID sign-in and User APIs (this app can read Quran content too): `npx @quranjs/create-app@latest apps create --name "YOUR_APP_NAME" --capability oauth --redirect-uri http://localhost:3000/callback --post-logout-redirect-uri http://localhost:3000/callback --env prelive --accept-terms --yes`. Sign-in works right away in pre-live. In production, the developer first requests the `openid` scope in Developer Console under Permissions.',
  '     - Quran ID sign-in for a mobile or browser-only app without a backend: the same command as above plus `--client-type public`. That app has no Client Secret and cannot call the Content APIs.',
  '  4. Make sure `.gitignore` lists `.env`. Never commit that file.',
  '',
  '`apps create` saves `QF_CLIENT_ID`, `QF_CLIENT_SECRET`, and `QF_ENV` in `.env` and does not print the secret. It saves one environment: `--env production`, or `--env prelive` (the default). Each environment has its own Client ID, Client Secret, and hosts. To get the other pair later, the developer opens the app\'s Credentials page in Developer Console, chooses that environment, copies its Client ID, and rotates its Client Secret. The Starter With NPX page (linked under Agent Prompts and Starters below) has more options.',
  '',
  '## Environment limitations',
  '',
  '**Prelive Content API limitation:** The prelive environment is for testing and development only. Its Quran content dataset includes only Al-Fatihah (surah 1) and Al-Baqarah (surah 2). Test content requests using these surahs. For the complete 114-surah Quran dataset, use the production environment — default Production Content read permissions are granted immediately when you create a Backend/server app in Developer Console, with no manual approval wait.',
  '',
  'This limitation applies to Quran content in the Content API, not to User-related APIs. Manual Quran Foundation approval is only required for additional Production permissions (such as Search, Analytics events, App State, or User APIs that access user data). See the [Content APIs Quickstart](https://api-docs.quran.foundation/docs/quickstart/) for environment URLs and setup.',
  '',
  '## Legacy API Deprecation',
  '',
  '**Deprecated legacy hosts:** The unauthenticated `https://api.quran.com/api/v4/...` and `https://api.qurancdn.com/api/v4/...` endpoints are **deprecated** (emitting RFC 9745 `Deprecation` and RFC 8288 `Link` headers). All new and existing integrations should use Quran Foundation Content APIs at `https://apis.quran.foundation/content/api/v4` (pre-live: `https://apis-prelive.quran.foundation/content/api/v4`) with OAuth2 Client Credentials from an app you create in [Developer Console](https://dev-console.quran.foundation) or from the terminal. See the [Legacy API Migration Guide](https://api-docs.quran.foundation/docs/quickstart/migration/).',
  '',
  '## OpenAPI Specifications',
  '',
  '- [Content APIs v4](https://api-docs.quran.foundation/openAPI/content/v4.json): Verses, chapters, translations, tafsirs, audio',
  '- [User APIs v1 (Production)](https://api-docs.quran.foundation/openAPI/user-related-apis/v1.json): Stable production documentation for bookmarks, collections, notes, profiles, rooms, posts',
  '- [User APIs v1 (Pre-live)](https://api-docs.quran.foundation/openAPI/user-related-apis/pre-live/v1.json): Upcoming pre-live documentation for unreleased user API changes',
  '- [OAuth2 APIs v1](https://api-docs.quran.foundation/openAPI/oauth2-apis/v1.json): Authentication and authorization',
  '- [Search APIs v1](https://api-docs.quran.foundation/openAPI/search/v1.json): Quran text search',
  '- [Analytics Events API](https://api-docs.quran.foundation/openAPI/analytics/v1.json): Product analytics event submission',
  '',
  '## Policies and Rendering',
  '',
  '- [Developer Terms](https://api-docs.quran.foundation/legal/developer-terms/): Content usage, caching, bundling, attribution, and redistribution requirements',
  '- [Font Rendering](https://api-docs.quran.foundation/docs/tutorials/fonts/font-rendering/): Quran font URLs and rendering guidance',
  '',
  '## Agent Prompts and Starters',
  '',
  '- [QF_NPX_STARTER_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-next-starter.md): Copyable prompt for the official Next.js starter app',
  '- [QF_SVELTEKIT_STARTER_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-sveltekit-starter.md): Copyable prompt for the official SvelteKit starter app',
  '- [QF_JS_SDK_INTEGRATION_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-js-sdk-integration.md): Copyable prompt for integrating @quranjs/api in an existing JavaScript or TypeScript app',
  '- [QF_PYTHON_SDK_INTEGRATION_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-python-sdk-integration.md): Copyable prompt for integrating quran-foundation-api in a trusted Python app, script, job, notebook, or AI workflow',
  '- [QF_OAUTH_USER_APIS_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-oauth-user-apis.md): Copyable prompt for OAuth2/OIDC and signed-in User API flows',
  '- [QF_REVIEW_EXISTING_INTEGRATION_PROMPT_V1](https://api-docs.quran.foundation/agent-prompts/qf-review-existing-integration.md): Copyable prompt for auditing an existing Quran Foundation integration',
  '- [Agent prompt registry](https://api-docs.quran.foundation/.well-known/agent-prompts/index.json): Machine-readable prompt catalog',
  '- [Developer Journey](https://api-docs.quran.foundation/docs/developer-journey/): Choose the right starting point by app shape',
  '- [Connected Apps](https://api-docs.quran.foundation/docs/connected-apps/): Partner guide for app discovery, listing review, visibility, and responsible integration',
  '- [API Reference](https://api-docs.quran.foundation/docs/api-reference/): Choose between Content, Search, User APIs, OAuth2, and pre-live endpoint references',
  '- [Starter With NPX](https://api-docs.quran.foundation/docs/tutorials/oidc/starter-with-npx/): Next.js, SvelteKit, and backend proxy starters, and the terminal commands to sign in and create an app',
  '- [JavaScript SDK](https://api-docs.quran.foundation/docs/sdk/javascript/): Runtime-split SDK guidance for public and server code',
  '- [Python SDK](https://api-docs.quran.foundation/docs/sdk/python/): Server-side Python SDK guidance for apps, scripts, jobs, notebooks, and AI workflows',
  '',
].join('\n');

/** Parse a minimal subset of YAML front matter (key: value pairs only). */
function parseFrontMatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const fm = {};
  for (const line of match[1].split('\n')) {
    const m = line.match(/^([a-zA-Z_][\w-]*):\s*(.*)/);
    if (!m) continue;
    let val = m[2].trim();
    // Strip surrounding single or double quotes
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    fm[m[1]] = val;
  }
  return fm;
}

/** Extract the page title from front matter or the first H1 heading. */
function getTitle(fm, content, relpath) {
  if (fm.title) return fm.title;
  const h1 = content.match(/^#\s+(.+)$/m);
  if (h1) return h1[1].trim();
  return path.basename(relpath, path.extname(relpath));
}

/**
 * Compute the public URL for a doc file.
 *
 * Respects explicit `slug` front matter; otherwise derives the URL from the
 * file path, stripping versioned API suffixes (.api.mdx, .info.mdx, .tag.mdx)
 * and collapsing index files to their parent directory path.
 */
function getUrl(relpath, fm) {
  if (fm.slug) {
    const slug = fm.slug.startsWith('/') ? fm.slug : `/${fm.slug}`;
    const normalizedSlug =
      slug === '/docs' || slug.startsWith('/docs/') ? slug : `/docs${slug}`;
    return canonicalDocsUrl(`${BASE_URL}${normalizedSlug}`);
  }
  // Strip .api.mdx / .info.mdx / .tag.mdx / .mdx / .md
  let rel = relpath.replace(/(?:\.(api|info|tag))?\.mdx?$/, '');
  // Collapse index files to their parent directory
  if (rel.endsWith('/index')) {
    rel = rel.slice(0, -6);
  } else if (rel === 'index') {
    rel = '';
  }
  rel = canonicalApiDocPath(rel);
  return canonicalDocsUrl(rel ? `${BASE_URL}/docs/${rel}` : `${BASE_URL}/docs`);
}

/** Map a docs-relative file path to one of the known sections. */
function getSection(relpath) {
  if (relpath.startsWith('analytics_apis_versioned/')) return 'Analytics APIs v1';
  if (relpath.startsWith('content_apis_versioned/')) return 'Content APIs v4';
  if (relpath.startsWith('user_related_apis_prelive/')) {
    return 'User APIs v1 (Pre-live)';
  }
  if (
    relpath.startsWith('user_related_apis_versioned/') ||
    relpath.startsWith('user-related-apis/')
  )
    return 'User APIs v1';
  if (relpath.startsWith('oauth2_apis_versioned/')) return 'OAuth2 APIs v1';
  if (relpath.startsWith('search_apis_versioned/')) return 'Search APIs v1';
  if (relpath.startsWith('tutorials/')) return 'Tutorials';
  if (relpath.startsWith('sdk/')) return 'SDKs';
  return 'Getting Started';
}

/**
 * Recursively walk a directory and return { relpath, fullpath } for every
 * .md/.mdx file, skipping:
 *   - versioned snapshot directories (e.g. 1.0.0, 4.0.0)
 *   - partial/include files that start with _
 *   - hidden directories
 */
function walkDocs(dir, relBase) {
  const results = [];
  for (const entry of fs.readdirSync(dir).sort()) {
    const fullpath = path.join(dir, entry);
    const relpath = relBase ? `${relBase}/${entry}` : entry;
    const stat = fs.statSync(fullpath);
    if (stat.isDirectory()) {
      if (
        VERSIONED_DIR_RE.test(entry) ||
        entry.startsWith('_') ||
        entry.startsWith('.')
      ) {
        continue;
      }
      results.push(...walkDocs(fullpath, relpath));
    } else if (/\.(md|mdx)$/.test(entry) && !entry.startsWith('_')) {
      results.push({ relpath, fullpath });
    }
  }
  return results;
}

/** Generate the full llms.txt content from the docs/ directory. */
function generateLlmsTxt(docsDir) {
  const files = walkDocs(docsDir, '');
  const seenUrls = new Set(
    Array.from(OPENAPI_HEADER.matchAll(/\]\((https?:\/\/[^)]+)\)/g), (match) =>
      canonicalDocsUrl(match[1]),
    ),
  );

  // Group entries by section
  /** @type {Record<string, Array<{title: string, url: string}>>} */
  const sections = Object.fromEntries(SECTION_ORDER.map((s) => [s, []]));

  for (const { relpath, fullpath } of files) {
    const content = fs.readFileSync(fullpath, 'utf8');
    const fm = parseFrontMatter(content);
    const title = getTitle(fm, content, relpath);
    const url = getUrl(relpath, fm);
    const section = getSection(relpath);
    if (sections[section]) {
      sections[section].push({ title, url });
    }
  }

  for (const entries of Object.values(sections)) {
    entries.sort((left, right) => {
      const leftPriority = URL_PRIORITY.indexOf(left.url);
      const rightPriority = URL_PRIORITY.indexOf(right.url);

      if (leftPriority !== -1 || rightPriority !== -1) {
        return (
          (leftPriority === -1 ? Number.MAX_SAFE_INTEGER : leftPriority) -
          (rightPriority === -1 ? Number.MAX_SAFE_INTEGER : rightPriority)
        );
      }

      return left.title.localeCompare(right.title);
    });
  }

  const lines = [OPENAPI_HEADER];
  let linkCount = 0;

  for (const sectionName of SECTION_ORDER) {
    const entries = sections[sectionName];
    if (!entries || entries.length === 0) continue;
    const sectionLines = [];
    for (const { title, url } of entries) {
      const canonicalUrl = canonicalDocsUrl(url);
      if (seenUrls.has(canonicalUrl)) continue;
      seenUrls.add(canonicalUrl);
      sectionLines.push(`- [${title}](${canonicalUrl})`);
      linkCount++;
    }
    if (sectionLines.length === 0) continue;
    lines.push(`## ${sectionName}\n`);
    lines.push(...sectionLines);
    lines.push('');
  }

  return { content: lines.join('\n'), linkCount };
}

/**
 * Recursively copy srcDir into destDir, creating subdirectories as needed.
 * Existing files in destDir are overwritten.
 */
function copyDirSync(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir)) {
    const srcPath = path.join(srcDir, entry);
    const destPath = path.join(destDir, entry);
    if (fs.statSync(srcPath).isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/** @type {import('@docusaurus/types').PluginModule} */
function llmsTxtPlugin(context) {
  return {
    name: 'llms-txt-plugin',

    /**
     * During `yarn start` (dev server), serve the source openAPI/ directory
     * at /openAPI/ so the JSON specs are accessible without a separate copy.
     */
    configureWebpack(_config, isServer) {
      if (isServer) return {};
      return {
        devServer: {
          static: [
            {
              directory: path.join(context.siteDir, 'openAPI'),
              publicPath: '/openAPI',
              watch: true,
            },
          ],
        },
      };
    },

    async postBuild({ outDir }) {
      // 1. Copy OpenAPI source specs into the build output so deployed JSON is
      //    always freshly sourced from openAPI/ and cannot diverge.
      const srcOpenApiDir = path.join(context.siteDir, 'openAPI');
      const destOpenApiDir = path.join(outDir, 'openAPI');
      copyDirSync(srcOpenApiDir, destOpenApiDir);
      console.log(
        `[llms-txt-plugin] Copied ${srcOpenApiDir} → ${destOpenApiDir}`,
      );

      // 2. Generate llms.txt from the current docs/ source tree.
      const docsDir = path.join(context.siteDir, 'docs');
      const { content, linkCount } = generateLlmsTxt(docsDir);
      const outFile = path.join(outDir, 'llms.txt');
      fs.writeFileSync(outFile, content, 'utf8');
      console.log(
        `[llms-txt-plugin] Generated ${outFile} with ${linkCount} links`,
      );

      // 3. Emit markdown siblings for every generated HTML page so Cloudflare
      //    Pages middleware can negotiate `Accept: text/markdown` without
      //    changing the default HTML experience for browsers.
      const exportedCount = exportMarkdownFiles(outDir);
      console.log(
        `[llms-txt-plugin] Generated ${exportedCount} markdown page variants`,
      );
    },
  };
}

module.exports = llmsTxtPlugin;
module.exports.generateLlmsTxt = generateLlmsTxt;

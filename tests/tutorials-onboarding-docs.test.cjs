const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const docsRoot = path.join(__dirname, '..', 'docs');

const readDoc = (docPath) =>
  fs.readFileSync(path.join(docsRoot, docPath), 'utf8');

const assertClientExamplesUsePrelive = (page, factoryName) => {
  const content = readDoc(page);
  const examples = content.match(
    new RegExp(`${factoryName}\\(\\{[\\s\\S]*?\\n\\}\\);`, 'g'),
  );

  assert.ok(examples?.length, `expected ${page} to call ${factoryName}`);
  for (const example of examples) {
    assert.match(
      example,
      /gatewayUrl: "https:\/\/apis-prelive\.quran\.foundation"/,
      `expected every ${factoryName} call in ${page} to use the pre-live API gateway`,
    );
    assert.match(
      example,
      /oauth2BaseUrl: "https:\/\/prelive-oauth2\.quran\.foundation"/,
      `expected every ${factoryName} call in ${page} to use the pre-live OAuth host`,
    );
  }
};

const npxRequiredPages = [
  'tutorials/oidc/starter-with-npx.mdx',
  'tutorials/oidc/getting-started-with-oauth2.mdx',
  'tutorials/oidc/example-integration.mdx',
  'sdk/javascript/index.mdx',
];

const localOnlyPatterns = [/sdk:local/, /file:\//, /npx --yes file:/];

test('documents NPX scaffold command on required public onboarding pages', () => {
  for (const page of npxRequiredPages) {
    const content = readDoc(page);
    assert.match(
      content,
      /npx @quranjs\/create-app@latest/,
      `expected ${page} to include public npx scaffold command`,
    );
  }
});

test('keeps canonical AI prompt marker in OAuth2 and SDK entry pages', () => {
  const oauthTutorial = readDoc('tutorials/oidc/getting-started-with-oauth2.mdx');
  const sdkIndex = readDoc('sdk/javascript/index.mdx');

  assert.match(oauthTutorial, /Canonical prompt ID: QF_NPX_STARTER_PROMPT_V1/);
  assert.match(sdkIndex, /Canonical prompt ID: QF_NPX_STARTER_PROMPT_V1/);
});

test('excludes local-only scaffold command patterns from targeted public pages', () => {
  const targetedPages = [
    'tutorials/oidc/starter-with-npx.mdx',
    'tutorials/oidc/getting-started-with-oauth2.mdx',
    'tutorials/oidc/example-integration.mdx',
    'sdk/javascript/index.mdx',
  ];

  for (const page of targetedPages) {
    const content = readDoc(page);
    for (const pattern of localOnlyPatterns) {
      assert.doesNotMatch(
        content,
        pattern,
        `expected ${page} to exclude local-only pattern ${pattern}`,
      );
    }
  }
});

test('documents SvelteKit scaffold command on starter page', () => {
  const starter = readDoc('tutorials/oidc/starter-with-npx.mdx');

  assert.match(
    starter,
    /npx @quranjs\/create-app@latest my-quran-app --template sveltekit --package-manager npm --install --git --sdk-source npm --yes/,
  );
});

test('requires a backend/server Console app for the full-stack starter', () => {
  const starter = readDoc('tutorials/oidc/starter-with-npx.mdx');

  assert.match(starter, /Backend\/server app/);
  assert.match(starter, /one-time `client_secret`/);
  assert.match(starter, /Developer Console/);
  assert.match(
    starter,
    /Search[^\n]*requires[^\n]*permission[^\n]*Developer Console/i,
  );
  assert.match(starter, /unavailable until that permission is granted/i);
});

test('public-client SDK examples include the complete PKCE authorization setup', () => {
  const examples = [
    readDoc('sdk/javascript/public-quickstart.mdx'),
    readDoc('sdk/javascript/index.mdx'),
  ];

  for (const example of examples) {
    assert.match(example, /crypto\.getRandomValues/);
    assert.match(example, /crypto\.subtle\.digest/);
    assert.match(example, /sessionStorage\.setItem/);
    assert.match(example, /code_challenge: codeChallenge/);
    assert.match(example, /code_challenge_method: "S256"/);
  }

  assert.match(examples[0], /exchangeCode\(\{[\s\S]*codeVerifier/);
});

test('Express confidential-client walkthrough binds PKCE and nonce across the OAuth flow', () => {
  const example = readDoc('tutorials/oidc/example-integration.mdx');

  assert.match(example, /req\.session\.oauthRequest = \{ codeVerifier, nonce, state \}/);
  assert.match(example, /code_challenge: codeChallenge/);
  assert.match(example, /code_challenge_method: "S256"/);
  assert.match(example, /code_verifier: oauthRequest\.codeVerifier/);
  assert.match(example, /jwtVerify\(idToken, jwks, \{[\s\S]*issuer,[\s\S]*audience:/);
  assert.match(example, /userInfo\.nonce !== oauthRequest\.nonce/);
  assert.match(example, /const issuer = tokenHost;/);
  assert.doesNotMatch(example, /quran-oauth2-client-example/);
});

test('OAuth2 tutorial documents hosted authorization UI localization', () => {
  const tutorial = readDoc('tutorials/oidc/getting-started-with-oauth2.mdx');

  assert.match(tutorial, /`ui_locales=LANGUAGE_TAGS`/);
  assert.match(tutorial, /`en`, `ar`, `ur`, `id`, `tr`, `fr`, and `ru`/);
  assert.match(tutorial, /`fr-CA fr en` selects French/);
  assert.match(tutorial, /checks `Accept-Language`/);
  assert.match(tutorial, /falls back to\s+English/);
  assert.match(
    tutorial,
    /https:\/\/prelive-oauth2\.quran\.foundation\/oauth2\/auth[\s\S]+&ui_locales=fr-CA%20fr%20en/,
  );
  assert.doesNotMatch(tutorial, /localhost|quran-oauth2-client-example/);
});

test('OAuth2 tutorial documents qid_select_account for account switching', () => {
  const tutorial = readDoc('tutorials/oidc/getting-started-with-oauth2.mdx');

  assert.match(tutorial, /### Let users sign in with a different account \{#sign-in-with-a-different-account\}/);
  assert.match(tutorial, /`qid_select_account=1` \(show an account chooser/);
  assert.match(tutorial, /`prompt=select_account` is not supported/);
  assert.match(tutorial, /account_selection_required/);
  assert.match(tutorial, /`login_hint=EMAIL` \(prefill the sign-in form/);
  assert.match(tutorial, /\/oauth2\/sessions\/logout/);
  assert.match(tutorial, /ends the Quran ID session in that\s+browser/);
  assert.doesNotMatch(tutorial, /without ending\s+their Quran ID session/);
  assert.match(tutorial, /first asks "Sign out of Quran ID\?"/);
  assert.match(tutorial, /Cancel sends no "logout declined" signal/);
  assert.doesNotMatch(tutorial, /does not\s+sign that browser out/);
  assert.match(tutorial, /Offer "Sign in with a different account" by adding qid_select_account=1/);
  assert.doesNotMatch(tutorial, /different account[^.\n]*prompt=login/);
  assert.ok((tutorial.match(/\]\(#sign-in-with-a-different-account\)/g) || []).length >= 3);
});

test('OAuth2 tutorial and authorize reference document max_age', () => {
  const tutorial = readDoc('tutorials/oidc/getting-started-with-oauth2.mdx');
  const spec = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'openAPI', 'oauth2-apis', 'v1.json'), 'utf8'),
  );
  const authorizeParams = Object.values(spec.paths)
    .flatMap((item) => Object.values(item))
    .flatMap((op) => op.parameters || []);
  const maxAge = authorizeParams.find((param) => param.name === 'max_age');

  assert.match(tutorial, /#### Require a recent sign-in with `max_age` \{#max-age\}/);
  assert.match(tutorial, /`max_age=SECONDS` \(ask the user to sign in again/);
  assert.match(tutorial, /`auth_time` claim/);
  assert.match(tutorial, /`prompt=none`, a sign-in older than\s+`max_age` returns `error=login_required`/);
  assert.ok(maxAge, 'authorize reference lists max_age');
  assert.equal(maxAge.schema.type, 'integer');
  assert.match(maxAge.description, /`error=login_required`/);
});

test('preserves Client Credentials as the required token path for all Content APIs', () => {
  const appShapes = readDoc('sdk/javascript/app-shapes.mdx');
  const authMatrix = readDoc('sdk/javascript/auth-matrix.mdx');
  const oauthTutorial = readDoc('tutorials/oidc/getting-started-with-oauth2.mdx');

  assert.match(appShapes, /If you want \*\*Content\*\* or \*\*Search\*\*, use a backend/);
  assert.match(authMatrix, /Apps that need Content or Search require a backend\/server integration/);
  assert.match(oauthTutorial, /Use \*\*Client Credentials\*\* for \*\*Content APIs\*\*/);
  for (const guide of [appShapes, authMatrix, oauthTutorial]) {
    assert.doesNotMatch(guide, /Content reads?[^\n]*(?:user token|PKCE token)/i);
  }
});

test('React Native OAuth guidance branches on the Console app type', () => {
  const reactNative = readDoc('tutorials/oidc/mobile-apps/react-native.mdx');

  assert.match(reactNative, /Frontend or mobile app/);
  assert.match(reactNative, /Backend\/server app/);
  assert.doesNotMatch(reactNative, /token_endpoint_auth_method=none/);
});

test('React Native confidential-client guidance keeps User API tokens behind the backend session', () => {
  const reactNative = readDoc('tutorials/oidc/mobile-apps/react-native.mdx');

  assert.match(reactNative, /`\$\{BACKEND_BASE_URL\}\/api\/qf\/bookmarks`/);
  assert.match(reactNative, /credentials: "include"/);
  assert.doesNotMatch(reactNative, /jwtDecode|payload\.idToken|authSession\.refreshToken/);
  assert.doesNotMatch(reactNative, /`\$\{apiBaseUrl\}\/auth\/v1\/bookmarks`/);
  assert.doesNotMatch(reactNative, /oauth2-react-native-client-example/);
});

test('new Console app SDK examples default every server client to pre-live', () => {
  const onboardingPages = [
    'quickstart/index.md',
    'sdk/javascript/index.mdx',
    'sdk/javascript/server-quickstart.mdx',
    'sdk/javascript/full-stack.mdx',
    'tutorials/oidc/user-apis-quickstart.mdx',
  ];

  for (const page of onboardingPages) {
    assertClientExamplesUsePrelive(page, 'createServerClient');
  }
});

test('new Console app SDK examples default every public client to pre-live', () => {
  const onboardingPages = [
    'sdk/javascript/index.mdx',
    'sdk/javascript/public-quickstart.mdx',
    'sdk/javascript/full-stack.mdx',
  ];

  for (const page of onboardingPages) {
    assertClientExamplesUsePrelive(page, 'createPublicClient');
  }
});

test('server quickstart keeps permission-gated Search out of the first request', () => {
  const serverQuickstart = readDoc('sdk/javascript/server-quickstart.mdx');
  const minimalExample = serverQuickstart.match(
    /## Minimal Example([\s\S]*?)## Add Search/,
  );

  assert.ok(minimalExample, 'expected separate minimal and Search sections');
  assert.doesNotMatch(minimalExample[1], /search\.v1/);
  assert.match(
    serverQuickstart,
    /Search requires additional permission in Developer Console/,
  );
});

test('Console-facing OAuth docs use the selectable app-type labels', () => {
  const guides = [
    readDoc('tutorials/oidc/client-setup.mdx'),
    readDoc('tutorials/oidc/getting-started-with-oauth2.mdx'),
    readDoc('tutorials/oidc/user-apis-quickstart.mdx'),
    readDoc('tutorials/oidc/mobile-apps/_obtain_client_credentials.mdx'),
  ];

  for (const guide of guides) {
    assert.match(guide, /Frontend or mobile app/);
    assert.match(guide, /Backend\/server app/);
    assert.doesNotMatch(
      guide,
      /(?:choose|selected) (?:the |a )?(?:\*\*)?browser\/mobile app/i,
    );
  }

  const clientSetup = guides[0];
  assert.doesNotMatch(clientSetup, /\*\*Browser\/mobile app:/);
});

test('onboarding help sends self-service setup to Developer Console first', () => {
  const pages = [
    readDoc('quickstart/index.md'),
    readDoc('tutorials/oidc/user-apis-quickstart.mdx'),
  ];

  for (const page of pages) {
    const helpSection = page.slice(page.indexOf('## Need Help?'));
    assert.match(helpSection, /Developer Console/);
    assert.match(helpSection, /cannot resolve|still need help/i);
  }
});

test('documents canonical audio CDN resolution consistently across OpenAPI and SDK docs', () => {
  const spec = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'openAPI', 'content', 'v4.json'), 'utf8'),
  );
  const jsAudio = readDoc('sdk/javascript/audio.mdx');
  const pyAudio = readDoc('sdk/python/audio.mdx');
  const pyVerses = readDoc('sdk/python/verses.mdx');
  const surahRecitationMdx = readDoc('content_apis_versioned/4.0.0/list-surah-recitation.api.mdx');

  for (const text of [
    spec.components.schemas.audiofile.properties.url.description,
    spec.components.schemas.ListSurahRecitationAudioFile.properties.url.description,
    spec.paths['/recitations/{recitation_id}/by_chapter/{chapter_number}'].get.description,
    surahRecitationMdx,
    jsAudio,
    pyAudio,
  ]) {
    assert.match(text, /https:\/\/verses\.quran\.foundation\//);
  }

  for (const text of [
    spec.components.schemas.word.properties.audio_url.description,
    jsAudio,
    pyAudio,
    pyVerses,
  ]) {
    assert.match(text, /https:\/\/audio\.qurancdn\.com\//);
  }

  for (const text of [
    spec.components.schemas.AudioFile.properties.audio_url.description,
    spec.components.schemas['chapter-recitation'].properties.audio_url.description,
    jsAudio,
    pyAudio,
  ]) {
    assert.match(text, /https:\/\/download\.quranicaudio\.com\//);
  }
});

test('documents @quranjs/create-app CLI auth, provisioning, and proxy template alongside Developer Console', () => {
  const starter = readDoc('tutorials/oidc/starter-with-npx.mdx');
  const clientSetup = readDoc('tutorials/oidc/client-setup.mdx');
  const quickstart = readDoc('quickstart/index.md');
  const serverQuickstart = readDoc('sdk/javascript/server-quickstart.mdx');
  const aiAgents = readDoc('ai-agents/index.mdx');

  for (const pattern of [
    /npx @quranjs\/create-app@latest login/,
    /npx @quranjs\/create-app@latest whoami/,
    /npx @quranjs\/create-app@latest logout/,
    /QF_CLI_TOKEN/,
    /apps create/,
    /apps list/,
    /--capability/,
    /`api-access` \(default\) or `oauth`/,
    /--platform/,
    /`server` \(default\), `web`, `ios`, `android`, or `desktop`/,
    /--accept-terms/,
    /--provision-app/,
    /--template proxy/,
    /GET \/api\/audio\/recitations\/:recitationId\/by-chapter\/:chapterId/,
    /contentScopeMode: "granular"/,
  ]) {
    assert.match(starter, pattern, `expected starter-with-npx.mdx to match ${pattern}`);
  }

  assert.match(clientSetup, /@quranjs\/create-app/);
  assert.match(clientSetup, /QF_CLI_TOKEN/);
  assert.match(clientSetup, /apps create/);
  assert.match(quickstart, /--template proxy/);
  assert.match(quickstart, /QF_CLI_TOKEN/);
  assert.match(serverQuickstart, /--template proxy/);
  assert.match(aiAgents, /--template proxy/);
  assert.match(aiAgents, /QF_CLI_TOKEN/);
  assert.match(aiAgents, /apps create/);
});

test('keeps Round 2 SDK, audio CDN, and CLI security guidance accurate', () => {
  const pythonVerses = readDoc('sdk/python/verses.mdx');
  const pythonAudio = readDoc('sdk/python/audio.mdx');
  const pythonAuth = readDoc('sdk/python/authentication.mdx');
  const jsVerses = readDoc('sdk/javascript/verses.mdx');
  const jsAudio = readDoc('sdk/javascript/audio.mdx');
  const starterWithNpx = readDoc('tutorials/oidc/starter-with-npx.mdx');
  const aiAgents = readDoc('ai-agents/index.mdx');
  const quickstart = readDoc('quickstart/index.md');
  const clientSetup = readDoc('tutorials/oidc/client-setup.mdx');
  const contentSpec = fs.readFileSync(
    path.join(__dirname, '..', 'openAPI', 'content', 'v4.json'),
    'utf8',
  );

  assert.doesNotMatch(pythonVerses, /get_verse_by_key\([^)]*word_fields=/);
  assert.match(pythonVerses, /params=\{"word_fields": "audio_url,location"\}/);
  assert.match(pythonVerses, /startswith\("\/\/"\)/);
  assert.match(pythonAudio, /startswith\("\/\/"\)/);
  assert.match(jsAudio, /\/\/\.\.\./);
  assert.match(contentSpec, /protocol-relative URLs \(`\/\/\.\.\.`/);

  for (const pythonDoc of [pythonVerses, pythonAudio, pythonAuth]) {
    assert.match(pythonDoc, /quran-foundation-api >= 0\.17\.0|quran-foundation-api` `0\.17\.0/);
  }
  assert.ok(
    pythonVerses.indexOf(':::note Package version') >= 0 &&
      pythonVerses.indexOf(':::note Package version') <
        pythonVerses.indexOf('```python'),
    'expected Package version admonition in sdk/python/verses.mdx to precede the python code block',
  );

  const jsServerQuickstart = readDoc('sdk/javascript/server-quickstart.mdx');
  assert.match(jsVerses, /import \{ Language \} from "@quranjs\/api"/);
  assert.match(jsVerses, /language: Language\.ENGLISH/);
  assert.match(jsVerses, /3\.21\.0/);
  assert.match(jsServerQuickstart, /3\.21\.0/);

  assert.doesNotMatch(starterWithNpx, /login --token\s+</);
  assert.match(starterWithNpx, /Developer Console \*\*Account\*\*/);
  assert.match(starterWithNpx, /newer than `0\.3\.0`/);
  assert.match(quickstart, /newer than `0\.3\.0`/);
  assert.match(clientSetup, /newer than `0\.3\.0`/);

  assert.match(aiAgents, /Developer Terms/);
  assert.match(aiAgents, /--env-file/);
  assert.match(aiAgents, /--show-secret/);
});

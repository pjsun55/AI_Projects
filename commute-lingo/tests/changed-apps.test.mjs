import test from 'node:test';
import assert from 'node:assert/strict';
import { affectedApps, commuteTestScope } from '../tools/changed-apps.mjs';
import { browserOptions } from '../tools/browser-options.mjs';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('a commute change does not require the experimental lab tests', () => {
  assert.deepEqual(affectedApps(['commute-lingo/public/app.mjs']), { lab: false, commute: true });
  assert.deepEqual(affectedApps(['commute-lingo/package-lock.json']), { lab: false, commute: true });
});
test('lab changes stay separate, including its test dependencies', () => {
  assert.deepEqual(affectedApps(['ios-pwa-lab/public/app.js', 'ios-pwa-lab/package-lock.json']), { lab: true, commute: false });
  assert.deepEqual(affectedApps(['ios-pwa-lab/tests/browser/app.spec.js', 'commute-lingo/public/styles.css']), { lab: true, commute: true });
});
test('shared release control changes verify both applications', () => {
  for (const file of ['.github/workflows/ios-pwa-lab.yml', 'commute-lingo/tools/changed-apps.mjs', 'commute-lingo/tools/package-pages.mjs']) assert.deepEqual(affectedApps([file]), { lab: true, commute: true });
});
test('unrelated projects, similar prefixes and local documents cannot masquerade as app changes', () => {
  assert.deepEqual(affectedApps(['gdim-mobile/public/app.js', 'commute-lingo-backup/public/app.mjs', 'commute-lingo/VERIFICATION.md']), { lab: false, commute: false });
});

test('only the exact stylesheet-only diff reduces viewport coverage', () => {
  assert.equal(commuteTestScope(['commute-lingo/public/styles.css']), 'layout');
  for (const files of [[], ['commute-lingo/public/styles.css.map'], ['commute-lingo/public/app.mjs'], ['commute-lingo/public/index.html'], ['commute-lingo/package.json'], ['.github/workflows/ios-pwa-lab.yml'], ['commute-lingo/tools/browser-options.mjs'], ['commute-lingo/tests/core.test.mjs'], ['commute-lingo/public/styles.css', 'commute-lingo/public/app.mjs'], ['commute-lingo/public/styles.css', 'ios-pwa-lab/public/app.js']]) {
    assert.equal(commuteTestScope(files), 'full', JSON.stringify(files));
  }
});

test('parallel engine plans preserve full default coverage and run updates once', () => {
  const full = browserOptions();
  assert.deepEqual(full.browsers, ['chromium', 'webkit']);
  assert.deepEqual(full.viewports, [{ width: 393, height: 852 }, { width: 320, height: 568 }, { width: 800, height: 1280 }, { width: 1280, height: 800 }]);
  const split = ['chromium', 'webkit'].map(browser => browserOptions({ browser }));
  assert.deepEqual(split.flatMap(plan => plan.browsers), full.browsers);
  for (const plan of split) assert.deepEqual(plan.viewports, full.viewports);
  assert.equal(split.filter(plan => plan.browsers.includes('chromium')).length, 1);
});

test('layout plans retain phone and tablet checks for each engine', () => {
  for (const browser of ['chromium', 'webkit']) {
    const plan = browserOptions({ browser, scope: 'layout' });
    assert.deepEqual(plan.browsers, [browser]);
    assert.deepEqual(plan.viewports, [{ width: 393, height: 852 }, { width: 800, height: 1280 }]);
  }
});

test('invalid or empty CI selections fail instead of silently skipping checks', () => {
  for (const browser of ['', 'firefox', 'Chromium']) assert.throws(() => browserOptions({ browser }), /COMMUTE_BROWSER/);
  for (const scope of ['', 'none', 'FULL']) assert.throws(() => browserOptions({ scope }), /COMMUTE_TEST_SCOPE/);
});

test('manual runs and unavailable release history retain both apps and full coverage', async () => {
  const tmp = new URL('../.tmp/', import.meta.url);
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(new URL('ci-scope-test-', tmp));
  const entry = fileURLToPath(new URL('../tools/changed-apps.mjs', import.meta.url));
  try {
    const eventPath = `${directory}/event.json`, output = `${directory}/output.txt`;
    await writeFile(eventPath, JSON.stringify({ after: 'a'.repeat(40) }));
    for (const eventName of ['workflow_dispatch', 'push']) {
      for (const history of ['unavailable', 'invalid']) {
        await writeFile(output, '');
        const bootstrap = `globalThis.fetch = async () => ${history === 'unavailable' ? '{ throw new Error("Synthetic history failure"); }' : '({ ok: true, json: async () => ({ workflow_runs: [{ head_branch: "main", event: "push", conclusion: "success", head_sha: "invalid" }] }) })'}; process.argv[1] = ${JSON.stringify(entry)}; await import(${JSON.stringify(new URL('../tools/changed-apps.mjs', import.meta.url).href)});`;
        execFileSync(process.execPath, ['--input-type=module', '-e', bootstrap], {
          cwd: fileURLToPath(new URL('..', import.meta.url)),
          env: { ...process.env, GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'example/project' },
          timeout: 5000,
        });
        assert.equal(await readFile(output, 'utf8'), 'lab=true\ncommute=true\ncommute-scope=full\n');
      }
    }
  } finally { await rm(directory, { recursive: true }); }
});

test('push scope uses all differences since the last successful release, including failed prior changes', async () => {
  const tmp = new URL('../.tmp/', import.meta.url);
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(new URL('ci-history-test-', tmp));
  const entry = fileURLToPath(new URL('../tools/changed-apps.mjs', import.meta.url));
  try {
    const eventPath = `${directory}/event.json`, output = `${directory}/output.txt`;
    const base = 'a'.repeat(40), failed = 'b'.repeat(40), head = 'c'.repeat(40);
    await writeFile(eventPath, JSON.stringify({ before: failed, after: head }));
    for (const files of [['commute-lingo/public/styles.css'], ['commute-lingo/public/styles.css', 'commute-lingo/public/app.mjs']]) {
      await writeFile(output, '');
      const bootstrap = `
        import child from 'node:child_process';
        import assert from 'node:assert/strict';
        import { syncBuiltinESMExports } from 'node:module';
        child.execFileSync = (command, args) => {
          assert.equal(command, 'git');
          assert.deepEqual(args.slice(-2), ${JSON.stringify([base, head])});
          return ${JSON.stringify(files.join('\0') + '\0')};
        };
        syncBuiltinESMExports();
        globalThis.fetch = async () => ({ ok: true, json: async () => ({ workflow_runs: [{ head_branch: 'main', event: 'push', conclusion: 'success', head_sha: ${JSON.stringify(base)} }] }) });
        process.argv[1] = ${JSON.stringify(entry)};
        await import(${JSON.stringify(new URL('../tools/changed-apps.mjs', import.meta.url).href)});
      `;
      execFileSync(process.execPath, ['--input-type=module', '-e', bootstrap], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'example/project' },
        timeout: 5000,
      });
      assert.equal(await readFile(output, 'utf8'), `lab=false\ncommute=true\ncommute-scope=${files.length === 1 ? 'layout' : 'full'}\n`);
    }
  } finally { await rm(directory, { recursive: true }); }
});

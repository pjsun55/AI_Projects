// Keep local runs complete; CI opts into one engine and a validated scope.
export function browserOptions({ browser = 'all', scope = 'full' } = {}) {
  if (!['all', 'chromium', 'webkit'].includes(browser)) throw new Error('Invalid COMMUTE_BROWSER');
  if (!['full', 'layout'].includes(scope)) throw new Error('Invalid COMMUTE_TEST_SCOPE');
  return {
    browsers: browser === 'all' ? ['chromium', 'webkit'] : [browser],
    scope,
    viewports: scope === 'layout'
      ? [{ width: 393, height: 852 }, { width: 800, height: 1280 }]
      : [{ width: 393, height: 852 }, { width: 320, height: 568 }, { width: 800, height: 1280 }, { width: 1280, height: 800 }],
  };
}

// Release smoke suite — green, or no release.
// Runs against WordPress Playground with the plugin active and an /events/
// page seeded with the [pco_signups] shortcode (tests/blueprint.json).
// No Planning Center credentials are configured, so the plugin must degrade
// gracefully — a friendly notice, never a fatal.
const { test, expect } = require('@playwright/test');

// PHP problems surface as text in the page body, not HTTP errors.
const PHP_ERRORS = /Fatal error|Parse error|Warning: |Notice: |Deprecated: /;

async function expectClean(page) {
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(PHP_ERRORS);
}

test.describe('Public pages', () => {
  test('front page renders without PHP errors', async ({ page }) => {
    await page.goto('/');
    await expectClean(page);
  });

  test('shortcode page renders without PHP errors and registers shortcodes', async ({ page }) => {
    await page.goto('/?pagename=events');
    await expectClean(page);
    const body = await page.locator('body').innerText();
    // Raw shortcode text in output means the shortcode failed to register.
    expect(body).not.toContain('[pco_');
  });

  // ?pco_mock=1 switches on a fake Planning Center (mu-plugins/smoke-pco-mock.php)
  // for this one request. PCO's new_registration_url is the Church Center form,
  // which sends a signed-out visitor to a login page instead of the event.
  test('Register links open the Church Center event page, not the login-gated form', async ({ page }) => {
    await page.goto('/?pagename=register&pco_mock=1');
    await expectClean(page);
    const links = page.locator('a.ccpco-btn-primary');
    // Card, detail view and standalone button.
    await expect(links).toHaveCount(3);
    for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
      expect(href).toBe('https://smoke.churchcenter.com/registrations/events/777');
    }
  });
});

test.describe('Admin pages', () => {
  const adminPages = [
    ['ccpco-settings', 'settings'],
    ['ccpco-generator', 'shortcode generator'],
  ];

  for (const [slug, label] of adminPages) {
    test(`${label} (options-general.php?page=${slug}) renders without PHP errors`, async ({ page }) => {
      await page.goto(`/wp-admin/options-general.php?page=${slug}`);
      // Playground --login auto-authenticates as admin; if we ended up on a
      // login form, auth is broken and every admin assertion is meaningless.
      await expect(page.locator('#wpwrap')).toBeVisible();
      await expectClean(page);
    });
  }

  test('plugins screen renders with the plugin active', async ({ page }) => {
    await page.goto('/wp-admin/plugins.php');
    await expect(page.locator('#wpwrap')).toBeVisible();
    await expectClean(page);
    const body = await page.locator('body').innerText();
    expect(body).toContain('Planning Center Registrations');
  });
});

// Planning Center's sign-in is faked by mu-plugins/smoke-oauth.php. Each test stands
// in for Planning Center and comms.church: it reads where the plugin sends the admin,
// then comes back the way comms.church would.
test.describe.serial('Connect to Planning Center', () => {
  const SETTINGS = '/wp-admin/options-general.php?page=ccpco-settings';
  const card = (page) => page.locator('.ccpco-connection');

  async function startConnecting(page) {
    await page.goto(SETTINGS);
    const href = await card(page).getByRole('link', { name: /^(Connect|Reconnect) to Planning Center$/ }).getAttribute('href');
    const res = await page.request.get(href, { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    const sentTo = new URL(res.headers().location);
    const state = JSON.parse(Buffer.from(sentTo.searchParams.get('state'), 'base64url').toString());
    return { sentTo, state };
  }

  async function comeBack(page, state, params) {
    const back = new URL(state.r);
    for (const [k, v] of Object.entries({ n: state.n, ...params })) back.searchParams.set(k, v);
    await page.goto(back.href);
    await expect(page.locator('#wpwrap')).toBeVisible();
    await expectClean(page);
  }

  async function connect(page, kind) {
    const { sentTo, state } = await startConnecting(page);
    await comeBack(page, state, { code: `${kind}.${sentTo.searchParams.get('code_challenge')}` });
  }

  async function disconnect(page) {
    await page.goto(SETTINGS);
    // Followed rather than clicked: the test browser can stop drawing after a form post.
    await page.goto(await card(page).getByRole('link', { name: 'Disconnect', exact: true }).evaluate((a) => a.href));
    await expect(card(page)).toContainText('Connect to Planning Center');
  }

  test('Connect sends the admin to Planning Center with nothing secret', async ({ page }) => {
    const { sentTo, state } = await startConnecting(page);
    expect(sentTo.origin + sentTo.pathname).toBe('https://api.planningcenteronline.com/oauth/authorize');
    const q = Object.fromEntries(sentTo.searchParams);
    expect(q).toMatchObject({
      client_id: 'smoke-client', response_type: 'code', code_challenge_method: 'S256',
      redirect_uri: 'https://relay.example/pco-connect/', scope: 'openid registrations',
    });
    expect(q.code_challenge).toMatch(/^[\w-]{43}$/);
    expect(sentTo.href).not.toContain('secret');
    // comms.church refuses anything that isn't shaped exactly like this.
    expect(state.r).toMatch(/\/wp-admin\/admin-post\.php\?action=ccpco_oauth_return$/);
    expect(state.n).toMatch(/^[\w-]{16,128}$/);
  });

  test('ignores an approval this admin did not start', async ({ page }) => {
    const { sentTo, state } = await startConnecting(page);
    await comeBack(page, { ...state, n: 'x'.repeat(32) }, { code: `good.${sentTo.searchParams.get('code_challenge')}` });
    await expect(page.locator('.notice-warning', { hasText: 'expired' })).toBeVisible();
    await expect(card(page)).toContainText('Connect to Planning Center');
  });

  test('saying no at Planning Center connects nothing', async ({ page }) => {
    const { state } = await startConnecting(page);
    await comeBack(page, state, { error: 'denied' });
    await expect(page.locator('.notice-warning', { hasText: "wasn't connected" })).toBeVisible();
    await expect(card(page)).toContainText('Connect to Planning Center');
  });

  test('refuses someone without access, and says to what', async ({ page }) => {
    await connect(page, 'noaccess');
    await expect(page.locator('.notice-warning', { hasText: 'Not connected' })).toContainText("doesn't have access to Registrations");
    await expect(card(page)).toContainText('Connect to Planning Center');
  });

  test('stays hidden when there is no app to connect with', async ({ page }) => {
    await page.goto(`${SETTINGS}&smoke_no_oauth=1`);
    await expect(page.locator('#ccpco_app_id')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test('the saved secret is never printed back, and a blank field keeps it', async ({ page }) => {
    const form = `${SETTINGS}&smoke_no_oauth=1`;
    const save = async (id, secret) => {
      await page.goto(form);
      await page.locator('#ccpco_app_id').fill(id);
      await page.locator('#ccpco_secret').fill(secret);
      await page.locator('#ccpco_secret').evaluate((el) => el.form.requestSubmit());
      await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
    };
    const stored = async () => {
      await page.goto('/wp-admin/options.php');
      const field = page.locator('[name="ccpco_secret"]');
      return (await field.count()) ? field.inputValue() : '';
    };
    await save('old-id', 'hush-hush');
    await page.goto(form);
    expect(await page.content()).not.toContain('hush-hush');
    await expect(page.locator('#ccpco_secret')).toHaveAttribute('placeholder', /Saved/);
    await save('old-id', '');
    expect(await stored()).toBe('hush-hush');
    // Clearing the Application ID clears both.
    await save('', '');
    expect(await stored()).toBe('');
  });

  test('connects, replaces the pasted token, and shows live data', async ({ page }) => {
    await page.goto(`${SETTINGS}&smoke_no_oauth=1`);
    await page.locator('#ccpco_app_id').fill('old-id');
    await page.locator('#ccpco_secret').fill('old-secret');
    await page.locator('#ccpco_secret').evaluate((el) => el.form.requestSubmit());
    await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
    await page.goto(SETTINGS);
    await expect(card(page)).toContainText('still uses the Personal Access Token');

    await connect(page, 'good');
    await expect(card(page)).toContainText('Connected to Smoke Church by Pat Smith.');
    await expect(page.locator('#ccpco_app_id')).toHaveCount(0);
    await page.goto('/?pagename=events');
    await expectClean(page);
    await expect(page.locator('body')).toContainText('Church Workday');

    // Saving the settings that are left doesn't disturb the connection.
    await page.goto(SETTINGS);
    await page.locator('[name="ccpco_cache_ttl"]').evaluate((el) => el.form.requestSubmit());
    await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
    await expect(card(page)).toContainText('Connected to Smoke Church');

    await page.goto('/wp-admin/options.php');
    const saved = await page.locator('[name="ccpco_oauth"]').inputValue();
    expect(saved.length).toBeGreaterThan(40);
    expect(saved + Buffer.from(saved, 'base64').toString('latin1')).not.toMatch(/good|renewable|Smoke Church/);

    await disconnect(page);
    await page.goto(`${SETTINGS}&smoke_no_oauth=1`);
    await expect(page.locator('#ccpco_app_id')).toHaveValue('');
  });

  for (const [kind, label] of [['expired', 'has expired'], ['cutoff', 'was ended early']]) {
    test(`renews by itself when its access ${label}`, async ({ page }) => {
      await connect(page, kind);
      await page.goto(SETTINGS);
      await page.locator('[name="ccpco_test"]').first().evaluate((el) => el.form.requestSubmit(el.form.querySelector('button, [type=submit]')));
      await expect(page.locator('.notice-success', { hasText: /^\s*Connected\b/ })).toBeVisible();
      await expect(card(page)).toContainText('Connected to Smoke Church');
      await disconnect(page);
    });
  }

  test('warns everywhere when it can no longer renew', async ({ page }) => {
    await connect(page, 'revoked');
    await page.goto('/?pagename=events');
    await expectClean(page);
    await page.goto('/wp-admin/index.php');
    await expect(page.locator('.ccpco-oauth-lost')).toContainText('have stopped updating');

    await connect(page, 'good');
    await expect(card(page)).toContainText('Connected to Smoke Church');
    await page.goto('/wp-admin/index.php');
    await expect(page.locator('.ccpco-oauth-lost')).toHaveCount(0);
    await disconnect(page);
  });
});

// The settings screen has two forms. Saving one must leave the other's settings alone.
test('saving Brand Settings keeps the Planning Center login, and the other way round', async ({ page }) => {
  const SETTINGS = '/wp-admin/options-general.php?page=ccpco-settings&smoke_no_oauth=1';
  const save = async (field) => {
    await page.locator(field).evaluate((el) => el.form.requestSubmit());
    await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
    await page.goto(SETTINGS);
  };
  await page.goto(SETTINGS);
  await page.locator('#ccpco_app_id').fill('keep-id');
  await page.locator('#ccpco_secret').fill('keep-secret');
  await page.locator('#ccpco_cache_ttl').selectOption({ index: 2 });
  await save('#ccpco_app_id');
  const ttl = await page.locator('#ccpco_cache_ttl').inputValue();

  await page.locator('#ccpco_brand_color').evaluate((el) => { el.value = '#aa3300'; });
  await page.locator('#ccpco_corner_radius').fill('3');
  await save('#ccpco_corner_radius');
  await expect(page.locator('#ccpco_app_id')).toHaveValue('keep-id');
  await expect(page.locator('#ccpco_cache_ttl')).toHaveValue(ttl);

  await save('#ccpco_app_id');
  await expect(page.locator('#ccpco_brand_color')).toHaveValue('#aa3300');
  await expect(page.locator('#ccpco_corner_radius')).toHaveValue('3');
});

// Church Workday's location is a meeting link. The page shows it in a card, in the detail
// view and in both "Add to Calendar" menus.
test('an online signup shows no web address unless the church turns it on', async ({ page }) => {
  const shown = async () => {
    await page.goto('/?pagename=register&pco_mock=1');
    await expectClean(page);
    await expect(page.locator('.ccpco-meta-location')).toContainText('Online Event');
    await expect(page.locator('.ccpco-cal-wrap')).toHaveCount(2);
    return (await page.content()).split('secret-room').length - 1;
  };
  const allow = async (on) => {
    await page.goto('/wp-admin/options-general.php?page=ccpco-settings');
    await page.locator('#ccpco_online_links').evaluate((el, v) => { el.checked = v; el.form.requestSubmit(); }, on);
    await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
  };
  expect(await shown()).toBe(0);
  await allow(true);
  expect(await shown()).toBeGreaterThanOrEqual(4);
  await allow(false);
  expect(await shown()).toBe(0);
});

// The fake Planning Center has a second signup, Elder Retreat, that the church set to
// "direct link only". The API doesn't say so, so only what the church ticked may show.
test.describe.serial('Public signups', () => {
  const SETTINGS = '/wp-admin/options-general.php?page=ccpco-settings&pco_mock=1';
  const box = (page, name) => page.locator('#ccpco-public-signups label', { hasText: name }).first().locator('input');

  // Set directly: after a form post the test browser may never count a box as "stable" for a click.
  const tick = (input, on) => input.evaluate((el, v) => { el.checked = v; }, on);

  async function visitorSees(browser) {
    const visitor = await browser.newContext({ storageState: undefined });
    const tab = await visitor.newPage();
    await tab.goto('/?pagename=events&pco_mock=1');
    await expectClean(tab);
    const text = await tab.locator('body').innerText();
    await visitor.close();
    return ['Church Workday', 'Elder Retreat'].filter((n) => text.includes(n));
  }

  async function save(page, change) {
    await page.goto(SETTINGS);
    await change();
    await page.locator('#ccpco_save_public').evaluate((b) => b.form.requestSubmit(b));
    await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
  }

  test('a signup nobody chose stays out of lists', async ({ page, browser }) => {
    expect(await visitorSees(browser)).toEqual(['Church Workday']);
    await page.goto(SETTINGS);
    await expectClean(page);
    await expect(box(page, 'Church Workday')).toBeChecked();
    await expect(box(page, 'Elder Retreat')).not.toBeChecked();
  });

  test("the editor's signup picker shows a contributor only chosen signups", async ({ page }) => {
    const offered = async (as) => {
      await page.goto(`/wp-admin/post-new.php?pco_mock=1&smoke_as=${as}`);
      return page.evaluate(() => window.CCPCOBlocks.signups.map((s) => s.name));
    };
    expect(await offered('admin')).toEqual(['Church Workday', 'Elder Retreat']);
    expect(await offered('contributor')).toEqual(['Church Workday']);
  });

  test('ticking a signup or its category shows it', async ({ page, browser }) => {
    const category = page.locator('[name="ccpco_public[categories][]"]');
    await save(page, () => tick(category, true));
    expect(await visitorSees(browser)).toEqual(['Church Workday', 'Elder Retreat']);
    await save(page, async () => { await tick(category, false); await tick(box(page, 'Church Workday'), false); });
    expect(await visitorSees(browser)).toEqual([]);
    await save(page, () => tick(box(page, 'Church Workday'), true));
    expect(await visitorSees(browser)).toEqual(['Church Workday']);
  });

  test('an updated site keeps its lists, and is asked to review them', async ({ page, browser }) => {
    await page.goto(`${SETTINGS}&smoke_upgrade=1`);
    await expect(page.locator('.ccpco-review-signups')).toBeVisible();
    expect(await visitorSees(browser)).toEqual(['Church Workday', 'Elder Retreat']);
    await save(page, () => tick(box(page, 'Elder Retreat'), false));
    await page.goto('/wp-admin/index.php');
    await expect(page.locator('.ccpco-review-signups')).toHaveCount(0);
    expect(await visitorSees(browser)).toEqual(['Church Workday']);
  });
});

test.describe('Updates', () => {
  test('a new version is offered by the check WordPress runs in the background', async ({ request }) => {
    const check = async (latest) => (await request.get(`/?smoke_update_check=${latest}`)).json();
    expect(await check('99.0.0')).toEqual({ offered: '99.0.0', package: 'https://example.com/comms-church-pco.zip', current: false });
    expect(await check('0.0.1')).toEqual({ offered: null, package: null, current: true });
  });
});

test.describe.serial('A copied or deleted site', () => {
  const ask = async (request, what) => (await request.get(`/?smoke_connection=${what}`)).json();
  test.afterAll(async ({ playwright, baseURL }) => {
    const request = await playwright.request.newContext({ baseURL });
    await ask(request, 'restore');
    await request.dispose();
  });

  test("a copy doesn't use, renew or cancel the original site's connection", async ({ request }) => {
    const r = await ask(request, 'copy');
    const works = { status: 'connected', token: 'new', calls: ['token'] };
    expect(r.here).toEqual(works);
    expect(r.www).toEqual(works); // same site, only https and www
    expect(r.copy).toEqual({ status: 'lost', token: null, calls: [] });
    expect(r.back).toEqual(works);
  });

  test('deleting the plugin cancels its access and leaves no keys behind', async ({ request }) => {
    expect(await ask(request, 'seed')).toBe('seeded');
    expect(await ask(request, 'uninstall')).toEqual({ loaded: false, calls: ['revoke'], left: [] });
    expect(await ask(request, 'restore')).toBe('restored');
    // Deleting it from a copy must not cut off the original.
    expect(await ask(request, 'seed')).toBe('seeded');
    expect(await ask(request, 'uninstall_copy')).toEqual({ loaded: false, calls: [], left: [] });
  });
});

test("after switching churches, an outage doesn't bring back the last church's data", async ({ request }) => {
  const r = await (await request.get('/?smoke_cache=1')).json();
  expect(r).toEqual({ cleared: ['First Church'], switched: null });
});

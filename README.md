# Comms.Church — Planning Center Registrations

Display Planning Center Registrations events on any WordPress site via Gutenberg blocks and shortcodes. API credentials are stored server-side and never exposed to visitors.

## Pay what's fair

This plugin is free so churches can spend less on their websites. If you use it in paid work — building or managing church websites for a fee — we ask that you [pay what you think is fair](https://buy.stripe.com/00w5kD8BF21R6SigP62B201). There are no license keys and no checks; it's the honor system. It keeps the plugins maintained and free for everyone else.

## Installation (first time on a new site)

This plugin is not on WordPress.org, so the first install is manual:

1. Download the latest `comms-church-pco.zip` from [Releases](https://github.com/Comms-Church/comms-church-pco/releases).
2. In WordPress: **Plugins → Add New → Upload Plugin**.
3. Upload the zip, install, activate.
4. Go to **Settings → PCO Registrations** and click **Connect to Planning Center**.

After this first install, the plugin checks GitHub for new releases automatically and updates show up in the normal **Plugins** and **Dashboard → Updates** screens — no need to repeat this process.

## Connecting to Planning Center

In **Settings → PCO Registrations**, click **Connect to Planning Center** and sign in as someone who can see the church's Registrations in Planning Center. Planning Center hands the approval to `https://comms.church/pco-connect/`, which shows the church's website address and sends it back when they click Connect.

- The connection uses that person's access. If they leave or lose access, a warning shows across wp-admin until someone reconnects. Nothing on the public site breaks; it shows the last good data or nothing.
- Access renews on its own. Tokens are stored encrypted (key from the site's `AUTH_KEY` salt) and never leave the site. There's no app secret: the Comms.Church app is a public OAuth app using PKCE.
- Each plugin connects on its own; connecting one doesn't affect another.
- Sites already using a Personal Access Token keep working, and the token fields stay until they connect. Connecting removes the token. New sites only see the button.
- Disconnect cancels the access at Planning Center too, and so does deleting the plugin, which also removes any stored keys.
- **Copies and moves.** A connection belongs to the web address it was made at (http/https and www don't matter). A staging copy, or a site that moves to a new address, asks to be connected again and never uses, renews or cancels the original's access.
- For testing, `CCPCO_OAUTH_CLIENT_ID` and `CCPCO_OAUTH_REDIRECT_URI` can be set in `wp-config.php`. An empty client ID hides the button.
- Code: `includes/class-ccpco-oauth.php` is written from the shared template in the suite folder (`shared/pco-oauth/`). Change the template and rerun `make-oauth.py` instead of editing this copy.

## What reaches the public website

- Signup names, dates, locations, prices, images and Register links: what Church Center shows anyway.
- **Online signups** say "Online Event" with no link, because churches often put a meeting link there. **Settings → PCO Registrations → Online Signups** shows the address to everyone.
- Attendee counts are a number only. No attendee names or registration details are read.
- **Hidden signups:** Planning Center's API doesn't say which signups are set to "Do not include (direct link only)" in Church Center, so a list (`[pco_signups]`, the block, the Bricks element) shows only the signups, or categories of signups, ticked under **Settings → PCO Registrations → Public Signups**. New signups wait until they're chosen. A site updating from 1.4.0 or earlier starts with the signups its lists already showed ticked, and a notice asks the church to review them. A signup placed by its ID always shows.
- The webhook only clears cached copies. It checks Planning Center's signature and logs event names and IDs, nothing about people.

## Releasing a new version

1. Bump the version in **two places** in `comms-church-pco.php`:
   - The `Version:` line in the file header comment
   - The `define( 'CCPCO_VERSION', '...' )` constant
   
   These must match each other and the git tag, or the release Action will fail on purpose.

2. Commit and push (GitHub Desktop or `git push`).

3. Create a GitHub Release with a tag matching `vX.X.X` (e.g. `v1.1.0`).

4. GitHub Actions automatically builds `comms-church-pco.zip` and attaches it to the release. Sites with the plugin installed will see the update within ~24 hours (or instantly via the "Check for updates" link next to the plugin on the Plugins screen).

## How the updater works

`includes/class-ccpco-updater.php` hooks into WordPress's native plugin-update system. It polls the public GitHub Releases API (`api.github.com/repos/Comms-Church/comms-church-pco/releases/latest`) once a day, compares the tag to the installed version, and if newer, points WordPress's built-in updater at the `.zip` asset attached to that release. No third-party service, no API keys required — GitHub's public API is unauthenticated for public repos.

## Repo structure

```
comms-church-pco/
├── comms-church-pco.php       # Main plugin file, version lives here
├── includes/
│   ├── class-ccpco-updater.php   # GitHub-based auto-updater
│   ├── class-ccpco-api.php       # PCO API client
│   ├── class-ccpco-cache.php     # Transient cache + circuit breaker
│   ├── class-ccpco-renderer.php  # Shared HTML output
│   ├── class-ccpco-shortcodes.php
│   ├── class-ccpco-blocks.php    # Gutenberg blocks
│   ├── class-ccpco-webhook.php   # Webhook receiver (ready for when PCO supports it)
│   └── class-ccpco-admin.php     # Settings + shortcode generator pages
├── assets/                    # CSS/JS for front end, admin, and block editor
└── .github/workflows/release.yml  # Builds & attaches zip on tag push
```

## Changelog

### 1.4.0
**Connect to Planning Center**
- Connect with one click and your Planning Center sign-in, instead of creating and pasting a Personal Access Token. Planning Center now asks plugins used by many churches to connect this way. Sites using a token keep working until they connect.
- Fixed: saving Brand Settings erased the saved Planning Center login, and saving the login reset the brand color.

### 1.3.1
- Register buttons open the event's Church Center page instead of Planning Center's signup form, which sent visitors who weren't signed in to a login screen.

### 1.3.0
**Design and accessibility pass**
- Add to Calendar now drops down from its button and works from the keyboard (arrow keys, Escape, Tab closes it). Cards no longer clip it.
- Signup grids follow the space they're placed in, so a 3- or 4-column list in a narrow Bricks column or sidebar no longer squeezes into tiny columns. Fixed: on phones, 3- and 4-column grids never dropped to one column.
- Closed signups keep their text readable — only the artwork fades. Buttons respond on press, and the "Free" label meets contrast.
- Shortcode generator: the preview matches the live page, updates faster without blanking, and sits at full width; the tabs work with the keyboard.

### 1.2.0
**Bricks Builder support**
- Added three native Bricks elements — PCO Signup List, PCO Signup Card, and PCO Register Button — under a "Planning Center" category in the Bricks element panel, with full visual controls. Registered only when Bricks is active; Gutenberg blocks and shortcodes remain available everywhere.
- Fixed broken styling on Bricks sites: v1.1.0's conditional asset loading sniffed post_content for PCO shortcodes, but Bricks stores content in its own meta fields, so styles never loaded in the head. On Bricks sites the stylesheet now always loads in the head; Bricks elements also declare their assets via the proper enqueue_scripts() mechanism.
- Asset loading is now self-registering, so late/builder-context rendering can never produce unstyled output.
- Added an admin warning when the GCC-specific PCO plugin is active alongside this one (both register the same shortcode names and will conflict).


### 1.1.0
**Compatibility & stability**
- Added PHP 7.4 compatibility: polyfills for `str_contains`/`str_ends_with` (previously fataled on PHP < 8.0, common on shared church hosting) plus `Requires PHP` header and a graceful deactivation guard for even older PHP.
- Fixed cache invalidation: flushes previously wiped the stale fallback copies and the updater's release cache, defeating the circuit breaker. Now uses generation-based invalidation — flushes are instant, and stale/updater caches survive by design.
- Fixed cache-key mismatches left over from an earlier codebase (targeted flushes were silently missing).
- Fixed a bug where an empty cache-duration setting created never-expiring caches; TTL now has a 60-second floor.
- Any API failure (not just rate limits) now serves stale data to visitors instead of an error.

**Calendar (.ics) fixes**
- Fixed double URL-decoding that corrupted event titles containing `%` or `+`.
- All-day events now set the RFC 5545 exclusive end date (previously rendered wrong in some calendar apps).
- Calendar download links are now HMAC-signed, so the public .ics endpoint only serves files the site itself generated.

**Performance**
- Front-end CSS/JS now load only on pages that actually contain PCO content.
- List caches are keyed on data-affecting settings only — two differently styled blocks now share one API fetch.
- Category-filtered lists fetch a full page from the API so results aren't silently truncated.

**Polish**
- "Add to Calendar" dropdown flips downward when near the top of the viewport instead of clipping offscreen.
- Block editor: color panels now show whether a block uses a custom or global color, with a one-click reset to global.
- Webhook endpoint throttles failed-authentication logging.
- Added `uninstall.php` — deleting the plugin now removes all stored options (including API credentials) and caches.
- Added `prefers-reduced-motion` support and visible keyboard-focus styles.

### 1.0.0
- Initial release.

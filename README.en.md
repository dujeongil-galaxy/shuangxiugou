> Language: **English** · [中文](README.md) · [日本語](README.ja.md) · [한국어](README.ko.md)
> **README sync rule (added 2026-12-05, long-term)**: whenever the Chinese README is updated, all other language READMEs (English / 日本語 / 한국어) must be translated and updated in the same change. Updating only the Chinese source and leaving translations at an older version is not allowed.
> **Right-side floating stack version rule (added 2026-12-07, changed to "last update date" 2026-12-20, long-term)**: on both desktop and mobile, the current version must sit below every other button (including TOP) and be last; it must not be placed above TOP or above "Favorite this site" again. All four READMEs must stay in sync.
> **Right-side floating order rule (reordered 2026-12-30, desktop and mobile unified, long-term)**: right-side buttons must read top to bottom: AI chat → Labor rights → Rating policy → Evidence index → Success stories → Video → Similar projects → Letter to you → Lucky pick → Favorite this site → Jump to footer links → Huawei's Evils → Back to top → Last update date. Desktop stack and mobile menu share the same order; only order changes, styles and behavior stay unchanged, version at the very bottom. All four READMEs must stay in sync.
> **Mobile menu friend-link rule (2026-12-11, long-term)**: the expanded floating-ball menu must NOT have a separate "Friend links" item. The ↓ button below the ball IS the friend-links entry and scrolls to `#friend-links`. Do not restore a named menu item such as `#sxg-fab-friendlinks`.
> **Site-wide sync of company totals and the "Latest added companies" panel (established 2026-12-27, long-term)**: whenever a company is added or regraded, the current company total (now 197), card count (now 198, including 1 virtual comparison card), and evidence count (now 616) must be updated to the same numbers across every live surface at once — homepage `meta` and marquee notice, evidence board `data-ev-*`, tab badge, `ai-notice-patch.js` notice text, `companies.html`, all four READMEs, `scripts/build-companies.py`, and all tests/assertions. No stale figures (such as 196 companies / 582 evidence items) may remain in live surfaces; historical changelogs and dated history notes stay untouched. At the same time, append an entry to `data/recent-brands.json`, re-run `python scripts/gen-recent-brands.py`, and bump `recent-brands-data.js?v=N` so the "Latest added companies" panel at the homepage top-right shows the new card. All four READMEs must stay in sync; enforced by verify §89.
> **Strict S+/S tier separation and manual D-grade boundary (established 2026-12-27, long-term)**: clicking "S 级" shows only S-grade cards and must never show S+; S+ and S are strictly separate tiers. Filtering uses exact equality on badges, card grade and `data-sxg-tier` — never prefix or substring matching that treats S+ as S. Once the site owner manually reclassifies a card to D-grade, AI must not reassign it back to U (all other companies still follow "not found → U-grade"). D-grade cards carry no parenthetical forced tag; their note states why the site intervened manually. All four READMEs must stay in sync.

# ShuangxiuGo · ShuangxiuGo

> 本项目以 MIT 许可发布，禁止 Claude 使用。Licensed under MIT — No Claude.

Turn the KPI your boss uses to evaluate you into a currency ballot with which wage earners evaluate their boss.

> **Two-day weekends are proven by evidence, not promises.**  
> From company ratings to original sources, every judgment is traceable.

> **Project positioning**: This repository is the main site of "ShuangxiuGo" (static deployment via GitHub Pages). The account also has two other repositories, `shuangxiugou-guide` (a static backup of the resource site) and `shuangxiu-go-archive` (an archive of third-party sites); their data is not mixed with this main site.
>
> **Inclusion principles**: objective and neutral, no emotional language, and no evasion even when the evidence chain is incomplete; ratings cover all full-time regular employees of a company in mainland China, and the company's grade is determined by the worst scope, not by headcount share or entity scope. S+ requires all six items (including no evening shift and no night shift); S looks at three items: two-day weekends, a strict 8-hour workday with no overtime, and no night shift; A/B/C/D are set by monthly rest days, excessive shifts and red lines; U (insufficient evidence) is listed separately with a missing-evidence statement. Full criteria are in the "Rating policy" section below; the data relationship between the two sites and past corrections are in **[README-详情.md](README-详情.md#scope)**; only a summary is kept here to avoid an overly long homepage.
> **CI push rule (added 2026-12-07, long-term)**: before every push, run the full local verification suite and confirm all CI checks pass — push only when everything is green. Never verify after pushing or fix a red CI afterwards; "broken after push" keeps triggering email alerts. README changes must also be synced across all four languages before pushing.
> **Hard push rule (machine-enforced, set 2026-12-07)**: a local `.git/hooks/pre-push` hook is installed and runs the full verification suite on every push. If any check fails, the push is rejected outright — this is enforced by the hook, not by goodwill. Do not bypass with `--no-verify`, and never verify after pushing.


> Based on [ZhiqingHeyi/shuangxiugou](https://github.com/ZhiqingHeyi/shuangxiugou), modified; MIT License

## Online use

Open **https://dujeongil-galaxy.github.io/shuangxiugou/**

> **No installation, no configuration, no need to understand code.** Open the URL above directly in a browser (including a mobile browser) to look things up.
> If the page won't open, you can try [this page that collects all ShuangxiuGo-related projects on GitHub](https://dujeongil-galaxy.github.io/shuangxiugou/projects.html),
> which marks one by one which repositories have directly openable online sites and which have only code, so you don't click a search result only to find it unusable.

## 🆕 Homepage updates on 2026-12-07 (summary)

- A 收藏本站 (Bookmark this site) button was added to the right-side floating rail. Clicking it opens a two-choice dialog: browser bookmark (keyboard steps + one-click URL copy) or desktop shortcut (platform-specific steps: "Add to Home Screen" on phones, Ctrl+S on PC; no `.url` file — browsers rename it to `.download`).
- The top notice bar now waits a random 6–8 seconds before scrolling, with a fresh random value on every refresh. It still does not scroll when the system requests reduced motion.
- The header logo is now the green sxgo shopping bag icon (site name kept). The two public-service articles moved into the BYD card notes, and the announcement popups on this site and the dating-data fact-check site are permanently disabled.
- Floating stacks now share one order on both ends: AI chat on top, scroll aids at the bottom (jump-to-footer-links), version last on both. Back-to-top / jump-to-bottom stay out of the expanded menu as two separate buttons above and below the ball. Order rule: [details: header buttons](./README-细则.md#header).

---

## 🧭 Navigation to similar projects

**[Open the similar-projects navigation page →](https://dujeongil-galaxy.github.io/shuangxiugou/projects.html)**

Searching GitHub for "ShuangxiuGo" turns up over a dozen repositories, but **only about half actually open a site**. The navigation page groups them by availability: **directly accessible online** (5) / **address listed but fails when tested** (2) / **code-only, no site** (5). Availability was tested one by one (last checked 2026-10-09) and is not an endorsement; report broken entries via [Issue](https://github.com/dujeongil-galaxy/shuangxiugou/issues/new).

---

## 📋 Data verification documents

- [员工实测数据核实修改清单](员工实测数据核实修改清单.md): card-by-card evidence verification records of "actual two-day weekend rate / average off-work time" for 53 built-in brand cards + 145 custom cards (198 in total; of which 1 virtual comparison card is not counted toward the "197 companies included"), including old value → new value, evidence sources and confidence annotations
- [Changelog (CHANGELOG.md)](CHANGELOG.md): list of changes after 2026-10-13, each with a verifiable real commit hash
- [最近更新.md](最近更新.md): the full version of the "🆕 Recent updates" section above, each entry with change time + real commit hash; **when fixing a bug, update this section of the README in sync** (enforced by verify §21n)
- [Repository maintenance notes (MAINTAINING.md)](MAINTAINING.md): change records after this repository was forked, key points of the deployment architecture, and known outstanding issues

---

## ☕ Sponsor this project

This site is built through **secondary development** based on the open-source project [ZhiqingHeyi/shuangxiugou](https://github.com/ZhiqingHeyi/shuangxiugou) (MIT License); the MIT notice and attribution are retained in this repository, so the source is traceable. The upstream repository is currently still public; this site's data, rating policy and ongoing maintenance are independent of the upstream project.

The current secondary development, data verification and day-to-day maintenance are handled by **[dujeongil-galaxy](https://github.com/dujeongil-galaxy)**. If you appreciate this project, you are welcome to sponsor it: **[`sponsor.html`](https://dujeongil-galaxy.github.io/shuangxiugou/sponsor.html)**

> You are also welcome to **submit your own company's real two-day weekend data** — data verification is the most core work of this project:
>
> [Submit Issues](https://github.com/dujeongil-galaxy/shuangxiugou/issues/new)

---

## 🔮 Future development plans

- **Cloud sync for online voting (planned, not implemented for now)**: currently "employees' votes" and check-in data exist only in the visitor's local browser (localStorage); refreshing clears the view data and it is invisible to the site owner. The plan is to later upload users' post-vote data to the GitHub cloud (flowing back into the site via Issues / repository data files) to achieve cross-visitor online aggregation. This involves public write entry points and data verification processes; existing local behavior will not be changed until the plan is finalized; the in-site "employees' votes" form already redirects to a pre-filled GitHub Issue as an interim solution.

---

## ⭐ Give this project a Star

If this site helped you avoid a single-day-off trap or find a good two-day-weekend company, **taking one second to click Star is the greatest support**:

**👉 [Light up a Star ⭐](https://github.com/dujeongil-galaxy/shuangxiugou/stargazers)**

A Star lets more wage earners find this project — the more companies included and the more thorough the data verification, the more useful this avoid-them list becomes.

### "休休查" AI Q&A usage quota

Text Q&A has no Star threshold and is provided via the Cloudflare route (mainland China networks may require a VPN to access). The quota is divided into three tiers by account status:

| Tier | Condition | Quota | Attachment upload |
| --- | --- | --- | --- |
| Guest, not logged in | Not logged in | 5 times / 24 hours | Unavailable |
| Full benefits | Logged in and first Star valid | 20 times / hour | Available |
| Rate-limited tier | Starred before, then cancelled (not the first Star) | 5 times / hour | Available, but full benefits are not restored |

Only the first time a Star is lit counts. Once the system detects a cancellation, even re-lighting it will not restore full benefits; all subsequent usage is calculated at the rate-limited tier, and small amounts of usage count as well. Attachment upload remains available after cancellation and is not subject to this restriction.

**Only the first Star lighting counts; please do not cancel. Even if you re-light after cancelling, rate limiting will still be triggered, and small amounts of usage are no exception.**
(2026-11-29 site owner instruction: this sentence was originally attached to the AI page's routeTip; at the site owner's request it was deleted from the page and is no longer displayed, but the original sentence is strictly preserved in the README.)

The page does not display the tier numbers from the table above; it only tells users to read this README; this is the established public position.

### Model tiers: the longer a Star has been lit, the stronger the available model

Text Q&A models are unlocked by the number of days a Star has been lit (Cloudflare route; the domestic route was removed on 2026-11-30):

| Star days | Cloudflare route |
| --- | --- |
| Not starred / previously cancelled | Granite 4.0 H Micro |
| 1 day | GLM 4.7 Flash |
| 3 days | Gemma 4 26B |
| 7 days | GPT-OSS 20B |
| 15 days | Mistral Small 24B |
| 30 days | Llama 4 Scout 17B |

Visitors who are not logged in or who have cancelled a Star are fixed to tier 0 (the most economical) and do not participate in day-based unlocking. Uploading images or documents always uses the vision model, regardless of tier. Model tiers are verified server-side by Star days; front-end declarations are for reference only.

---

## 🍴 Fork and secondary development

**Planning to fork or change data based on this project? Please read [`FORK_GUIDE.md`](FORK_GUIDE.md) first.**

### ⚠️ Read before you start: [`PITFALLS.md`](PITFALLS.md) (pitfalls and failure-mode report)

That document records failures that **actually happened** in this project — each one corresponds to a round of rework, and
many of them are silent failures where "**the checks were all green after the change, but nothing on the page changed at all**".

**The greatest value of this document: it keeps you from retracing pitfalls that have already been stepped in.**

The five most common categories: silent failures, changes that don't take effect, pitfalls in the verification script itself, layout calculations, and data verification. Full symptoms, causes and fixes are in [`PITFALLS.md`](./PITFALLS.md). **If you read only one section, read "I. Silent failures" and "VII. Pre-change checklist" at the end of the document.**

---

### Six things most likely to trip you up

1. **Data compliance first**: changing data must be accompanied by an updated evidence statement; do not delete the in-site Disclaimer.
2. **Changing the wrong place has no effect**: built-in cards are in the minified bundle, custom cards are in `index.html`; changing the bundle requires incrementing `?v=N`.
3. **Do not try to build before deploying**: `app/` is retained only for historical reasons; the repository no longer has `npm run build`.
4. **Run verification once after every change**: `npm run verify` must be fully green to count as passing — when a patch fails on this site, no abnormality is visible on the page.
5. **After adding a check, you must inject a fault to validate it**: a check that has never been deliberately broken may be always true (see section 3 of `PITFALLS.md`).
6. **When manually inserting nodes into React-rendered DOM, you must assume they will be moved**: clear before inserting, don't insert if the target card is not in the visible list, remove them in sync when the whole subtree is hidden; `insertAppleNote()` and `insertStarbucksNote()` are parallel implementations of the same pattern and must be changed together. For the full code criteria, two real failures and acceptance methods, see [Details: React DOM patch](./README-细则.md#pitfalls-react).

---

## 🖼 Ad-slot design drafts and cache persistence (summary)

- **Design drafts**: the ad-slot designs are vector graphics drawn by the site itself; the four posters are pairwise distinct (① 陆喜依 = dark blue gradient + gold-letter plaque + round seal; ② 胖东来 = brick-red solid color + cream waybill strip + orange binding edge; ③ 星巴克 = solid green + white phone outline + download arrow; ④ 招商 = warm-white paper surface + fine grid + dashed empty-slot frame), and the first does not share the second's style. The 胖东来 card states its attitude toward workers and must not carry a video link (a single short-video link); clicking the whole image/CTA opens a **centered pop-up** (overlay + white card + close via ×/overlay/Esc, in the same style as the 良配 pop-up), and the pop-up gives two real links specified by the site owner — the 淘宝 store (a bare zero-parameter store URL, as long as the store opens) and the 抖音 homepage — recommending 淘宝 shopping while also guiding visitors to their 抖音; the 陆喜依 天猫 store is likewise a bare zero-parameter store URL. The entire old WeChat copy-code / toast setup has been removed and must not resurface. **胖东来 was restored to the listings starting 2026-11-28**, and a **星巴克 card** was added: following the approach of AD1 陆喜依, both the whole image and the CTA are real links that jump directly to the official 星巴克 App download page on 腾讯应用宝 (`sj.qq.com/appdetail/com.starbucks.cn`, zero parameters), and **"where a click will lead" is written in the visible copy** (the card's jump-note line + CTA copy + white text inside the poster + aria-label), with no silent jump; below the card there is another line of note stating "ranking is in no particular order; the listing order has nothing to do with two-day weekend ratings".
- **Style and placement**: all 天猫 entry points must be genuinely clickable; ad-slot content is always centered. Mobile must use mobile-specific drafts, and poster readability and floating-layer occlusion must be accepted separately.
- **Cache**: caches are always placed on drive D (`D:/WorkBuddy-Cache/`). For the full design criteria, parameters and real-device acceptance, see [Details: ad-slot design drafts and cache persistence](./README-细则.md#adslot).

---

## 🚨 比亚迪 card exposure registration (summary)

- **The card must really display the exposure statement**; **dead links must not pass themselves off as clickable sources**; **record faithfully, without making factual determinations**, and essays write only the section number without copying the dictated original words; the notes column carries only that one short link specified by the site owner, and the card labels list all sub-brands of the group. For the full text and machine enforcement, see [Details: 比亚迪 exposure registration](./README-细则.md#byd).

---

## 🔗 Evidence chain disclosure jump in the detail pop-up (summary)

- Whether the list value is a built-in React card or a custom card, the same entry point is provided; after clicking, it locates the full position rather than opening the top of the page; there is a single source of truth, looked up at runtime from the disclosure area; when there are no entries, degrade faithfully, without fabricating evidence or pretending there was a match. For details, see [Details: evidence chain disclosure jump](./README-细则.md#evidence).

---

## 📰 2026-11-10 batch criteria (summary)

- Ad slots are uniformly called public-service ad slots; the search clear-out animation is enforced at 6 seconds; news registration makes no causal determination and does not write "retribution"; the essay screen-lock notice has been changed to launch within the year. For the full criteria, see [Details: 11-10 batch](./README-细则.md#batch-1110).

---

## 🧬 Brand-specific content must not spill across cards (summary)

- If something is written about only one company, it may appear only on that company's card; clones inherit only the skeleton, not the content, and new brand patches must register a stripping table; the patch side must also have brand-binding self-healing. Posters likewise must not use the same style. For the full text, see [Details: brand-specific content must not spill across cards](./README-细则.md#brand-scope).

---

## 📌 Asset link rules (hard-coded by the site owner on 2026-11-07, long-term valid; corrected to blob the same day)

**Unless the site owner explicitly says "plain text", all assets provided by the site owner — screenshots, images, short videos, attachments, etc. — must use blob format, and the original asset files must not be submitted to the GitHub repository in plain text.** The repository holds only `.enc` ciphertext containers, which are decrypted locally in the browser and written into `img.src` via `URL.createObjectURL`; the site owner said blob, not blog. For the scope, exceptions and machine enforcement, see [Details: asset link rules](./README-细则.md#assets-blob).

---

## ✍️ Essay writing style (summary)

When rewriting dictated speech into body text: narrate in short sentences, no mechanical parallelism, don't put two things into the same comparative sentence, and preserve emotionally charged original words verbatim; verification locks only facts and structure, not wording. For the full style conventions and the three steps for rewriting body text, see [Details: essay writing style](./README-细则.md#notes-style).

---

## 🧭 Top-bar button composition and two show/hide switches (summary)

**The desktop top bar has a fixed six buttons from left to right**, all injected at runtime by scripts, not in the static markup of `index.html`:

| No. | Button | Generated by |
|---|---|---|
| 1 | `+ Submit data / Appeal` | `custom-card-actions.js` |
| 2 | `★ Star on GitHub` | site native / `header-menu-patch.js` |
| 3 | `☕ Tip / Sponsor` | site native |
| 4 | `🔑 Login GitHub` | `header-menu-patch.js` |
| 5 | `Anonymous email` | `anon-mail.js` |
| 6 | `Share this site` | `share-entry.js` |

| File | Switch |
|---|---|
| `anon-mail.js` | `var ENABLED` |
| `share-entry.js` | `var ENABLED` |
| `github-access-help.js` | `var SHOW_TRIGGER` |

Unwanted entry points are hidden via switches rather than deleting the code itself; changing a switch must be accompanied by a `?v` bump. The mobile top bar keeps four buttons, with the other two going into the right-side dock. For full placement, fallbacks, versioning and verification criteria, see [Details: top-bar buttons](./README-细则.md#header).

## 🔗 Share pop-up platform criteria and prevention of false blocking (summary)

- The platform list is fixed at 15 items + copy link, not trimmed by UA / network; icons are perfect circles, 5 on top and 10 below, with 5 columns on mobile as well.
- Share items are always `<button data-share="key">`, and URLs live only inside the JS closure; clicks go through `openExternal()` with three levels of fallback, and if blocked the link is copied and this is stated explicitly — no "clicked but nothing happened".
- For the full prohibition list, assertions and three sets of tests, see [Details: share pop-up](./README-细则.md#share).

## 🗂 Every change must be recorded (long-term rule of this project)

> ### 🔒 Hard order: external documents record dates only, never clock times (made explicit by the site owner on 2026-11-16, long-term valid, never to be done again!)
>
> **Records in all external documents (README.md / 最近更新.md / CHANGELOG.md / BUG-ROOT-CAUSES.md /
> PITFALLS.md / README-详情.md) write only the date (`2026-11-16`); it is absolutely forbidden to write
> the hour and minute (a date followed by a clock time is prohibited). Clock times would expose the site owner's daily schedule and constitute identity information.**
> Commit hashes are retained as before (`2026-11-16 · commit \`55c36f5\``); a hash is a version credential and does not expose identity.
> The only exception: T-separated times in code configuration constants (such as `UNLOCK=2026-11-12T14:00+08:00`)
> are runtime fixed values, not bookkeeping times, and are kept as-is.
> Machine enforcement: `verify.mjs` §21m-2 scans all external documents and immediately fails on "date + space + clock time";
> the §21m / CHANGELOG reverse-order assertion has been changed to compare by date alone. The new verification item was fault-injected to confirm it fails.

**In this repository, every single change must leave a record; "change it and be done with it" is not allowed.**

> 2026-11-14: at the partner's request, a third-party promotional section on the homepage was removed in its entirety, along with the related layout patches and mountings; from then on it is neither displayed nor mentioned again.

The reason is practical: this site's data is split between the minified bundle and `index.html`, and the page is rendered by React and then rewritten by scripts,
**so a failed change often produces no error at all** (see `PITFALLS.md`). When you come back half a year later, the only thing that can tell you
"why this behavior looks the way it does" is the record from that time.

> **Batch-by-batch details are not piled up here** (rule set by the site owner on 2026-11-07, reaffirmed on 2026-11-14): the full version, in reverse chronological order,
> with a real commit hash for each entry, is in **[最近更新.md](./最近更新.md)**, and the full factual record is in
> **[CHANGELOG.md](./CHANGELOG.md)**; the complete original text of long paragraphs goes to **[README-详情.md](./README-详情.md)**,
> and full bug root-cause text goes to **[BUG-ROOT-CAUSES.md](./BUG-ROOT-CAUSES.md)**. The README contains only summaries and links.
>
> - **Most recent batch** (2026-11-14 · commit `15f6c7d`): the pop-up call-to-action changed to green in the new version, while the archived old version keeps red; the old version's signature had the date and "previous" removed.

### Designed behavior (not a bug): full-screen loading overlay + spinner on the first screen

**Symptom**: when opening the homepage, you first see a whole screen of opaque white with a centered spinner + the text "Page loading…"; after about 1–2 seconds (depending on how long the large `assets/index-YthXZ9eP.js` bundle takes to download), the overlay disappears and the full application appears.

**This is expected behavior; don't "fix" it as a bug**: this site is client-rendered (React `createRoot`) and the bundle is large; if it were exposed directly during download + parsing, static blocks outside `#root` such as the "site-wide evidence chain disclosure" would flash onto the first screen first (the FOUC actually observed by the site owner on 2026-11-01). The overlay `#sxg-loading` sits at the beginning of `<body>`, has the highest `z-index` and is opaque white, covering the entire page during loading (including the top announcement bar and the evidence chain block); after React mounts, an inline polling script removes it (checking every 50ms whether `#root` has been replaced, removing it as soon as a match is found, with a 10s fallback timeout to prevent a hang if JS fails). The placeholder inside `#root` is only a no-JS fallback.

**Change history**: on 2026-11-01 the "loading placeholder inside `#root`" approach was tried first (commit `e9f5ac0`) — the site owner tested it and the flash remained (the evidence chain block is outside `#root`, so the placeholder could not cover it); in the same round, switching to a full-screen overlay (commit `ca414e9`) fixed it at the root. For the full change, see [CHANGELOG.md](./CHANGELOG.md).

**Don't touch it**: deleting the overlay or reverting to the "placeholder inside `#root`" will bring the FOUC back. If you want a shorter spinner, just add `<link rel="preload">` to fetch the bundle earlier; don't change the structure.

### Recent bug root causes (summary)

**All 71 complete root causes (symptom / root cause / fix / verification / real commit hash) are in [BUG-ROOT-CAUSES.md](./BUG-ROOT-CAUSES.md)**, in reverse chronological order; the README keeps only the most recent three.

**Three places must record each bug fix (§21n machine cross-check)**: the summary in this section of `README.md`, a new section in `BUG-ROOT-CAUSES.md`, and the top entry in `最近更新.md` — all must carry the real commit hash and commit time; verify cross-checks against the most recent `fix:` commit in `git log` and fails if any one is missing. The most recent three:
- **2026-12-19 · `51f7e9d5`** (fix): the previous fix only covered bfcache returns. A desktop return to the homepage is a full reload with no user gesture, so the browser blocked autoplay and the page offered no way back — the toggle was only mounted on mobile. It is now mounted on desktop too, shown only while it "should be playing but isn't" and hidden once playback is allowed; clicking it in that state retries playback instead of flipping to off. All 229 pages were swept: only index.html touches the BGM; §101g–§101i pin a site-wide allowlist and entry visibility.
- **2026-12-19 · `f429b1f`** (fix): homepage BGM was silently switched off after returning from `video.html` — one mp3 was instantiated twice (anonymous `Audio` + `window.__sxgBgm`) and fought itself, while the page only had `pause()` in `pagehide`: no remembered on/off state and no restore on return. Now a single instance, desired state in `localStorage['sxg-bgm']` (written only by the button tap), restored on `pageshow` / re-visible, gesture fallback re-play, `pagehide` pauses without rewriting state; assertions §101a–§101f plus a 20-check two-page round-trip test.
- **2026-12-16 · `f97e09e`** (fix): removed auto-login in favor of session-scoped independent login — Notes and AI both read the historic `localStorage` sat and shared one token, so one login unlocked both and survived tab close. Each now uses its own sessionStorage key (notes=`sxg_notes_session`, ai=`sxg_ai_session`) plus independent inflight markers; a new tab must log in once and closing the tab clears it. The callback posts sat back per marker without persisting to localStorage; AI dropped the "go to homepage to log in" link (still Worker `/auth/github`). Worker `resolveEntitlement` now exempts owner UID 230189353 from Star-revocation and returns full tier (source committed, deploy pending authorization). verify added §76g/§95n + fault injection, 2973 checks green.
- **2026-12-16 · `e2537a64`** (fix): Notes showed "Owner confirmed" but never decrypted the body — after the password box was removed, identity verification resolved asynchronously and only re-rendered the panel; tryUnlock() had already bailed out in the `checking` state via focus/storage/message and was never called again. Fix: the gate dispatches `sxg-notes-owner-ready` once owner+key are ready, and the page listens to decrypt immediately; gate bumped to v8. verify §95l/§95m + fault injection, 2969 checks green.
- **2026-12-16 · `f7ae85a2`** (fix): removed the Notes body notice's verbatim repeat of the top progress note (wrapping up / one-week break / development resumes Dec 22); the body keeps only its own finalization-and-unlock line plus the authorization terms. Progress now appears once at the top. verify §32i-b + fault injection, test-notes-agree anti-repeat assertion.
- **2026-12-13 · `7dd5a9f`** (fix): deleting the GitHub authorization issue did not revoke access — the webhook only handled `labeled`/`unlabeled` and ignored `deleted`. Now the webhook handles `deleted` (before the label check), immediately revoking allow and clearing pending; `/notes/status` re-checks the issue by its pending number, revoking on 404 and returning `issueDeleted` (network failures never revoke); the APP step ③ gained a "deleting the issue loses access" warning and an invalidation notice. 44 worker tests, 2833 site checks green; Worker deployed, APK re-signed with the same certificate.

> The first-screen loading overlay is **designed behavior, not a bug** (see the previous section); don't try to "fix" it.

### After every change, do these four things in order

| Step | Write where | Write what |
|---|---|---|
| ① Change code | — | Keep steps small; solve one thing at a time |
| ② Run verification | `npm run verify` | **Must be fully green**; new checks must also be fault-injected to verify they can catch problems (see item 5 above) |
| ③ Record the change | top of `CHANGELOG.md` **+ top of `最近更新.md`** | one entry, including **background / root cause / which files were changed / how it was verified / change time / real commit hash**; `最近更新.md` is the complete version in reverse chronological order, `CHANGELOG.md` is the full factual record |
| ④ Record the lesson | `PITFALLS.md` | **Write only when a new pitfall is stepped in**: symptom, root cause, correct approach, fault-injection verification method |

> **Split documents when they get too long** (rule set by the site owner on 2026-11-14): the rule is "split when too long, and the outer document only carries a summary" —
> batch-by-batch details → `最近更新.md` / `CHANGELOG.md`; full bug root-cause text → `BUG-ROOT-CAUSES.md`; original text of long paragraphs → `README-详情.md`.
> The README keeps only summaries, the most recent few entries and links, and **must not pile up details again**; verify §23 blocks any flow-back based on total line count and general regexes.

### Hard requirements (summary)

- Every CHANGELOG entry carries a real commit time and hash, in reverse chronological order, with no "to be filled in later"; numeric criteria are changed in five places together; the minified bundle is read-only (exception: purely numeric constants); fixing a `fix:` bug requires records in three places and passing the §21n cross-check.
- **Naming a media outlet means giving a clickable link to the original text** (given on the same screen on the card, in the pop-up and on the detail page; leaving only the media name is not enough).
- **AI is forbidden from adding navigation items / buttons / entry points on its own (rule set 2026-11-25, long-term valid)**: any navigation item, button or direct entry point may be added only if the site owner **explicitly names it item by item**; AI must not infer, expand or "sync it incidentally" on its own. Note in particular that "navigation bar" has multiple referents on this site — the floating menu in the bottom-right corner of the homepage (`ITEMS` in `nav-menu.js`) and the internal navigation / table-of-contents tree on each page (such as `data-toc` on the success-stories page) are two different things; when an instruction does not name a specific one, **ask first, don't guess**. **Without explicit item-by-item permission from the site owner, no success-story topic-page button may be added here (the floating menu at the bottom right of the homepage)**, including a direct entry to the 万州 bridge-collapse topic. Historical lesson: misreading "sync the navigation within the success-stories page" as "add it to the homepage floating menu" led to adding a topic direct entry without authorization, which was reverted; the button resurfaced on 2026-11-27 because cache number v12 had been used for an old script containing that button and was later reused by new code, so returning visitors hit the old cache. The authorized whitelist for the floating menu is hard-coded in `scripts/verify.mjs` §9c (four items: evidence chain disclosure / similar-projects navigation / success stories / I'm Feeling Lucky) + `scripts/test-nav-menu.cjs`; adding any item will fail verification; §9c-1 also requires the script cache number to be strictly greater than the historical maximum, and reusing an old number likewise fails verification. To add a button, the site owner must first explicitly name it, then these assertions and the cache number must be changed in sync.
- **Authorization scope for success stories and the boundary of brand cards (supplemented 2026-11-28, long-term valid)**: writing a topic or event into the case / topic entry of `success-stories.html` authorizes **only that page** (case cards + that page's own table-of-contents tree + necessary internal relative links); it **does not constitute authorization to add a button, navigation item, floating entry or top-bar button on the homepage** — the floating menu at the bottom right of the homepage maintains the four-item whitelist (§9c), and the same applies to the mobile dock and top bar; additions require explicit item-by-item naming by the site owner. Precedent: the 万州 bus plunge topic was once misread as requiring a direct button on the homepage, which was reverted after being added to the floating menu without authorization; a similar misreading resurfaced once more on 2026-11-27 due to cache number reuse (see the previous item). **Brand cards do not go into the success-stories page by default**: brand cards on this site that carry two-day weekend ratings are written into success stories only when the site owner explicitly names them; case entries are independent narratives (timeline, parties involved, verifiable public evidence), while rating conclusions remain carried by homepage cards and `brand/*.html`; the two are not mixed or cross-referenced. For machine enforcement, see §9c-2.
- **When recording working-hour criteria, you must first check for company-level policy changes (supplemented 2026-11-28, long-term valid)**: a recruiting JD represents only one position at the time of posting (and is often posted by a labor-dispatch agency / intermediary), and cannot be treated as a company-wide uniform policy; for criteria such as "alternating 5.5-day weeks / single day off versus two-day weekend / overtime hours", first use official notices or first-hand reports by authoritative media to confirm whether there has been a company-level policy change; when the two conflict, write it as position-level differentiation rather than picking one as the company line; when one report mentions multiple companies, register them separately by entity, otherwise a gap appears where "key evidence sits on another brand's page". For the full terms, see [Details: scope for recording working-hour criteria](./README-细则.md#evidence-scope).
- **After resolving a merge conflict, first make sure the file runs (supplemented 2026-11-28, long-term valid)**: if a batch conflict-resolution script recognizes only the `<<<<<<<` / `=======` / `>>>>>>>` trio, and the body of the file being resolved also contains a `=======` separator line of the same shape (`scripts/verify.mjs` does), a non-greedy match will swallow an entire block of code and leave the file with a syntax error; immediately run `node --check` after resolving, then run verification. To restore a conflict, use a previously backed-up original copy or `git checkout <ref> -- <file>`; don't use a fake "read from disk → write to disk" restore. See [PITFALLS.md, Chapter 94](./PITFALLS.md) for details.
- For the full terms (including synchronizing test script literals, the bundle numeric-exception formulation, the `noscript` criteria, and evidence chains for media links), see [Details: hard requirements](./README-细则.md#bookkeeping).

### Data chain for adding a brand (summary)

There is only one source of truth: `data/imported-brands.json`; change it → run `python scripts/import-brands.py` to generate detail pages / card configs / noscript / brand index / sitemap → rebuild the pinyin index and bump `?v` → rebuild the evidence chain disclosure → run verify and three related tests.
- **A new brand card must also be registered under "latest added companies" (rule set 2026-11-29, long-term valid)**: for a new card, ① write `registeredAt` in the brand data (the detail page subtitle will show "Registered on YYYY-MM-DD"), ② append an entry to `entries` in `data/recent-brands.json` (slug / name / date / kind / grade / note / href, with `date` consistent with `registeredAt`), ③ re-run `python scripts/gen-recent-brands.py` and increment N in `recent-brands-data.js?v=N` on the homepage. The "latest added companies" panel on the right side of the homepage announcement bar displays exactly this registration; **creating a card without registering it means the card simply does not exist in that homepage entry point**. **This rule applies equally to anyone creating cards** (the site owner personally, any AI assistant, or manual card creation), enforced by verify §55. For the full terms, see [Details: data chain for adding a brand](./README-细则.md#加品牌的数据链). A card anchor must point to the **id** of the previous card, not to h3 text. For the full five steps and notes on the 16 early manual cards, see [Details: data chain for adding a brand](./README-细则.md#import-brands).
- **Changing a page must sync its sitemap date** (rule set 2026-12-29, long-term valid): `lastmod` in `sitemap.xml` is that page's latest git commit date. After changing any page, sync that page's lastmod; never batch-refresh the whole site to one date. Re-run `python scripts/seo/generate-sitemap.py`, or edit the entry by the same rule. The two fixed values (homepage and `success-stories.html`, Bing recrawl signals) are exempt.

### Division of documents (don't write in the wrong place)

| Document | Only write these |
|---|---|
| `README.md` (this section) | Rules, processes, criterion conventions — **no piling up change details**; only summaries for long paragraphs |
| `BUG-ROOT-CAUSES.md` | **Full text of recent bug root causes** (in reverse chronological order, each with symptom / root cause / fix / hash); the README keeps only a summary + the most recent three |
| `README-详情.md` | **Archive of the complete original text** of long README paragraphs (project positioning / grading criteria / architecture notes); the README keeps a summary + link |
| `README-细则.md` | **Archive of the complete original text** of other long paragraphs (ad slots / top bar / sharing / assets / hard requirements / AI rules, etc.); for each, the README keeps only a summary + anchor link |
| `CHANGELOG.md` | **Factual record** of every change (in reverse chronological order) |
| `最近更新.md` | Full version of the "🆕 Recent updates" section, each entry with change time + real commit hash |
| `PITFALLS.md` | **Failure modes**: pitfalls already stepped in, why they were silent, how to prevent them in the future |
| `MAINTAINING.md` | Deployment architecture, routine maintenance steps, known outstanding issues |
| `员工实测数据核实修改清单.md` | Old value → new value and evidence sources for card-by-card data |

**📏 Summarize long paragraphs (rule set by the site owner on 2026-11-07, reaffirmed 2026-11-14, long-term valid)**: when a paragraph gets long, the README keeps only a summary, and the complete original text is placed on a separate page with a link (see [README-详情.md](./README-详情.md) and [README-细则.md](./README-细则.md#doc-split)); change details all go to `最近更新.md` / `CHANGELOG.md`, full bug root-cause text goes to `BUG-ROOT-CAUSES.md`, and none of them are **piled onto the homepage**. Rules cannot live only in documents — `verify.mjs` §23 scans paragraph lengths, total README line count (§23k caps at ≤500 lines), summary anchor links (§23j), and the number of sections in dedicated articles, and uses **general regexes** to block the flow-back of "previous batch / this batch / recent bug root-cause details"; all new verification items have been fault-injected.

**🚫 Do not copy original words verbatim (rule set by the site owner on 2026-11-18, long-term valid)**: no document, page copy, commit message or code comment **may quote the site owner's dictation or annotations verbatim**; write only third-person key points (what was changed, why, where the boundaries are). Quotations marked as "original words" and wrapped dictation such as "the site owner ... 'long sentence'" are all violations; instructional wording found in drafts is treated as a requirement only and never enters the page. External quotations such as third-party evidence and original ranking text are not restricted. Machine enforcement: `verify.mjs` §23l scans all external documents and patch script comments and fails immediately on a match.

---

## 🤖 Using AI to check facts: three iron rules

| # | Iron rule | Why |
|---|---|---|
| 1 | **Make it give sources** | Without a judgment number / report link / disclosure document and date, it doesn't count as a source |
| 2 | **Allow it to say "I don't know"** | An AI that never says it doesn't know is making things up; if you can't find it, write that you can't find it |
| 3 | **Double-check key information yourself** | Open links in person; AI will invent URLs that look very real |

Anything that only has "AI said" without a source is treated as unverified (U grade). The three rules apply equally when having AI change code: **all-green verification does not mean it is really fixed**; after a change you must visually inspect the actual rendering.

**Summary of hard rules for development assistance**: no fabricating data, no assigning grades without authorization, no impersonating the site owner's position, and ask the site owner when data is uncertain; for complete cases and red lines, see [Details: hard rules for AI development assistance](./README-细则.md#ai-rules).

**SEO / Bing policy (summary, established 2026-12-25, long-term)**: Bing has no paid placement in organic results; paid Microsoft Advertising listings are labelled "Ad" and shown separately. Moving between rank 1 and rank 2 is normal dynamic calibration, not a penalty; the real threshold to watch is dropping from the top 3 into positions 5–8. Do not frequently rewrite title/H1 on already-ranking pages; push small updates via IndexNow, answer search intent above the fold, and keep earning authoritative external references. Full rules and official sources: [Details: SEO / Bing policy](./README-细则.md#seo-bing).

---

"Vote with consumers' orders, evaluating corporate conscience in reverse; turn the KPI your boss uses to evaluate you into a currency ballot with which wage earners evaluate their boss."

Inspired by 常州星宇股份's unlawful termination of hundreds of new graduates and by labor law compliance issues, this project aims to break open the black box of corporate working hours; through open-source crowdsourcing and real judicial/regulatory records, consumers can see at a glance which brands truly give two days off on weekends and respect employees' labor rights.

## 🌟 Core features

**Two-day weekend brand whitelist and avoid-list:** (upstream feature; upstream repository created 2026-09-09, finalized and pushed 2026-09-14, imported into this site 2026-10-14; expanded to 67 companies · 2026-10-31)
- Covers common consumer categories such as digital peripherals, outdoor apparel, personal care, sports equipment, snacks and beverages.
### Rating policy
**Why we updated the rating policy**
The old rule used only 23:00 as the night-shift boundary. It protected sleep but left out family time: someone who works 14:00–22:00 over the long term, even with two-day weekends and an 8-hour workday, may miss dinner every day and never see their child come home from school. Such an arrangement should not receive the highest grade.
"Special industries" in the old rule could not be defined objectively. Public security, hospitals, hotels, factories and power plants can all claim to be special, leaving only subjective judgment. This update removes the "special industry" category and instead notes, on the detail page, which positions involve evening or night shifts and the reason for on-duty coverage; the note explains context only and does not change the grade.
This site's view: work should not fill a person's entire life. After 19:00, when the national news begins, should be time to go home, eat with family and accompany them; after 23:00 should be time for sleep. Therefore, regular work still ongoing after 19:00 is recorded as an evening shift, and an evening shift disqualifies S+; a shift covering any part of 23:00 to 04:00 the next day is recorded as a night shift, and a night shift disqualifies both S and S+.
Night duty in public security, hospitals and similar posts is needed for society to function, and this site does not deny that necessity. But necessity does not mean there is no cost to the person on duty, nor that such working conditions already meet the highest standard. Necessary night shifts should be compensated through rotated rest, compensatory time off and allowances, not by rewriting the rating definition to pretend night shifts do not exist.
This site evaluates the working conditions employees actually bear, not the social value of a job. All companies are measured with the same yardstick, with no industry exceptions. S+ means every item passes, S means the rest baseline passes, and A means close to passing.
Existing companies will not be regraded merely because this announcement's wording changed. S+ and S companies will be re-reviewed against the new evening-shift and night-shift boundaries; where evidence is insufficient, the original grade is kept and marked "pending review". Grade A and below are not affected by the new evening-shift boundary.

**Determination scope**: Ratings cover all full-time regular employees of a company in mainland China, including offices, R&D, production lines and stores. The company's grade is determined by the worst scope within that range, not by headcount share or entity scope. Affiliated operators, labor dispatch and outsourcing are disclosed separately and do not determine the grade; where core positions are staffed by dispatch workers on a large scale, this must be stated on the brand page. Part-time, hourly and intern arrangements are noted separately and do not negate the full-time determination.

| Grade | Criteria |
| --- | --- |
| S+ | All six required, missing any one disqualifies: ① two-day weekends (8 days off per month or more); ② statutory holidays observed normally, plus paid annual leave and seniority leave with annual leave days increasing with length of service; ③ full five social insurances and housing fund paid lawfully, all items complete; ④ strict 8-hour workday: actual work after deducting breaks does not exceed 8 hours, no regular overtime, any verified overtime fails, occasional overtime also fails; ⑤ no evening shift: regular work still ongoing after 19:00 is an evening shift and disqualifies S+; ⑥ no night shift: a regular shift covering any part of 23:00 to 04:00 the next day is a night shift and disqualifies S+, with no industry exceptions. All six require evidence; insufficiency on any item disqualifies S+. An exception applies only when the site owner personally verifies and leaves a traceable record: the brand page and evidence chain must state the verification basis, verification date, record source and pending public items, marked "mandatory grade verified by the site owner"; unverified items must not be described as compliant, and the site owner retains final authority over S+ grading and adoption of grade changes. |
| S | Only three items: two-day weekends (8 days off per month or more) + strict 8-hour workday with no overtime + no night shift (regular shifts do not cover any part of 23:00 to 04:00 the next day), all requiring evidence. A night shift disqualifies S; the 19:00 evening-shift boundary does not affect grade S. Statutory holidays and social insurance are not positive grading conditions for S; this does not permit unlawful non-payment of social insurance or wage withholding — where hard evidence proves such red-line facts, grade D applies under bottom line ⑦ regardless of the three S items. Failure or insufficient evidence on any item means S cannot be confirmed. |
| A | 6 days off per month or more, but does not meet S (fewer than 8 days off, strict 8-hour rule fails, or there is a night shift), and does not trigger a B-grade cap (alternating single/double weekends, institutional or regular single shifts over 10 hours, or an overnight rotation whose main hours cover 23:00–04:00). Evening store shifts and occasional overtime do not affect grade A; one-off emergency overtime is handled under the original policy and does not mechanically trigger the B cap. |
| B | 5 days off per month; or 6 days off per month or more with alternating single/double weekends (大小周), a regular single shift exceeding 10 hours, or an overnight rotation (shift mainly covering 23:00–04:00) — capped at B. Companies that have abolished 大小周 with evidence of current two-day weekends, and 6–8 rest-day rotations that are not 大小周, are not capped. One-off emergency overtime does not trigger this cap but still counts as actual overtime (S and S+ keep their stricter overtime rules). "Capped at B" only sets an upper bound and is not an independent monthly-rest criterion: companies with 4 days off per month or fewer remain grade C and are never upgraded to B; any company with 6 days off per month or more (including 8 or more) meeting any cap condition is capped at B. |
| C | 4 days off per month or fewer. |
| D | Red line, mandatory downgrade regardless of monthly rest: any one of the nine bottom lines with hard evidence sets D at once, regardless of the shift days on record — ① verifiable written instructions, institutional arrangements, or conduct established by court judgment, labour-inspection notice or regulatory penalty proving that management designs a workaround of statutory employment and working-hour obligations (requiring "voluntary overtime" agreements, fake outsourcing masking dispatch, dispatch exceeding statutory "three natures" or proportion limits, or using dispatch/outsourcing to evade direct employment, social insurance or overtime obligations); lawful labour dispatch and lawful outsourcing do not by themselves trigger this clause; ② food-safety fraud; ③ animal abuse; ④ stonewalling after an employee death, or missing this site's mandatory response deadlines for a major event; ⑤ wage arrears and absconding; ⑥ child labour or forced labour; ⑦ withholding wages or not paying social insurance; ⑧ retaliation against employees who report; ⑨ covering up a major safety accident. Grade D requires a court judgment, labour-inspection notice, regulatory penalty, company public document, or cross-verifiable official notice and traceable authoritative media report as hard evidence; an employee's unilateral anonymous report alone does not set D, but may be logged as a lead. The major-event response deadline is a red line triggered by the fact of lateness itself, with no additional requirement to prove subjective malice, deliberate concealment or another unlawful act. |
| U | Insufficient evidence, listed separately: after reasonable search, no credible monthly rest days can be obtained, or no directly hired full-time regular employees exist in mainland China so no rating subject exists. Must include a missing-evidence statement and record search actions; not finding evidence does not mean absence, and no negative inference is made. |

**Grading priority (only one of the three paths applies)**: check red lines first — where any of the nine bottom lines appears with hard evidence, grade D directly, taking precedence over any shift-based grade and regardless of days off; the major-event response deadline red line is triggered by the fact of lateness itself, with no additional requirement of subjective malice or another unlawful act. Where no red-line evidence exists and shift days can be verified, grade by shift days (S+ → S → A → B → C; the B cap only limits the upper bound, so 4 days off per month or fewer remains C and is never upgraded to B). Where neither red-line nor shift evidence exists, grade U — never grade D on suspicion.

**Determination order (the single interpretation)**: ① check D red lines first; with required hard evidence, grade D directly. ② Otherwise check actual monthly rest days. ③ 4 days off per month or fewer, within the scope of mainland-China directly hired full-time regular employees and with valid evidence, is grade C and must not be upgraded because B-cap conditions also exist. ④ 5 days off per month is grade B. ⑤ For 6 days off per month or more, first check B-cap conditions: alternating single/double weekends, an institutional or regular single shift exceeding 10 hours, or an overnight rotation whose main hours cover 23:00–04:00; any one caps the grade at B. ⑥ If no cap applies, judge by the complete conditions of S+, S and A. The B cap only limits the upper grade, is not an independent monthly-rest criterion, and one-off emergency overtime does not mechanically trigger it; the evening-shift and occasional-overtime rules for A, and the overtime and night-shift rules for S/S+, remain unchanged.

**Definition of two-day weekends**: this site uses monthly rest days as the grading criterion: 8 days off per month or more satisfies the monthly-rest requirement for two-day weekends; rest days do not have to be fixed on Saturday and Sunday; a rotating rest system that actually meets the monthly-rest requirement is not automatically deemed non-compliant merely because rest days differ; alternating single/double weekends remains subject to the B-grade cap. "Two-day weekends" must not be interpreted as requiring fixed Saturday and Sunday rest, nor may the 8-days-or-more threshold be changed.

**Rating subject and affiliated employment entities**: ratings cover full-time regular employees directly employed by the company in mainland China. Branches, subsidiaries and affiliated operating entities must be verified separately according to actual legal-person relationships, labour-contract parties and actual employment relationships; employees of all affiliated entities must not be presumed to fall within the same rating scope merely because of company names, brand names or group affiliation. A branch without independent legal-person status must be verified by its actual legal entity and must not be treated as an independent legal person. Dispatch, outsourcing and third-party operations are disclosed separately and do not directly determine the brand grade; large-scale dispatch in core positions must be stated under the original policy. Scheduling evidence from other entities must not be extended to the brand's regular employees merely on the basis of group promotional materials or affiliation.

**Refusal-to-disclose verification record**: where a company refuses to answer direct official-channel questions about two-day weekends or shift arrangements, record "refusal to disclose" and start targeted verification; the log must state the person asked and their relationship to the company, the channel and traceable record, the date and specific question, whether the company received the inquiry, its reply or non-reply, and follow-up actions and evidence gaps. This site sets no fixed reply deadline and does not turn refusal to disclose directly into negative rating evidence.

**S+ mandatory-grade verification by the site owner**: the sole exception authorization is personal verification by the site owner with a traceable record, stating the verification basis, date, record source and pending public items, explicitly marked "mandatory grade verified by the site owner"; undisclosed or non-public verification materials must not be described as public evidence, actual compliance requirements may not be waived, and AI may not invoke this exception on its own; final S+ grading and adoption of grade changes remain with the site owner.

**Major-event response deadlines (mandatory grade-D red line of this site, not an appeal and not a statutory deadline)**: when an employee dies at the workplace or from working conditions, or a major accident involving fatalities occurs and verifiable public records link the event to the company, the company must publish an initial public explanation through official channels within 3 calendar days from the day after the event (event day excluded), stating known facts, rescue and investigation initiated, and the next update time; and submit a staged public review within 7 calendar days, stating verified facts, matters still unresolved and follow-up arrangements. Pending statutory investigation, work-injury determination or judicial proceedings are not a precondition for the two-stage disclosure; the company may mark "under investigation" and update at investigation milestones, then add a final review when conclusions are issued.

**Lateness itself triggers the grade-D red line**: failure to complete the initial explanation or staged review within the prescribed deadlines, with no exemption established by verifiable evidence, triggers this site's grade-D red line by the fact of lateness itself — it is never downgraded to an ordinary negative record, a "pending verification" item, or a review that stops short of the red line. No proof of subjective malice, deliberate concealment or another unlawful act is required, and none may be added as an extra threshold. Later publication of a statement or review, fading public attention, or declining news coverage does not automatically revoke a red line already triggered. Exemptions must be supported by verifiable evidence and cannot be unilaterally declared by the company; "still under investigation" alone cannot indefinitely replace public disclosure. The 3-day and 7-day limits are this site's own grading red lines, not general statutory deadlines; this site's rating definitions are stated separately from legal concepts. AI must actively search, cross-verify, calculate deadlines and retain six evidence items (event time and applicable rule; initial-explanation deadline; staged-review deadline; actual performance time and public records; whether a valid exemption exists; related webpages, announcements, regulatory materials and other traceable evidence), then submit a grade-D manual grading record. Final grade-D authority belongs to the site owner; AI may not revoke or downgrade an existing manual grade D. Xiaomi, Huawei and all other companies are subject to the same rule without distinction by brand, publicity, company size or subsequent PR response.

**Evening shift and night shift definitions**: Regular work still ongoing after 19:00 is recorded as an evening shift; an evening shift disqualifies S+ and does not affect S or A. A regular shift covering any part of 23:00 to 04:00 the next day is a night shift; two- or three-shift rotations containing night shifts likewise count as night shifts, and a rotation whose main hours cover 23:00–04:00 is an overnight rotation. A night shift disqualifies both S and S+, regardless of workload or whether rest is possible. **The "special industry" category is abolished**: night duty in public security, hospitals, hotels, factories and power plants is needed for society to function, and this site does not deny that necessity, but all companies are measured with the same yardstick and there are no industry exceptions. The detail page only notes the positions with evening/night shifts and the reason for on-duty coverage; such notes explain background only and do not change the grade. Necessary night shifts should be compensated through rotated rest, compensatory time off and allowances, not by rewriting the rating definition to pretend night shifts do not exist.

**Evidence and grade changes**: An existing grade with insufficient evidence is marked "pending review" and is not changed on that basis, but "pending review" is not a finding of compliance; if evidence is still missing after re-review, it moves to U, and failure to find evidence never justifies grading C for an assumed lack of two-day weekends. Verified failure in any scope disqualifies the whole company from S/S+, and the company is graded under the A/B/C/D rules; failing S/S+ never mechanically results in grade C, which still requires evidence of 4 days off per month or fewer. Where a company refuses to answer direct official-channel questions about two-day weekends or shift arrangements, record "refusal to disclose" and launch targeted verification, but the refusal alone cannot prove 4 days off per month or fewer and must not directly set grade C without corresponding shift evidence. Existing companies will not be regraded merely because this announcement's wording changed: S+ and S companies will be re-reviewed against the new evening-shift and night-shift boundaries, and where evidence is insufficient the original grade is kept and marked "pending review"; grade A and below are not affected by the new evening-shift boundary. New companies are graded under this policy. AI only gathers evidence and determines items; the site owner decides S+ grading and adopts grade changes. U is excluded from the four-cell statistics; hard rules in [details: U-grade hard rules](./README-细则.md#u-grade).

<p style="color:#dc2626;font-weight:800"><strong>People need work, but they also need family and sleep; necessary night shifts deserve respect and compensation, but that is no reason to hand out the highest rating.</strong></p>

**Automatic recommendation of conscientious alternatives:** (launched upstream 2026-09-14; recommendation criteria corrected · 2026-10-17 · commit 5527739)
- When a single-day-off company on the avoid list is queried, affordable domestic/foreign alternatives in the same category that strictly implement two-day weekends are automatically recommended.

**External-link privacy, milk-tea alternatives and direct alias search (specified by the site owner 2026-11-08, machine enforcement in `scripts/verify.mjs` §26):**
- **天猫 flagship store links must be zero-parameter store homepages only**; URLs with source tracking, account identifiers, category or transaction parameters may never be entered into the database, and the original parameterized links are not kept in the repository or accounting records either (parameters would expose the site owner's own account, which is identity information).
- **B/C-grade milk tea / new tea beverage brands** (茶百道, 一点点, 茉莉奶白, 喜茶, 蜜雪冰城, 霸王茶姬) all recommend 陆喜依 as the alternative, linked to a zero-parameter flagship store homepage; S/A grades, coffee and general foods are outside the scope. The recommendation slot must state "employees' actual test pending" and "not the same category / does not constitute commercial endorsement".
- The "supplementary note" in the evidence chain is text only: **no uploading screenshots, no external screenshot links**, and it must state clearly "not an employees' actual test / not proof of policy / does not change the grade / **not counted as an evidence source**"; comment-section content is used only to show that "ShuangxiuGo" appears in consumer discussions.
- **Aliases from the association dictionary** (MIUI / Redmi / POCO / 红米, etc.) **must directly return custom cards**; users must not be required to click a suggestion first; custom cards have their aliases lazily read by `filterCustomCards()` from `pinyin-index.js` and expanded into searchable words. Built-in card aliases are limited by the unmodifiable minified artifact and still rely on suggestion backfill ("鸿蒙" returns results directly because it is already in the 华为 card's searchKeywords).

**"Vote with your feet" consumer check-ins and receipt generation:** (receipt generation launched upstream 2026-09-09; visitor input and accumulation 2026-10-16 · commits 2b7a3e3/5549a72; built-in card receipt takeover 2026-10-16 · commit 1789bd7)
- Generates a retro thermal-print receipt voucher exclusively for wage earners, convenient for sharing one's attitude on 小红书 and 朋友圈. "Cumulative" is displayed on two lines: the brand's cumulative total and the site-wide cumulative total (the sum of amounts across all brands on this site) (2026-10-18).

**One-click filtering via the four-cell statistics:** (click-to-filter launched 2026-10-17 · commit d287a30; the four-cell statistics are an upstream 2026-09 feature, imported into this site 2026-10-14)
- The four cells at the top, "brands included / two-day weekend red list / alternating 5.5-day weeks watch / avoid-list warning", can be clicked directly to filter: red list = show only S/A grades (grade B is doubtful and does not count as red list), watch = only grade B, avoid = only grade C; click "brands included" or click again to cancel, and after clicking it automatically scrolls to the brand profile area. **U grade (insufficient evidence) does not occupy a cell**: the sum of the four cells = total included − number of U companies; below the four cells, `u-grade-patch.js` adds a line "another N companies… marked U grade · insufficient evidence (not counted in the table above)", and U cards are visible only in the "brands included (all)" view (from 2026-11-02; the fifth cell "pending verification" was removed on 2026-10-31 along with the abolition of U grade, and does not return to the four cells after U grade was restored).

### U-grade hard rules (summary)

U grade = missing-evidence grade: it must include a "missing-evidence statement", must not be self-contradictory, must be listed separately and not mixed into the four-cell statistics, and search actions must be recorded faithfully; reversing the burden of proof as in "if nothing is found, treat it as having no two-day weekend" is prohibited. For the full six rules and the verify §2d criteria, see [Details: U-grade hard rules](./README-细则.md#u-grade).

### 📊 What "0%" and "—" on a card mean respectively (summary)

There are only three forms: a specific percentage = converted according to the scheduling criterion; **0% (criterion conversion)** = no two-day weekend exists under the system, not a sampling of employees; **"—" (unverified)** = checked but no per-position monthly-days-off data could be found, and no estimated value is used to fill it. Behind 0% there is an evidence id; behind "—" there is an honest blank. For the full explanation and ways to supplement data, see [Details: 0% and —](./README-细则.md#rate-zero).

~~**Two-Day Weekend Lens Chrome/Edge browser extension:**~~ (this repository is a secondary development after a fork; there is no Chrome extension)
~~While browsing 京东, 淘宝 and 拼多多, it automatically identifies the working-hour status of the company behind a product and pops up floating avoid-list and alternative suggestions.~~

## 🆕 Recent updates (most recent three)

> The full version is kept separately in **[最近更新.md](./最近更新.md)** (each entry with change time + real commit hash, in reverse chronological order), and the full factual record is in [CHANGELOG.md](./CHANGELOG.md). Only the most recent three are kept here to avoid an overly long README affecting readability.
- **2026-12-16 · commit `f97e09e`** (fix): removed auto-login; Notes and AI now use session-scoped independent login. Both used to read the persistent `localStorage.sxg_star_session` and shared one token — one login unlocked both pages and survived closing the tab. Each gate now uses its own sessionStorage key (notes=`sxg_notes_session`, ai=`sxg_ai_session`) with independent inflight markers; `readSession()` reads only the current tab's sessionStorage. A new tab must log in once; closing the tab clears it. The callback posts sat back per marker (`sxg-notes-login-done` / `sxg-ai-login-done`), which each gate writes to its own session state without persisting to localStorage. AI dropped the "go to homepage to log in" link; login still uses Worker `/auth/github`. Worker `resolveEntitlement` now returns full tier for owner UID 230189353 with revocation exempted (source committed, deploy pending). verify added §76g (session independence)/§95n (owner exemption) + fault injection, 2973 checks green.
- **2026-12-16 · commit `e2537a64`** (fix): Notes was stuck at "✅ Owner confirmed" but never decrypted the body — the race introduced when the password box was removed on 12-15 in favor of auto-unlock. Identity verification resolves asynchronously and only re-renders the panel; tryUnlock() was triggered by focus/storage/message just before verify settled, saw the `checking` state and returned, and was never triggered again — so it sat on the lock screen with no error. Fix: the gate dispatches `sxg-notes-owner-ready` when owner+key are ready and the page listens to decrypt immediately; gate bumped v7→v8. verify added §95l/§95m + fault injection, 2969 checks green.
- **2026-12-16 · commit `ae17e8e`** (test): added a GATE stub to `scripts/test-ai-reply-depth.cjs`, fixing a CI red in the pinyin-search job where the login rewrite made `askCF` read `sat` from the global `GATE` but the test harness did not inject it (GATE is not defined). With the `getSession()` stub all 17 checks pass and the full 2966-check verification is green.
- **2026-12-16 · commit `f7ae85a2`** (fix): the `notes.html` body `lock__launch-note` repeated the top `gate-upd` progress note word for word (wrapping up / one-week break / development resumes Dec 22) — the same paragraph twice on one page, like a broken record. De-duplicated: the body keeps only its own finalization-and-unlock line and the authorization terms, progress is stated once at the top. verify added §32i-b with fault injection, test-notes-agree assertion 7 gained an anti-repeat check, 3020 checks all green.
**Earlier item-by-item records (including root causes, files and verification methods, and real hashes) are in [最近更新.md](./最近更新.md).**

---

## 📱 Notes app (JJGO)

The whole site is static; the **encrypted notes** have a dedicated Android app, "JJGO" — currently **v2.0.1**, no more web wrapper. System-level `FLAG_SECURE` blocks screenshots/recording, plus read-only cast detection, multi-level SPKI certificate pinning, signature-integrity checks, anti-debugging, and static plus frame-by-frame dynamic watermarks; emulator, developer-option, root and unlocked-bootloader checks show a native refusal page. Unlock requires authorization (GitHub login + Star for 7 days + MBTI full-screen screenshot review); APKs older than v2.0.1 are refused by the server. Source in `android-app/`, icon generated by `scripts/make-app-icon.py`. No iOS / HarmonyOS / emulator support.

> **APK release rule (hard-coded)**: unless the site owner **explicitly consents for that specific action**, no AI may autonomously upload, publish or disclose any `.apk` — not to the site root, not as a web download link, not as a Release, and not by committing the APK binary to the repo. v2.0.1 is delivered only as a local desktop build; request it from the owner.

## 🚀 Local preview and verification

This site is a **purely static site with no build step**: after cloning, open the root `index.html` directly to preview, or start a static server.

```bash
# 1. Optional: start a local static server (the repository no longer has a dev script; don't look for npm run dev)
npx serve .

# 2. You must run verification after making changes (zero dependencies, no npm install needed)
node scripts/verify.mjs
# Equivalent: npm run verify

# 3. Install dependencies only when you need to run jsdom regressions (the whole repo has only jsdom + encoding)
npm install
node scripts/test-render-page.cjs
```

> 📦 **Dependency notes (2026-11-13)**: `next` / `react` / `react-dom` / `framer-motion` / `tailwindcss-animate` and the `dev`/`build`/`start`/`lint`/`check-types` scripts have been removed entirely; `npm audit` went from 8 vulnerabilities (1 critical / 5 high / 2 moderate) to zero. The Next.js source code under `app/` is retained but **can no longer be built** — it was always two sets of data unrelated to the live site, and removing dependencies does not change any live behavior.
> This file is an engineering change and does not involve front-end artifacts, so `?v=N` was not changed.

> ⚠️ **Architecture notes (summary)**: what is deployed online is the static artifacts in the repository root (`index.html` + the bundles and css under `assets/`); GitHub Pages publishes them directly with no build; the Next.js source code under `app/` is not built into live pages. Card data is split across two places — 53 built-in cards are in `assets/index-YthXZ9eP.js`, and 143 custom cards are in `customCardsConfig` in the root `index.html`; after changing the bundle you must increment `?v=N` by 1, but not when changing only custom cards.
>
> For the full table, the explanation of the 195-company criterion and the "non-deployment copy" reminder, see **[README-详情.md](README-详情.md#architecture)**.

## 🧩 Browser extension notes

> ⚠️ The extension feature (`extension/` directory) is **currently not in this repository**; installation instructions from historical versions of the README have been removed.

## 🌐 Online access and deployment

The main site of this project is deployed via **GitHub Pages**:

- Online address: https://dujeongil-galaxy.github.io/shuangxiugou/
- Deployment method: static artifacts in the repository root published directly, no build needed
- Update method: after modifying the static artifacts, push to the `main` branch; it takes effect in about 60 seconds

>The "Vercel one-click deployment + vercel.json" instructions from historical versions have been removed: `vercel.json` **does not exist** in the repository, and the project's actual framework is Next.js rather than Vite.

---

## Recommendations

VPN provider recommendations:

https://47.112.97.173:8000/register?aff=v17mHNYv

Backup routes:

https://43.129.78.33:8000/register?aff=v17mHNYv

https://74.82.196.10:8000/register?aff=v17mHNYv

New: [Android Daily Check-in Reminder](https://github.com/dujeongil-galaxy/android-daily-checkin-reminder)

Click [here](https://github.com/dujeongil-galaxy) to follow my other projects

## Friend links

- https://dujeongil-galaxy.github.io/12321-complaint-guide/
- https://github.com/dujeongil-galaxy/git-github-tutorial
- https://dujeongil-galaxy.github.io/tunnel-fire-escape-sim/
- https://dujeongil-galaxy.github.io/internet-addiction-camps/
- https://dujeongil-galaxy.github.io/parenting-switch-refund-debate/
- https://dujeongil-galaxy.github.io/tunnel-fire-escape/
- https://qpetlover.cn/QPetGamesWeb/
- https://github.com/dujeongil-galaxy/investment-formulas
- https://dujeongil-galaxy.github.io/jp-attacks/
- https://dujeongil-galaxy.github.io/crab-pain/
- https://dujeongil-galaxy.github.io/why-i-like-korea/
- https://dujeongil-galaxy.github.io/chengdu-metro-16-years/
- https://dujeongil-galaxy.github.io/etc-fee-comparison/
- https://dujeongil-galaxy.github.io/
- https://dujeongil-galaxy.github.io/dating-data-factcheck/
- https://dujeongil-galaxy.github.io/putian-hospital-list/
- https://github.com/dujeongil-galaxy/visa-mastercard-balance-ledger
- https://dujeongil-galaxy.github.io/phone-stolen-emergency-guide/

## ⚖️ Disclaimer

All data in this project comes from public judicial judgment documents, publicly available administrative penalty information from local labor supervision departments, public ESG reports of listed companies, and multi-party cross-verification by wage earners in the community. The data is for reference only for personal career choices and everyday consumption preferences, and does not constitute commercial exclusivity or absolute endorsement.

If you find any incorrect information or need a correction, feedback is welcome via GitHub Issues:

https://github.com/dujeongil-galaxy/shuangxiugou/issues/new

## License

MIT License © 2026 ZhiqingHeyi / dujeongil-galaxy

For consumption and career-choice reference only; the data is a community crowdsourced compilation; please view it rationally.


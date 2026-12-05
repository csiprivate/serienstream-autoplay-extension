'use strict';

const assert = require('assert');
const SS = require('../shared/defaults.js');

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test('isHostSupported matches default domains, subdomains, and custom domains safely', () => {
  assert.strictEqual(SS.isHostSupported('serienstream.to', []), true);
  assert.strictEqual(SS.isHostSupported('www.serienstream.to', []), true);
  assert.strictEqual(SS.isHostSupported('s.to', []), true);
  assert.strictEqual(SS.isHostSupported('aniworld.to', []), true);
  assert.strictEqual(SS.isHostSupported('sub.s.to', []), true);

  assert.strictEqual(SS.isHostSupported('evilserienstream.to', []), false);
  assert.strictEqual(SS.isHostSupported('google.com', []), false);
  assert.strictEqual(SS.isHostSupported('', []), false);

  assert.strictEqual(SS.isHostSupported('https://www.serien.sx/serie/abc', ['serien.sx']), true);
  assert.strictEqual(SS.isHostSupported('serien.sx', ['serien.sx']), true);
});

test('parseEpisodeUrl parses legacy, modern, anime, and non-episode URLs', () => {
  const legacy = SS.parseEpisodeUrl('https://serienstream.to/serie/stream/breaking-bad/staffel-2/episode-5');
  assert.deepStrictEqual(
    {
      format: legacy.format,
      kind: legacy.kind,
      slug: legacy.slug,
      season: legacy.season,
      episode: legacy.episode,
      prefix: legacy.prefix
    },
    {
      format: 'serienstream',
      kind: 'serie',
      slug: 'breaking-bad',
      season: 2,
      episode: 5,
      prefix: '/serie/stream/breaking-bad'
    }
  );

  const modern = SS.parseEpisodeUrl('https://s.to/serie/dark/staffel-1/episode-3/');
  assert.strictEqual(modern.format, 'serienstream');
  assert.strictEqual(modern.slug, 'dark');
  assert.strictEqual(modern.season, 1);
  assert.strictEqual(modern.episode, 3);
  assert.strictEqual(modern.prefix, '/serie/dark');

  const anime = SS.parseEpisodeUrl('https://aniworld.to/anime/stream/solo-leveling/staffel-1/episode-12');
  assert.strictEqual(anime.kind, 'anime');
  assert.strictEqual(anime.season, 1);
  assert.strictEqual(anime.episode, 12);

  assert.strictEqual(SS.parseEpisodeUrl('https://serienstream.to/serie/stream/dark'), null);
});

test('findNextEpisodeCandidate finds same-season next episode', () => {
  const current = 'https://serienstream.to/serie/stream/dark/staffel-1/episode-3';
  const anchors = [
    { href: '/serie/stream/dark/staffel-1/episode-1', text: '1' },
    { href: '/serie/stream/dark/staffel-1/episode-3', text: '3' },
    { href: '/serie/stream/dark/staffel-1/episode-4', text: '4' },
    { href: '/serie/stream/dark/staffel-2', text: 'Staffel 2' }
  ];
  const res = SS.findNextEpisodeCandidate(current, anchors);
  assert.ok(res);
  assert.strictEqual(res.url, 'https://serienstream.to/serie/stream/dark/staffel-1/episode-4');
  assert.strictEqual(res.season, 1);
  assert.strictEqual(res.episode, 4);
  assert.strictEqual(res.needsVerify, false);
  assert.strictEqual(res.isSeasonRollover, false);
});

test('findNextEpisodeCandidate rolls over to next season when last episode of season', () => {
  const current = 'https://serienstream.to/serie/stream/dark/staffel-1/episode-10';
  const anchors = [
    { href: '/serie/stream/dark/staffel-1/episode-9', text: '9' },
    { href: '/serie/stream/dark/staffel-1/episode-10', text: '10' },
    { href: '/serie/stream/dark/staffel-2/episode-1', text: '1' }
  ];
  const res = SS.findNextEpisodeCandidate(current, anchors);
  assert.ok(res);
  assert.strictEqual(res.url, 'https://serienstream.to/serie/stream/dark/staffel-2/episode-1');
  assert.strictEqual(res.season, 2);
  assert.strictEqual(res.episode, 1);
  assert.strictEqual(res.isSeasonRollover, true);
  assert.strictEqual(res.needsVerify, false);
});

test('findNextEpisodeCandidate constructs season rollover requiring verification when only season link exists', () => {
  const current = 'https://serienstream.to/serie/stream/dark/staffel-1/episode-10';
  const anchors = [
    { href: '/serie/stream/dark/staffel-1/episode-10', text: '10' },
    { href: '/serie/stream/dark/staffel-2', text: 'Staffel 2' }
  ];
  const res = SS.findNextEpisodeCandidate(current, anchors);
  assert.ok(res);
  assert.strictEqual(res.url, 'https://serienstream.to/serie/stream/dark/staffel-2/episode-1');
  assert.strictEqual(res.needsVerify, true);
  assert.strictEqual(res.isSeasonRollover, true);
});

test('findNextEpisodeCandidate handles explicit next links, URL fallback, and end of series', () => {
  const explicit = SS.findNextEpisodeCandidate('https://custom.example/watch/ep-2', [
    { href: '/watch/ep-3', text: 'Nächste Folge', rel: '', className: '' }
  ]);
  assert.strictEqual(explicit.url, 'https://custom.example/watch/ep-3');
  assert.strictEqual(explicit.needsVerify, false);

  const fallback = SS.findNextEpisodeCandidate(
    'https://serienstream.to/serie/stream/dark/staffel-1/episode-2',
    [{ href: '/home', text: 'Home' }]
  );
  assert.strictEqual(fallback.url, 'https://serienstream.to/serie/stream/dark/staffel-1/episode-3');
  assert.strictEqual(fallback.needsVerify, true);

  // When episode list is present in DOM and current episode is the last one with no next season
  const endOfSeries = SS.findNextEpisodeCandidate(
    'https://serienstream.to/serie/stream/dark/staffel-3/episode-8',
    [
      { href: '/serie/stream/dark/staffel-3/episode-7', text: '7' },
      { href: '/serie/stream/dark/staffel-3/episode-8', text: '8' }
    ]
  );
  assert.strictEqual(endOfSeries, null);
});

test('shouldTriggerAutoNext ignores short clips and respects outro offset & safety cap', () => {
  // Short ad/intro clip (<45s)
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 25,
      duration: 25,
      ended: true,
      outroSkipSeconds: 0,
      hasPlayedEnough: true
    }),
    false
  );

  // Ended full episode
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 1300,
      duration: 1300,
      ended: true,
      outroSkipSeconds: 0,
      hasPlayedEnough: true
    }),
    true
  );

  // Outro offset reached after playing enough
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 1275,
      duration: 1300,
      ended: false,
      outroSkipSeconds: 30,
      hasPlayedEnough: true
    }),
    true
  );

  // Not played enough yet
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 1275,
      duration: 1300,
      ended: false,
      outroSkipSeconds: 30,
      hasPlayedEnough: false
    }),
    false
  );

  // Huge outro offset capped below 40% of duration (for 100s clip, cap is 40s, so at t=50s it must NOT trigger)
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 50,
      duration: 100,
      ended: false,
      outroSkipSeconds: 80,
      hasPlayedEnough: true
    }),
    false
  );

  // Stops 1.0s before duration without firing ended -> triggers with 1.5s tolerance
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 1299,
      duration: 1300,
      ended: false,
      outroSkipSeconds: 0,
      hasPlayedEnough: true
    }),
    true
  );

  // At 5s before duration with outroSkipSeconds: 0 -> does NOT trigger early
  assert.strictEqual(
    SS.shouldTriggerAutoNext({
      currentTime: 1295,
      duration: 1300,
      ended: false,
      outroSkipSeconds: 0,
      hasPlayedEnough: true
    }),
    false
  );
});

test('DEFAULT_SETTINGS enables autoPiP by default', () => {
  assert.strictEqual(SS.DEFAULT_SETTINGS.autoPiP, true);
});

test('selectBestHosterCandidate honors language, hoster, and VOE/Vidoza fallback priority', () => {
  const candidates = [
    { url: 'https://serienstream.to/redirect/1', hoster: 'streamtape', lang: 'en' },
    { url: 'https://serienstream.to/redirect/2', hoster: 'vidoza', lang: 'de' },
    { url: 'https://serienstream.to/redirect/3', hoster: 'voe', lang: 'de' },
    { url: 'https://serienstream.to/redirect/4', hoster: 'voe', lang: 'en' }
  ];

  // Exact language + hoster match
  assert.strictEqual(
    SS.selectBestHosterCandidate(candidates, { preferredLanguage: 'en', preferredHoster: 'streamtape' }).url,
    'https://serienstream.to/redirect/1'
  );

  // Preferred language only -> prioritizes VOE over Vidoza
  assert.strictEqual(
    SS.selectBestHosterCandidate(candidates, { preferredLanguage: 'de', preferredHoster: 'auto' }).url,
    'https://serienstream.to/redirect/3'
  );

  // Preferred hoster only -> picks matching hoster
  assert.strictEqual(
    SS.selectBestHosterCandidate(candidates, { preferredLanguage: 'auto', preferredHoster: 'vidoza' }).url,
    'https://serienstream.to/redirect/2'
  );

  // Auto / auto -> prioritizes VOE (first VOE in list)
  assert.strictEqual(
    SS.selectBestHosterCandidate(candidates, { preferredLanguage: 'auto', preferredHoster: 'auto' }).url,
    'https://serienstream.to/redirect/3'
  );

  // Empty or invalid candidates -> returns null
  assert.strictEqual(SS.selectBestHosterCandidate([], {}), null);
  assert.strictEqual(SS.selectBestHosterCandidate([{ url: '', hoster: 'voe' }], {}), null);
});

test('cleanSeriesTitleForSearch strips Staffel, Folge, Stream suffixes and years', () => {
  assert.strictEqual(
    SS.cleanSeriesTitleForSearch('Breaking Bad Staffel 1 Folge 2 Stream'),
    'Breaking Bad'
  );
  assert.strictEqual(
    SS.cleanSeriesTitleForSearch('Haus des Geldes (2017) - SerienStream'),
    'Haus des Geldes'
  );
  assert.strictEqual(
    SS.cleanSeriesTitleForSearch('Dark S02E04 online schauen | S.to'),
    'Dark'
  );
});

test('normalizeIntroDbSegments parses sec/ms fields, no_intro, and ignores invalid segments', () => {
  const parsed = SS.normalizeIntroDbSegments({
    intro: { start_sec: 314.5, end_sec: 331 },
    recap: { start_ms: 10000, end_ms: 45000 },
    outro: { start_sec: 2843, end_sec: 2901 },
    no_intro: false
  });
  assert.deepStrictEqual(parsed, {
    intro: { start: 314.5, end: 331 },
    recap: { start: 10, end: 45 },
    outro: { start: 2843, end: 2901 },
    noIntro: false
  });

  const noIntro = SS.normalizeIntroDbSegments({
    intro: null,
    recap: null,
    outro: null,
    no_intro: true
  });
  assert.deepStrictEqual(noIntro, {
    intro: null,
    recap: null,
    outro: null,
    noIntro: true
  });

  // Short/invalid segment (<= 2s) and all nulls -> returns null
  assert.strictEqual(
    SS.normalizeIntroDbSegments({ intro: { start_sec: 10, end_sec: 11 }, no_intro: false }),
    null
  );
  assert.strictEqual(SS.normalizeIntroDbSegments(null), null);
});

test('evaluateSegmentSkip handles cold-open intros, recaps, skippedKeys, and outro safety', () => {
  const segments = {
    recap: { start: 5, end: 35 },
    intro: { start: 314.5, end: 331 },
    outro: { start: 2843, end: 2901 },
    noIntro: false
  };

  // Recap skipped
  assert.deepStrictEqual(
    SS.evaluateSegmentSkip({
      currentTime: 6,
      duration: 2910,
      segments,
      skippedKeys: [],
      skipIntroRecap: true,
      autoNext: true,
      hasPlayedEnough: false
    }),
    { action: 'seek', kind: 'recap', from: 6, to: 35 }
  );

  // Intro after cold open
  assert.deepStrictEqual(
    SS.evaluateSegmentSkip({
      currentTime: 315,
      duration: 2910,
      segments,
      skippedKeys: ['recap'],
      skipIntroRecap: true,
      autoNext: true,
      hasPlayedEnough: true
    }),
    { action: 'seek', kind: 'intro', from: 315, to: 331 }
  );

  // Already skipped -> does not re-skip
  assert.strictEqual(
    SS.evaluateSegmentSkip({
      currentTime: 315,
      duration: 2910,
      segments,
      skippedKeys: ['recap', 'intro'],
      skipIntroRecap: true,
      autoNext: true,
      hasPlayedEnough: true
    }),
    null
  );

  // Outro triggers next when hasPlayedEnough is true
  assert.deepStrictEqual(
    SS.evaluateSegmentSkip({
      currentTime: 2845,
      duration: 2910,
      segments,
      skippedKeys: ['recap', 'intro'],
      skipIntroRecap: true,
      autoNext: true,
      hasPlayedEnough: true
    }),
    { action: 'next', kind: 'outro' }
  );

  // Refuses premature outro if outro.start < 60% of duration
  assert.strictEqual(
    SS.evaluateSegmentSkip({
      currentTime: 500,
      duration: 2910,
      segments: { outro: { start: 400, end: 450 } },
      skippedKeys: [],
      skipIntroRecap: true,
      autoNext: true,
      hasPlayedEnough: true
    }),
    null
  );
});

test('shouldShowIntroPill hides pill after intro, on noIntro, after 20s fallback, or when dismissed', () => {
  const segs = { intro: { start: 60, end: 120 }, recap: null, outro: null, noIntro: false };

  // Before intro -> hidden
  assert.strictEqual(
    SS.shouldShowIntroPill({ currentTime: 30, duration: 1500, segments: segs, skippedKeys: [], dismissed: false }),
    false
  );
  // Inside unskipped intro -> visible
  assert.strictEqual(
    SS.shouldShowIntroPill({ currentTime: 75, duration: 1500, segments: segs, skippedKeys: [], dismissed: false }),
    true
  );
  // Inside intro but already skipped -> hidden
  assert.strictEqual(
    SS.shouldShowIntroPill({ currentTime: 75, duration: 1500, segments: segs, skippedKeys: ['intro'], dismissed: false }),
    false
  );
  // Past intro.end -> hidden!
  assert.strictEqual(
    SS.shouldShowIntroPill({ currentTime: 130, duration: 1500, segments: segs, skippedKeys: [], dismissed: false }),
    false
  );
  // Explicit noIntro -> hidden
  assert.strictEqual(
    SS.shouldShowIntroPill({
      currentTime: 15,
      duration: 1500,
      segments: { intro: null, recap: null, outro: null, noIntro: true },
      skippedKeys: [],
      dismissed: false
    }),
    false
  );

  // Fallback without IntroDB: visible early, auto-hides after 20s shown or past window
  assert.strictEqual(
    SS.shouldShowIntroPill({
      currentTime: 25,
      duration: 1500,
      segments: null,
      skippedKeys: [],
      dismissed: false,
      stepSeconds: 85,
      pillShownSeconds: 5
    }),
    true
  );
  assert.strictEqual(
    SS.shouldShowIntroPill({
      currentTime: 25,
      duration: 1500,
      segments: null,
      skippedKeys: [],
      dismissed: false,
      stepSeconds: 85,
      pillShownSeconds: 21
    }),
    false
  );
  assert.strictEqual(
    SS.shouldShowIntroPill({
      currentTime: 120,
      duration: 1500,
      segments: null,
      skippedKeys: [],
      dismissed: false,
      stepSeconds: 85,
      pillShownSeconds: 5
    }),
    false
  );
  // Dismissed -> hidden
  assert.strictEqual(
    SS.shouldShowIntroPill({
      currentTime: 75,
      duration: 1500,
      segments: segs,
      skippedKeys: [],
      dismissed: true
    }),
    false
  );
});

test('formatTimeMMSS formats seconds cleanly', () => {
  assert.strictEqual(SS.formatTimeMMSS(314.5), '05:14');
  assert.strictEqual(SS.formatTimeMMSS(65), '01:05');
  assert.strictEqual(SS.formatTimeMMSS(-1), '');
});

test('getPiPBingeMode selects document-pip when supported and popup-window fallback otherwise', () => {
  assert.strictEqual(SS.getPiPBingeMode({ hasDocumentPiP: true }), 'document-pip');
  assert.strictEqual(SS.getPiPBingeMode({ hasDocumentPiP: false }), 'popup-window');
  assert.strictEqual(SS.getPiPBingeMode(null), 'popup-window');
});

test('package.json, manifest.json, and manifest.firefox.json maintain version parity and Firefox MV3 schema', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const firefoxManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.firefox.json'), 'utf8'));

  assert.strictEqual(pkg.version, chromeManifest.version);
  assert.strictEqual(pkg.version, firefoxManifest.version);

  // Chrome manifest stays clean of Firefox-only keys
  assert.strictEqual(chromeManifest.browser_specific_settings, undefined);
  assert.strictEqual(chromeManifest.background.service_worker, 'background.js');
  assert.strictEqual(chromeManifest.background.scripts, undefined);

  // Firefox MV3 manifest includes background scripts in dependency order + AMO gecko metadata
  assert.ok(Array.isArray(firefoxManifest.background.scripts));
  const defaultsIdx = firefoxManifest.background.scripts.indexOf('shared/defaults.js');
  const bgIdx = firefoxManifest.background.scripts.indexOf('background.js');
  assert.ok(defaultsIdx !== -1 && bgIdx > defaultsIdx);

  const gecko = firefoxManifest.browser_specific_settings && firefoxManifest.browser_specific_settings.gecko;
  assert.ok(gecko && typeof gecko.id === 'string' && gecko.id.includes('@'));
  assert.ok(gecko.strict_min_version);
  assert.ok(
    gecko.data_collection_permissions &&
      Array.isArray(gecko.data_collection_permissions.required) &&
      gecko.data_collection_permissions.required.includes('none')
  );
});

test('background.js guards importScripts for Firefox event-page compatibility', () => {
  const fs = require('fs');
  const path = require('path');
  const bgSource = fs.readFileSync(path.resolve(__dirname, '..', 'background.js'), 'utf8');
  assert.ok(bgSource.includes("typeof importScripts === 'function'"));
});

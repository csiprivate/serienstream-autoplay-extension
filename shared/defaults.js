(function (root) {
  'use strict';

  const DEFAULT_DOMAINS = ['serienstream.to', 's.to', 'aniworld.to'];

  const DEFAULT_SETTINGS = {
    enabled: true,
    autoNext: true,
    autoPlay: true,
    autoPiP: true,
    theaterMode: false,
    countdownSeconds: 3,
    outroSkipSeconds: 0,
    skipIntroButtons: true,
    showIntroSkipButton: true,
    introSkipStepSeconds: 85,
    autoSkipIntroSeconds: 0,
    confirmStillWatching: true,
    preferredHoster: 'auto',
    preferredLanguage: 'auto',
    bingeLimit: 0,
    customDomains: []
  };

  function normalizeDomain(input) {
    if (typeof input !== 'string') return '';
    let value = input.trim().toLowerCase();
    if (!value) return '';
    value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    value = value.split(/[/?#]/)[0];
    value = value.split(':')[0];
    value = value.replace(/^www\./, '');
    value = value.replace(/\.+$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) {
      return '';
    }
    return value;
  }

  function isHostSupported(hostname, customDomains) {
    const cleanHost = normalizeDomain(hostname);
    if (!cleanHost) return false;

    const extras = Array.isArray(customDomains)
      ? customDomains.map(normalizeDomain).filter(Boolean)
      : [];
    const allowed = new Set([...DEFAULT_DOMAINS, ...extras]);

    for (const domain of allowed) {
      if (cleanHost === domain || cleanHost.endsWith('.' + domain)) {
        return true;
      }
    }
    return false;
  }

  function parseEpisodeUrl(urlString) {
    if (typeof urlString !== 'string' || !urlString) return null;

    let url;
    try {
      url = new URL(urlString, 'https://serienstream.to');
    } catch {
      return null;
    }

    const path = url.pathname;
    const sToMatch = path.match(
      /^\/(serie|anime)(?:\/(stream))?\/([^/]+)\/staffel-(\d+)\/episode-(\d+)\/?$/i
    );
    if (sToMatch) {
      const kind = sToMatch[1].toLowerCase();
      const hasStreamSegment = Boolean(sToMatch[2]);
      const slug = sToMatch[3];
      const season = parseInt(sToMatch[4], 10);
      const episode = parseInt(sToMatch[5], 10);
      const prefix = hasStreamSegment ? `/${kind}/stream/${slug}` : `/${kind}/${slug}`;
      return {
        format: 'serienstream',
        kind,
        slug,
        season,
        episode,
        prefix,
        origin: url.origin,
        pathname: path
      };
    }

    const genericMatch = path.match(/^(.*\/)(episode|ep|folge)-(\d+)(\/?)$/i);
    if (genericMatch) {
      return {
        format: 'generic',
        kind: 'serie',
        slug: '',
        season: null,
        episode: parseInt(genericMatch[3], 10),
        baseBeforeNum: genericMatch[1] + genericMatch[2] + '-',
        trailingSlash: genericMatch[4] || '',
        origin: url.origin,
        pathname: path
      };
    }

    return null;
  }

  function buildEpisodeUrl(parsed, season, episode) {
    if (!parsed) return null;
    if (parsed.format === 'serienstream') {
      return `${parsed.origin}${parsed.prefix}/staffel-${season}/episode-${episode}`;
    }
    if (parsed.format === 'generic') {
      return `${parsed.origin}${parsed.baseBeforeNum}${episode}${parsed.trailingSlash}`;
    }
    return null;
  }

  function findNextEpisodeCandidate(currentUrl, anchorItems) {
    const current = parseEpisodeUrl(currentUrl);
    const items = Array.isArray(anchorItems) ? anchorItems : [];

    const normalizedAnchors = items
      .map((item) => {
        if (typeof item === 'string') {
          return { href: item, text: '', rel: '', className: '' };
        }
        if (item && typeof item.href === 'string') {
          return {
            href: item.href,
            text: String(item.text || '').trim(),
            rel: String(item.rel || '').trim(),
            className: String(item.className || '').trim()
          };
        }
        return null;
      })
      .filter((a) => a && a.href && !a.href.startsWith('javascript:') && !a.href.startsWith('#'));

    let resolvedBaseOrigin = 'https://serienstream.to';
    try {
      resolvedBaseOrigin = new URL(currentUrl).origin;
    } catch {}

    if (current && current.format === 'serienstream') {
      let sameSeasonHigherExists = false;
      let nextSeasonLink = null;
      let explicitSeason1Next = null;

      for (const anchor of normalizedAnchors) {
        let absHref;
        try {
          absHref = new URL(anchor.href, resolvedBaseOrigin).href;
        } catch {
          continue;
        }
        const parsed = parseEpisodeUrl(absHref);
        if (parsed && parsed.format === 'serienstream' && parsed.slug.toLowerCase() === current.slug.toLowerCase()) {
          if (parsed.season === current.season) {
            if (parsed.episode === current.episode + 1) {
              return {
                url: absHref,
                season: parsed.season,
                episode: parsed.episode,
                needsVerify: false,
                isSeasonRollover: false,
                source: 'dom-episode'
              };
            }
            if (parsed.episode > current.episode) {
              sameSeasonHigherExists = true;
            }
          } else if (parsed.season === current.season + 1 && parsed.episode === 1) {
            explicitSeason1Next = {
              url: absHref,
              season: parsed.season,
              episode: 1,
              needsVerify: false,
              isSeasonRollover: true,
              source: 'dom-next-season-episode'
            };
          }
          continue;
        }

        try {
          const u = new URL(absHref);
          const seasonOnlyMatch = u.pathname.match(
            /^\/(serie|anime)(?:\/stream)?\/([^/]+)\/staffel-(\d+)\/?$/i
          );
          if (
            seasonOnlyMatch &&
            seasonOnlyMatch[2].toLowerCase() === current.slug.toLowerCase() &&
            parseInt(seasonOnlyMatch[3], 10) === current.season + 1
          ) {
            nextSeasonLink = buildEpisodeUrl(current, current.season + 1, 1);
          }
        } catch {}
      }

      if (explicitSeason1Next && !sameSeasonHigherExists) {
        return explicitSeason1Next;
      }

      if (nextSeasonLink && !sameSeasonHigherExists) {
        return {
          url: nextSeasonLink,
          season: current.season + 1,
          episode: 1,
          needsVerify: true,
          isSeasonRollover: true,
          source: 'dom-season-rollover'
        };
      }
    }

    const nextTextRe = /^(nächste\s*(folge|episode)|next\s*(episode|ep)?|weiter)$/i;
    for (const anchor of normalizedAnchors) {
      const relNext = /\bnext\b/i.test(anchor.rel);
      const classNext = /\b(next-episode|nextEpisode|btn-next)\b/i.test(anchor.className);
      const textNext = nextTextRe.test(anchor.text);
      if (relNext || classNext || textNext) {
        try {
          const absHref = new URL(anchor.href, resolvedBaseOrigin).href;
          if (absHref !== currentUrl) {
            const parsed = parseEpisodeUrl(absHref);
            return {
              url: absHref,
              season: parsed ? parsed.season : null,
              episode: parsed ? parsed.episode : null,
              needsVerify: false,
              isSeasonRollover: Boolean(
                parsed && current && parsed.season && current.season && parsed.season > current.season
              ),
              source: 'dom-explicit-next'
            };
          }
        } catch {}
      }
    }

    if (current) {
      const hasAnySameSlugEpisodeLinks =
        current.format === 'serienstream' &&
        normalizedAnchors.some((anchor) => {
          try {
            const p = parseEpisodeUrl(new URL(anchor.href, resolvedBaseOrigin).href);
            return p && p.format === 'serienstream' && p.slug.toLowerCase() === current.slug.toLowerCase();
          } catch {
            return false;
          }
        });

      if (!hasAnySameSlugEpisodeLinks) {
        const nextEp = current.episode + 1;
        const fallbackUrl = buildEpisodeUrl(current, current.season, nextEp);
        if (fallbackUrl) {
          return {
            url: fallbackUrl,
            season: current.season,
            episode: nextEp,
            needsVerify: true,
            isSeasonRollover: false,
            source: 'url-fallback'
          };
        }
      }
    }

    return null;
  }

  function shouldTriggerAutoNext({ currentTime, duration, ended, outroSkipSeconds, hasPlayedEnough }) {
    if (!Number.isFinite(duration) || duration < 45) {
      return false;
    }
    if (ended) {
      return true;
    }
    if (!hasPlayedEnough || !Number.isFinite(currentTime) || currentTime < 15) {
      return false;
    }
    const rawOutro = Number.isFinite(outroSkipSeconds) ? Math.max(0, outroSkipSeconds) : 0;
    // Cap outro offset below 40% of duration; 1.5s floor handles players that stop just shy of duration without firing 'ended'.
    const effectiveOutro = Math.max(1.5, Math.min(rawOutro, duration * 0.4));
    return duration - currentTime <= effectiveOutro;
  }

  function formatEpisodeLabel(season, episode) {
    if (Number.isFinite(season) && Number.isFinite(episode)) {
      return `Season ${season} • Episode ${episode}`;
    }
    if (Number.isFinite(episode)) {
      return `Episode ${episode}`;
    }
    return 'Next Episode';
  }

  const HOSTER_PRIORITY_RANK = {
    voe: 0,
    vidoza: 1,
    vidmoly: 2,
    filemoon: 3,
    streamtape: 4,
    doodstream: 5
  };

  function getHosterRank(hoster) {
    if (!hoster) return 99;
    const key = String(hoster).toLowerCase();
    return Object.prototype.hasOwnProperty.call(HOSTER_PRIORITY_RANK, key)
      ? HOSTER_PRIORITY_RANK[key]
      : 99;
  }

  function selectBestHosterCandidate(candidates, prefs) {
    const list = Array.isArray(candidates)
      ? candidates.filter((c) => c && typeof c.url === 'string' && c.url.trim() !== '')
      : [];
    if (list.length === 0) return null;

    const p = prefs || {};
    const prefLang =
      p.preferredLanguage && p.preferredLanguage !== 'auto'
        ? String(p.preferredLanguage).toLowerCase()
        : '';
    const prefHoster =
      p.preferredHoster && p.preferredHoster !== 'auto'
        ? String(p.preferredHoster).toLowerCase()
        : '';

    const normalized = list.map((item, index) => ({
      item,
      index,
      hoster: item.hoster ? String(item.hoster).toLowerCase() : '',
      lang: item.lang ? String(item.lang).toLowerCase() : ''
    }));

    if (prefLang && prefHoster) {
      const exact = normalized.find(
        (c) => c.lang === prefLang && c.hoster === prefHoster
      );
      if (exact) return exact.item;
    }

    if (prefLang) {
      const langMatches = normalized.filter((c) => c.lang === prefLang);
      if (langMatches.length > 0) {
        if (prefHoster) {
          const hosterInLang = langMatches.find((c) => c.hoster === prefHoster);
          if (hosterInLang) return hosterInLang.item;
        }
        langMatches.sort((a, b) => {
          const rankDiff = getHosterRank(a.hoster) - getHosterRank(b.hoster);
          return rankDiff !== 0 ? rankDiff : a.index - b.index;
        });
        return langMatches[0].item;
      }
    }

    if (prefHoster) {
      const hosterMatch = normalized.find((c) => c.hoster === prefHoster);
      if (hosterMatch) return hosterMatch.item;
    }

    normalized.sort((a, b) => {
      const rankDiff = getHosterRank(a.hoster) - getHosterRank(b.hoster);
      return rankDiff !== 0 ? rankDiff : a.index - b.index;
    });
    return normalized[0].item;
  }

  function cleanSeriesTitleForSearch(title) {
    if (typeof title !== 'string') return '';
    let s = title.replace(/\s+/g, ' ').trim();
    if (!s) return '';

    s = s.replace(/\b(serienstream|s\.to|aniworld)\b/gi, ' ');
    s = s.replace(/\b(stream|online\s*schauen|kostenlos|ganze\s*folgen?)\b/gi, ' ');
    s = s.replace(/\b(staffel|season)\s*\d+(\s*(episode|folge)\s*\d+)?\b/gi, ' ');
    s = s.replace(/\b(episode|folge)\s*\d+\b/gi, ' ');
    s = s.replace(/\bS\d{1,2}\s*E\d{1,3}\b/gi, ' ');
    s = s.replace(/\(\s*(19|20)\d{2}\s*\)/g, ' ');
    s = s.replace(/\s+/g, ' ').replace(/^[\s\-–|:•]+|[\s\-–|:•]+$/g, '').trim();
    return s;
  }

  function parseSegmentBounds(seg) {
    if (!seg || typeof seg !== 'object') return null;
    const start = Number.isFinite(seg.start_sec)
      ? seg.start_sec
      : Number.isFinite(seg.start_ms)
        ? seg.start_ms / 1000
        : NaN;
    const end = Number.isFinite(seg.end_sec)
      ? seg.end_sec
      : Number.isFinite(seg.end_ms)
        ? seg.end_ms / 1000
        : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start + 2) {
      return null;
    }
    return { start, end };
  }

  function normalizeIntroDbSegments(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const intro = parseSegmentBounds(raw.intro);
    const recap = parseSegmentBounds(raw.recap);
    const outro = parseSegmentBounds(raw.outro);
    const noIntro = Boolean(raw.no_intro);
    if (!intro && !recap && !outro && !noIntro) {
      return null;
    }
    return { intro, recap, outro, noIntro };
  }

  function evaluateSegmentSkip({
    currentTime,
    duration,
    segments,
    skippedKeys,
    skipIntroRecap,
    autoNext,
    hasPlayedEnough
  }) {
    if (!segments || !Number.isFinite(currentTime) || !Number.isFinite(duration) || duration < 45) {
      return null;
    }
    const skipped = new Set(Array.isArray(skippedKeys) ? skippedKeys : []);

    if (skipIntroRecap) {
      for (const kind of ['recap', 'intro']) {
        const seg = segments[kind];
        if (!seg || skipped.has(kind)) continue;
        if (seg.end <= seg.start + 2 || seg.end >= duration - 5) continue;
        if (currentTime >= Math.max(0, seg.start - 0.5) && currentTime < seg.end - 2) {
          return { action: 'seek', kind, from: currentTime, to: seg.end };
        }
      }
    }

    if (autoNext && hasPlayedEnough && segments.outro) {
      const outro = segments.outro;
      if (
        Number.isFinite(outro.start) &&
        outro.start >= duration * 0.6 &&
        outro.start < duration &&
        currentTime >= outro.start
      ) {
        return { action: 'next', kind: 'outro' };
      }
    }

    return null;
  }

  function shouldShowIntroPill({
    currentTime,
    duration,
    segments,
    skippedKeys,
    dismissed,
    stepSeconds,
    pillShownSeconds
  }) {
    if (dismissed || !Number.isFinite(currentTime) || !Number.isFinite(duration) || duration < 120) {
      return false;
    }
    const skipped = new Set(Array.isArray(skippedKeys) ? skippedKeys : []);

    if (segments) {
      if (segments.noIntro) {
        return false;
      }
      if (segments.intro || segments.recap) {
        const intro = segments.intro;
        const recap = segments.recap;
        const inIntro = Boolean(
          intro &&
            !skipped.has('intro') &&
            currentTime >= Math.max(0, intro.start - 1) &&
            currentTime < intro.end - 1
        );
        const inRecap = Boolean(
          recap &&
            !skipped.has('recap') &&
            currentTime >= Math.max(0, recap.start - 1) &&
            currentTime < recap.end - 1
        );
        return inIntro || inRecap;
      }
    }

    const maxWindow = Math.min(110, Math.max(45, (Number(stepSeconds) || 85) + 10));
    const shownSec = Number.isFinite(pillShownSeconds) ? pillShownSeconds : 0;
    return currentTime >= 2 && currentTime <= maxWindow && shownSec < 20;
  }

  function formatTimeMMSS(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function getPiPBingeMode(capabilities) {
    return capabilities && capabilities.hasDocumentPiP ? 'document-pip' : 'popup-window';
  }

  const api = {
    DEFAULT_DOMAINS,
    DEFAULT_SETTINGS,
    normalizeDomain,
    isHostSupported,
    parseEpisodeUrl,
    buildEpisodeUrl,
    findNextEpisodeCandidate,
    shouldTriggerAutoNext,
    formatEpisodeLabel,
    selectBestHosterCandidate,
    cleanSeriesTitleForSearch,
    normalizeIntroDbSegments,
    evaluateSegmentSkip,
    shouldShowIntroPill,
    formatTimeMMSS,
    getPiPBingeMode
  };

  root.SSAutoplay = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);

(function () {
  'use strict';

  if (window !== window.top) return;

  const SS = globalThis.SSAutoplay;
  if (!SS) return;

  let settings = { ...SS.DEFAULT_SETTINGS };
  let currentEpisodeInfo = null;
  let hosterAutoSelected = false;
  let languageAutoSelected = false;
  let verifiedUrlCache = new Map();
  let theaterExitHost = null;
  let theaterStyleEl = null;
  let toastHost = null;
  let rescanTimer = null;
  let lastClickTimestamp = 0;

  let pipWindow = null;
  let pipIframe = null;
  let pipTitleEl = null;
  let pipLoadingEl = null;
  let pipLoadingSafetyTimer = null;
  let pipNavigatedEpisodes = 0;
  let pipLauncherHost = null;
  let pipBlankedIframe = null;
  let pipBlankedIframeOriginalSrc = '';
  let isNavigatingNext = false;

  const HOSTER_KEYWORDS = ['voe', 'vidoza', 'vidmoly', 'streamtape', 'doodstream', 'filemoon'];
  const hasDocumentPiP = 'documentPictureInPicture' in window;
  const pipMode = SS.getPiPBingeMode({ hasDocumentPiP });

  function sendMsg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            resolve(null);
          } else {
            resolve(resp || null);
          }
        });
      } catch {
        resolve(null);
      }
    });
  }

  function isElementVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isInsideCaptchaOrAd(el) {
    if (!el) return true;
    return Boolean(
      el.closest(
        '[class*="captcha" i], [id*="captcha" i], [class*="turnstile" i], [id*="turnstile" i], [class*="recaptcha" i], [class*="hcaptcha" i]'
      )
    );
  }

  function extractSeriesTitleFromDoc(doc, parsed) {
    const selectors = [
      '.hostSeriesTitle',
      '.series-title h1',
      '.seriesTitle',
      'h1 span',
      'h1'
    ];
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      if (el && el.textContent) {
        const cleaned = SS.cleanSeriesTitleForSearch(el.textContent.trim().replace(/\s+/g, ' '));
        if (cleaned && cleaned.length < 120) {
          return cleaned;
        }
      }
    }
    const ogTitle = doc.querySelector('meta[property="og:title"]');
    if (ogTitle && ogTitle.content) {
      const cleaned = SS.cleanSeriesTitleForSearch(ogTitle.content.split('|')[0].split('–')[0].trim());
      if (cleaned) return cleaned;
    }
    if (parsed && parsed.slug) {
      return parsed.slug
        .split('-')
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
        .join(' ');
    }
    return SS.cleanSeriesTitleForSearch((doc.title || '').split('|')[0].trim()) || 'Serie';
  }

  function extractImdbIdFromDoc(doc) {
    const imdbLinks = doc.querySelectorAll('a[href*="imdb.com/title/tt"]');
    for (const link of imdbLinks) {
      const href = link.getAttribute('href') || '';
      const match = href.match(/imdb\.com\/title\/(tt\d{6,10})/i);
      if (match) {
        return match[1];
      }
    }
    return null;
  }

  async function verifyCandidateUrl(url) {
    if (verifiedUrlCache.has(url)) {
      return verifiedUrlCache.get(url);
    }
    try {
      const res = await fetch(url, { credentials: 'same-origin', redirect: 'follow' });
      if (!res.ok) {
        verifiedUrlCache.set(url, false);
        return false;
      }
      const targetParsed = SS.parseEpisodeUrl(url);
      const finalParsed = SS.parseEpisodeUrl(res.url);
      if (targetParsed && targetParsed.format === 'serienstream') {
        if (
          !finalParsed ||
          finalParsed.season !== targetParsed.season ||
          finalParsed.episode !== targetParsed.episode
        ) {
          verifiedUrlCache.set(url, false);
          return false;
        }
      }
      const html = await res.text();
      const looksMissing =
        /<title>[^<]*(404|nicht gefunden|not found)/i.test(html) ||
        /folge\s*(wurde\s*)?nicht\s*gefunden/i.test(html);
      const valid = !looksMissing;
      verifiedUrlCache.set(url, valid);
      return valid;
    } catch {
      verifiedUrlCache.set(url, false);
      return false;
    }
  }

  async function extractEpisodeInfoFromDocument(doc, pageUrl) {
    const parsed = SS.parseEpisodeUrl(pageUrl);
    const anchors = Array.from(doc.querySelectorAll('a[href]')).map((a) => ({
      href: a.getAttribute('href') || '',
      text: (a.textContent || '').trim(),
      rel: a.getAttribute('rel') || '',
      className: a.className || ''
    }));

    let candidate = SS.findNextEpisodeCandidate(pageUrl, anchors);
    if (candidate && candidate.needsVerify) {
      const ok = await verifyCandidateUrl(candidate.url);
      if (!ok) {
        candidate = null;
      }
    }

    return {
      seriesTitle: extractSeriesTitleFromDoc(doc, parsed),
      slug: parsed ? parsed.slug : '',
      imdbId: extractImdbIdFromDoc(doc),
      season: parsed ? parsed.season : null,
      episode: parsed ? parsed.episode : null,
      nextEpisodeUrl: candidate ? candidate.url : null,
      nextSeason: candidate ? candidate.season : null,
      nextEpisode: candidate ? candidate.episode : null,
      nextLabel: candidate
        ? SS.formatEpisodeLabel(candidate.season, candidate.episode)
        : null,
      isSeasonRollover: candidate ? Boolean(candidate.isSeasonRollover) : false,
      source: candidate ? candidate.source : null
    };
  }

  let lastReportedEpisodeKey = '';

  function buildEpisodeInfoKey(info) {
    if (!info) return '';
    return [
      info.seriesTitle,
      info.slug,
      info.imdbId || '',
      info.season,
      info.episode,
      info.nextEpisodeUrl || ''
    ].join('|');
  }

  async function scanAndReportEpisode() {
    // While Document PiP is open, the background tab still holds the initial episode's DOM.
    // Do not overwrite currentEpisodeInfo with stale links from the background DOM.
    if (pipWindow && !pipWindow.closed) {
      return;
    }
    const info = await extractEpisodeInfoFromDocument(document, window.location.href);
    currentEpisodeInfo = info;
    const key = buildEpisodeInfoKey(info);
    if (key !== lastReportedEpisodeKey) {
      lastReportedEpisodeKey = key;
      await sendMsg({ type: 'EPISODE_INFO_UPDATE', episodeInfo: info });
    }
    updatePipLauncherButton();
  }

  function detectLanguageCode(el) {
    if (!el) return '';
    const text = (
      (el.getAttribute('title') || '') +
      ' ' +
      (el.getAttribute('alt') || '') +
      ' ' +
      (el.getAttribute('data-lang-key') || '') +
      ' ' +
      (el.getAttribute('src') || '') +
      ' ' +
      (el.textContent || '')
    ).toLowerCase();

    if (/german-sub|ger-sub|gersub|deutsch\s*untertitel|sub\s*de|de-sub|key="3"|\b3\b/.test(text)) {
      return 'desub';
    }
    if (/english|englisch|engdub|\ben\b|key="2"/.test(text)) {
      return 'en';
    }
    if (/german|deutsch|gerdub|\bde\b|key="1"/.test(text)) {
      return 'de';
    }
    return '';
  }

  function detectHosterName(el) {
    if (!el) return '';
    const blob = (
      (el.getAttribute('data-hoster') || '') +
      ' ' +
      (el.getAttribute('title') || '') +
      ' ' +
      (el.textContent || '') +
      ' ' +
      (el.className || '')
    ).toLowerCase();
    for (const h of HOSTER_KEYWORDS) {
      if (blob.includes(h)) return h;
    }
    return '';
  }

  function extractBestPlayerUrlFromDocument(doc, origin, localData) {
    const prefs = {
      preferredHoster:
        settings.preferredHoster && settings.preferredHoster !== 'auto'
          ? settings.preferredHoster
          : (localData && localData.lastUsedHoster) || 'auto',
      preferredLanguage:
        settings.preferredLanguage && settings.preferredLanguage !== 'auto'
          ? settings.preferredLanguage
          : (localData && localData.lastUsedLanguage) || 'auto'
    };

    const langKeyMap = {};
    doc.querySelectorAll('[data-lang-key]').forEach((langEl) => {
      const key = langEl.getAttribute('data-lang-key');
      const code = detectLanguageCode(langEl);
      if (key && code) {
        langKeyMap[key] = code;
      }
    });

    const nodes = Array.from(
      doc.querySelectorAll(
        '.hosterSiteVideo ul.row li, .hosterSiteVideo li, .hoster-list li, [data-link-target], a.watchEpisode'
      )
    );

    const candidates = [];
    const seenUrls = new Set();

    for (const el of nodes) {
      if (isInsideCaptchaOrAd(el)) continue;

      let rawUrl = el.getAttribute('data-link-target') || '';
      if (!rawUrl) {
        const anchor = el.matches('a[href]') ? el : el.querySelector('a.watchEpisode[href], a[href]');
        if (anchor) {
          rawUrl = anchor.getAttribute('href') || '';
        }
      }
      if (!rawUrl || rawUrl === '#' || rawUrl.startsWith('javascript:')) continue;

      let parsedUrl;
      try {
        parsedUrl = new URL(rawUrl, origin);
      } catch {
        continue;
      }
      const absUrl = parsedUrl.href;
      if (/^\/(serie|anime)\b/i.test(parsedUrl.pathname)) continue;

      let originHost = '';
      try {
        originHost = new URL(origin).hostname;
      } catch {}

      const isRedirectOrExternalStream =
        absUrl.startsWith(origin + '/redirect/') ||
        parsedUrl.pathname.includes('/redirect/') ||
        (/^https?:\/\//i.test(rawUrl) && parsedUrl.hostname !== originHost);

      if (!isRedirectOrExternalStream || seenUrls.has(absUrl)) continue;
      seenUrls.add(absUrl);

      const hoster = detectHosterName(el);
      let lang = detectLanguageCode(el);
      if (!lang) {
        const langParent = el.closest('[data-lang-key]');
        if (langParent) {
          const key = langParent.getAttribute('data-lang-key');
          lang = langKeyMap[key] || detectLanguageCode(langParent);
        }
      }
      candidates.push({ url: absUrl, hoster, lang });
    }

    const best = SS.selectBestHosterCandidate(candidates, prefs);
    if (best && best.url) {
      return best.url;
    }

    const fallbackSelectors = [
      'div.inSiteWebStream iframe[src]',
      '#player-iframe[src]',
      '.hosterSiteVideo iframe[src]',
      'iframe[src*="/redirect/"]'
    ];
    for (const sel of fallbackSelectors) {
      const iframe = doc.querySelector(sel);
      if (iframe) {
        const src = iframe.getAttribute('src') || '';
        if (src && src !== 'about:blank') {
          try {
            return new URL(src, origin).href;
          } catch {}
        }
      }
    }

    return null;
  }

  function setupUserPreferenceListeners() {
    document.addEventListener(
      'click',
      (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;

        const langEl = target.closest(
          '.changeLanguageBox img, .changeLanguageBox [data-lang-key], [data-lang-key], .language-selector button, .language-selector a'
        );
        if (langEl) {
          const code = detectLanguageCode(langEl);
          if (code) {
            chrome.storage.local.set({ lastUsedLanguage: code });
          }
        }

        const hosterEl = target.closest(
          '.hosterSiteVideo li, .hosterSiteVideo a.watchEpisode, [data-hoster], .hoster-list button, .hoster-list li'
        );
        if (hosterEl) {
          const hoster = detectHosterName(hosterEl);
          if (hoster) {
            chrome.storage.local.set({ lastUsedHoster: hoster });
          }
        }
      },
      true
    );
  }

  function getActivePlayerIframe() {
    const candidates = [
      document.querySelector('div.inSiteWebStream iframe'),
      document.querySelector('#player-iframe'),
      document.querySelector('.hosterSiteVideo iframe'),
      document.querySelector('.player-container iframe'),
      document.querySelector('iframe[src*="/redirect/"]')
    ].filter(Boolean);

    for (const frame of candidates) {
      const src = frame.getAttribute('src') || '';
      if (src && src !== 'about:blank') {
        return frame;
      }
    }

    const iframes = Array.from(document.querySelectorAll('iframe'));
    let best = null;
    let bestArea = 0;
    for (const frame of iframes) {
      if (isInsideCaptchaOrAd(frame)) continue;
      const rect = frame.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (rect.width >= 300 && rect.height >= 200 && area > bestArea) {
        best = frame;
        bestArea = area;
      }
    }
    return best;
  }

  async function tryAutoSelectLanguageAndHoster() {
    if (!settings.enabled || !settings.autoPlay) return;
    const parsed = SS.parseEpisodeUrl(window.location.href);
    if (!parsed) return;

    const localData = await new Promise((resolve) => {
      chrome.storage.local.get({ lastUsedLanguage: '', lastUsedHoster: '' }, resolve);
    });

    const targetLang =
      settings.preferredLanguage && settings.preferredLanguage !== 'auto'
        ? settings.preferredLanguage
        : localData.lastUsedLanguage;

    if (!languageAutoSelected && targetLang) {
      const langCandidates = Array.from(
        document.querySelectorAll(
          '.changeLanguageBox img, .changeLanguageBox [data-lang-key], .language-selector button, .language-selector a'
        )
      );
      for (const el of langCandidates) {
        if (!isElementVisible(el) || isInsideCaptchaOrAd(el)) continue;
        if (detectLanguageCode(el) === targetLang) {
          const isSelected =
            el.classList.contains('selected') ||
            el.classList.contains('active') ||
            el.closest('.selected, .active');
          languageAutoSelected = true;
          if (!isSelected) {
            el.click();
          }
          break;
        }
      }
    }

    const targetHoster =
      settings.preferredHoster && settings.preferredHoster !== 'auto'
        ? settings.preferredHoster
        : localData.lastUsedHoster;

    if (hosterAutoSelected) return;

    const activeIframe = getActivePlayerIframe();
    const hasExplicitHoster = settings.preferredHoster && settings.preferredHoster !== 'auto';
    if (activeIframe && !hasExplicitHoster) {
      hosterAutoSelected = true;
      return;
    }

    const hosterItems = Array.from(
      document.querySelectorAll(
        '.hosterSiteVideo ul.row li, .hosterSiteVideo li, .hoster-list li, .hoster-list button, [data-hoster]'
      )
    ).filter((el) => isElementVisible(el) && !isInsideCaptchaOrAd(el) && detectHosterName(el));

    if (hosterItems.length === 0) return;

    let chosen = null;
    if (targetHoster) {
      chosen = hosterItems.find((el) => detectHosterName(el) === targetHoster) || null;
    }
    if (!chosen && !activeIframe) {
      chosen = hosterItems[0];
    }

    if (!chosen) {
      hosterAutoSelected = true;
      return;
    }

    const alreadyActive =
      chosen.classList.contains('active') ||
      chosen.classList.contains('selected') ||
      Boolean(chosen.querySelector('.active, .selected'));

    hosterAutoSelected = true;
    if (alreadyActive && activeIframe) return;

    const internalBtn = chosen.querySelector('button, [role="button"], .watchEpisode');
    if (internalBtn) {
      const href = internalBtn.getAttribute('href') || '';
      const targetAttr = internalBtn.getAttribute('target') || '';
      if (targetAttr === '_blank') {
        if (href.startsWith('/') && href.includes('/redirect/') && activeIframe) {
          activeIframe.src = href;
          return;
        }
      } else {
        internalBtn.click();
        return;
      }
    }

    if (!chosen.matches('a[target="_blank"]')) {
      chosen.click();
    }
  }

  function formatPipEpisodeTitle(info) {
    if (!info) return 'SerienStream PiP';
    const epTag =
      Number.isFinite(info.season) && Number.isFinite(info.episode)
        ? `S${String(info.season).padStart(2, '0')}E${String(info.episode).padStart(2, '0')}`
        : '';
    return `${info.seriesTitle || 'Series'} ${epTag}`.trim();
  }

  function updatePipLauncherButton() {
    const isEpisode = Boolean(SS.parseEpisodeUrl(window.location.href));
    const shouldShow = Boolean(
      settings.enabled &&
      settings.autoPiP &&
      isEpisode &&
      (!pipWindow || pipWindow.closed) &&
      document.body
    );

    if (!shouldShow) {
      if (pipLauncherHost) {
        pipLauncherHost.remove();
        pipLauncherHost = null;
      }
      return;
    }

    if (pipLauncherHost) return;

    const launcherLabel = pipMode === 'document-pip' ? '⧉ PiP-Binge' : '⧉ Pop-out Binge';
    const launcherTitle =
      pipMode === 'document-pip'
        ? 'Enable Picture-in-Picture across episodes (Shift+P)'
        : 'Open persistent Pop-out Binge window across episodes (Shift+P)';

    pipLauncherHost = document.createElement('div');
    pipLauncherHost.id = 'ss-autoplay-pip-launcher';
    const shadow = pipLauncherHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .pill {
          position: fixed;
          right: 20px;
          bottom: 20px;
          z-index: 2147483635;
          display: inline-flex;
          align-items: center;
          gap: 7px;
          background: linear-gradient(135deg, rgba(79, 70, 229, 0.94), rgba(124, 58, 237, 0.94));
          color: #ffffff;
          border: 1px solid rgba(199, 210, 254, 0.45);
          border-radius: 999px;
          padding: 9px 15px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px;
          font-weight: 700;
          cursor: pointer;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
          backdrop-filter: blur(8px);
          transition: transform 0.15s ease, filter 0.15s ease;
        }
        .pill:hover {
          transform: translateY(-2px);
          filter: brightness(1.1);
        }
        .pill.pulse {
          animation: ssPulse 0.7s ease 2;
        }
        @keyframes ssPulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.08); box-shadow: 0 0 22px rgba(129, 140, 248, 0.9); }
        }
      </style>
      <button type="button" class="pill" id="pip-launch-btn"></button>
    `;
    const launchBtn = shadow.getElementById('pip-launch-btn');
    launchBtn.textContent = launcherLabel;
    launchBtn.title = launcherTitle;
    launchBtn.addEventListener('click', () => {
      openDocumentPiP();
    });
    document.body.appendChild(pipLauncherHost);
  }

  function highlightPipLauncher() {
    updatePipLauncherButton();
    if (pipLauncherHost && pipLauncherHost.shadowRoot) {
      const btn = pipLauncherHost.shadowRoot.getElementById('pip-launch-btn');
      if (btn) {
        btn.classList.remove('pulse');
        void btn.offsetWidth;
        btn.classList.add('pulse');
      }
    }
    const label = pipMode === 'document-pip' ? '⧉ PiP-Binge' : '⧉ Pop-out Binge';
    showToast(`Click "${label}" in the bottom right (or press Shift+P).`);
  }

  async function openDocumentPiP() {
    if (pipWindow && !pipWindow.closed) {
      pipWindow.focus();
      return;
    }

    const localData = await new Promise((resolve) => {
      chrome.storage.local.get({ lastUsedLanguage: '', lastUsedHoster: '' }, resolve);
    });

    const activeIframe = getActivePlayerIframe();
    let playerUrl = activeIframe ? activeIframe.src : '';
    if (!playerUrl || playerUrl === 'about:blank') {
      playerUrl = extractBestPlayerUrlFromDocument(document, window.location.origin, localData) || '';
    }

    if (!playerUrl) {
      showToast('No active video player found – start an episode first.');
      return;
    }

    const timeResp = await sendMsg({ type: 'GET_CURRENT_VIDEO_TIME' });
    const resumeTime = timeResp && Number.isFinite(timeResp.currentTime) ? timeResp.currentTime : 0;

    if (hasDocumentPiP) {
      try {
        pipWindow = await window.documentPictureInPicture.requestWindow({
          width: 560,
          height: 315
        });
      } catch {
        showToast('Could not open PiP window (user click required).');
        return;
      }
    } else {
      pipWindow = window.open(
        '',
        'ss-autoplay-pip-binge',
        'popup=yes,width=560,height=315,resizable=yes'
      );
      if (!pipWindow) {
        showToast('Pop-out window blocked – allow pop-ups for this site or use Firefox native PiP.');
        return;
      }
    }

    pipNavigatedEpisodes = 0;

    // Blank original page iframe while PiP plays so audio does not play twice
    if (activeIframe && activeIframe.src && activeIframe.src !== 'about:blank') {
      pipBlankedIframe = activeIframe;
      pipBlankedIframeOriginalSrc = activeIframe.src;
      activeIframe.src = 'about:blank';
    } else {
      pipBlankedIframe = null;
      pipBlankedIframeOriginalSrc = '';
    }

    await sendMsg({ type: 'PIP_SESSION_STATE', active: true, resumeTime });

    const doc = pipWindow.document;
    doc.title = 'SerienStream PiP-Binge';
    doc.head.innerHTML = `
      <meta charset="UTF-8" />
      <title>SerienStream PiP-Binge</title>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
          width: 100%;
          height: 100%;
          background: #000;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .pip-wrap {
          position: relative;
          width: 100%;
          height: 100%;
          background: #000;
        }
        iframe {
          width: 100%;
          height: 100%;
          border: none;
          display: block;
          background: #000;
        }
        .pip-bar {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          padding: 8px 10px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          background: linear-gradient(to bottom, rgba(2, 6, 23, 0.9), rgba(2, 6, 23, 0));
          opacity: 0;
          transition: opacity 0.2s ease;
          z-index: 10;
          pointer-events: none;
        }
        .pip-wrap:hover .pip-bar {
          opacity: 1;
          pointer-events: auto;
        }
        .pip-title {
          color: #f8fafc;
          font-size: 12px;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          text-shadow: 0 1px 4px rgba(0,0,0,0.8);
        }
        .pip-actions {
          display: flex;
          gap: 6px;
          flex-shrink: 0;
        }
        .pip-btn {
          background: rgba(15, 23, 42, 0.88);
          color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.4);
          border-radius: 6px;
          padding: 4px 9px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        .pip-btn:hover {
          background: rgba(99, 102, 241, 0.92);
          border-color: rgba(165, 180, 252, 0.7);
        }
        .pip-loading {
          position: absolute;
          inset: 0;
          background: rgba(2, 6, 23, 0.85);
          color: #e2e8f0;
          display: none;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          font-weight: 600;
          z-index: 9;
        }
        .pip-loading.visible {
          display: flex;
        }
      </style>
    `;

    doc.body.innerHTML = `
      <div class="pip-wrap">
        <div class="pip-bar">
          <div class="pip-title" id="pip-title"></div>
          <div class="pip-actions">
            <button type="button" class="pip-btn" id="pip-skip-intro">+Intro</button>
            <button type="button" class="pip-btn" id="pip-next-btn">Next Episode ▶|</button>
          </div>
        </div>
        <div class="pip-loading visible" id="pip-loading">Loading player…</div>
        <iframe id="pip-player-iframe" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>
      </div>
    `;

    pipTitleEl = doc.getElementById('pip-title');
    pipLoadingEl = doc.getElementById('pip-loading');
    pipIframe = doc.getElementById('pip-player-iframe');

    pipTitleEl.textContent = formatPipEpisodeTitle(currentEpisodeInfo);
    const step = Number(settings.introSkipStepSeconds) || 85;
    doc.getElementById('pip-skip-intro').textContent = `+${step}s Intro`;

    doc.getElementById('pip-skip-intro').addEventListener('click', () => {
      sendMsg({ type: 'POPUP_ACTION', action: 'skipIntroNow' });
    });

    doc.getElementById('pip-next-btn').addEventListener('click', () => {
      handleNavigateNextEpisode('pip-bar');
    });

    pipIframe.addEventListener('load', () => {
      clearTimeout(pipLoadingSafetyTimer);
      if (pipLoadingEl) {
        pipLoadingEl.classList.remove('visible');
      }
    });

    pipIframe.src = playerUrl;
    updatePipLauncherButton();

    let closedHandled = false;
    const handlePipClose = async () => {
      if (closedHandled) return;
      closedHandled = true;
      const navigated = pipNavigatedEpisodes > 0;
      pipWindow = null;
      pipIframe = null;
      pipTitleEl = null;
      pipLoadingEl = null;
      await sendMsg({ type: 'PIP_SESSION_STATE', active: false });
      updatePipLauncherButton();

      if (navigated) {
        window.location.reload();
      } else if (pipBlankedIframe && pipBlankedIframeOriginalSrc) {
        pipBlankedIframe.src = pipBlankedIframeOriginalSrc;
      }
      pipBlankedIframe = null;
      pipBlankedIframeOriginalSrc = '';
    };

    pipWindow.addEventListener('pagehide', handlePipClose);
    pipWindow.addEventListener('beforeunload', handlePipClose);
  }

  async function loadNextEpisodeInPiP(nextUrl) {
    if (!pipWindow || pipWindow.closed || !pipIframe) {
      return false;
    }

    clearTimeout(pipLoadingSafetyTimer);
    if (pipLoadingEl) {
      pipLoadingEl.textContent = 'Loading next episode…';
      pipLoadingEl.classList.add('visible');
      pipLoadingSafetyTimer = setTimeout(() => {
        if (pipLoadingEl) {
          pipLoadingEl.classList.remove('visible');
        }
      }, 8000);
    }

    try {
      const res = await fetch(nextUrl, { credentials: 'same-origin', redirect: 'follow' });
      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }
      const html = await res.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      const localData = await new Promise((resolve) => {
        chrome.storage.local.get({ lastUsedLanguage: '', lastUsedHoster: '' }, resolve);
      });

      const resolvedUrl = res.url || nextUrl;
      const nextOrigin = new URL(resolvedUrl).origin;
      const nextPlayerUrl = extractBestPlayerUrlFromDocument(doc, nextOrigin, localData);
      if (!nextPlayerUrl) {
        throw new Error('No player URL found in fetched episode');
      }

      const nextInfo = await extractEpisodeInfoFromDocument(doc, resolvedUrl);
      window.history.pushState({}, '', resolvedUrl);
      currentEpisodeInfo = nextInfo;
      lastReportedEpisodeKey = buildEpisodeInfoKey(nextInfo);
      await sendMsg({ type: 'EPISODE_INFO_UPDATE', episodeInfo: nextInfo });
      await sendMsg({ type: 'PIP_SESSION_STATE', active: true, resumeTime: 0 });

      if (pipTitleEl) {
        pipTitleEl.textContent = formatPipEpisodeTitle(nextInfo);
      }
      pipNavigatedEpisodes += 1;
      pipIframe.src = nextPlayerUrl;
      return true;
    } catch {
      clearTimeout(pipLoadingSafetyTimer);
      try {
        pipWindow.close();
      } catch {}
      return false;
    }
  }

  function ensureTheaterStyles() {
    if (theaterStyleEl) return;
    theaterStyleEl = document.createElement('style');
    theaterStyleEl.id = 'ss-autoplay-theater-styles';
    theaterStyleEl.textContent = `
      html.ss-autoplay-theater-lock {
        overflow: hidden !important;
      }
      .ss-autoplay-theater-frame {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        max-width: 100vw !important;
        max-height: 100vh !important;
        z-index: 2147483640 !important;
        background: #000 !important;
        border: none !important;
        margin: 0 !important;
        padding: 0 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(theaterStyleEl);
  }

  function showTheaterExitButton(active) {
    if (!active) {
      if (theaterExitHost) {
        theaterExitHost.remove();
        theaterExitHost = null;
      }
      return;
    }
    if (theaterExitHost) return;

    theaterExitHost = document.createElement('div');
    theaterExitHost.id = 'ss-autoplay-theater-exit';
    const shadow = theaterExitHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .wrap {
          position: fixed;
          top: 12px;
          right: 12px;
          z-index: 2147483647;
          opacity: 0.25;
          transition: opacity 0.2s ease;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .wrap:hover { opacity: 1; }
        button {
          background: rgba(15, 23, 42, 0.88);
          color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.35);
          border-radius: 999px;
          padding: 6px 12px;
          font-size: 12px;
          cursor: pointer;
          backdrop-filter: blur(8px);
        }
        button:hover {
          background: rgba(99, 102, 241, 0.9);
          border-color: rgba(165, 180, 252, 0.7);
        }
      </style>
      <div class="wrap">
        <button type="button" id="exit-btn">Exit Theater Mode (Esc)</button>
      </div>
    `;
    shadow.getElementById('exit-btn').addEventListener('click', () => {
      updateTheaterSetting(false);
    });
    document.body.appendChild(theaterExitHost);
  }

  function applyTheaterMode() {
    const shouldEnable = Boolean(
      settings.enabled && settings.theaterMode && SS.parseEpisodeUrl(window.location.href)
    );
    const previousFrames = document.querySelectorAll('.ss-autoplay-theater-frame');

    if (!shouldEnable) {
      document.documentElement.classList.remove('ss-autoplay-theater-lock');
      previousFrames.forEach((el) => el.classList.remove('ss-autoplay-theater-frame'));
      showTheaterExitButton(false);
      return;
    }

    const iframe = getActivePlayerIframe();
    if (!iframe) {
      showTheaterExitButton(false);
      return;
    }

    ensureTheaterStyles();
    document.documentElement.classList.add('ss-autoplay-theater-lock');
    previousFrames.forEach((el) => {
      if (el !== iframe) el.classList.remove('ss-autoplay-theater-frame');
    });
    iframe.classList.add('ss-autoplay-theater-frame');
    showTheaterExitButton(true);
  }

  function updateTheaterSetting(enabled) {
    settings.theaterMode = enabled;
    const broadcast = () => sendMsg({ type: 'SETTINGS_UPDATED', settings });
    if (chrome.storage && chrome.storage.sync) {
      try {
        chrome.storage.sync.set({ theaterMode: enabled }, () => {
          if (chrome.runtime.lastError) {
            chrome.storage.local.set({ theaterMode: enabled }, broadcast);
            return;
          }
          broadcast();
        });
      } catch {
        chrome.storage.local.set({ theaterMode: enabled }, broadcast);
      }
    } else {
      chrome.storage.local.set({ theaterMode: enabled }, broadcast);
    }
    applyTheaterMode();
  }

  function showToast(text) {
    if (!document.body) return;
    if (toastHost) {
      toastHost.remove();
      toastHost = null;
    }
    toastHost = document.createElement('div');
    const shadow = toastHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .toast {
          position: fixed;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 2147483647;
          background: rgba(15, 23, 42, 0.94);
          color: #f8fafc;
          border: 1px solid rgba(99, 102, 241, 0.5);
          border-radius: 10px;
          padding: 10px 16px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 13px;
          box-shadow: 0 10px 25px rgba(0, 0, 0, 0.45);
        }
      </style>
      <div class="toast" id="ss-toast"></div>
    `;
    shadow.getElementById('ss-toast').textContent = text;
    document.body.appendChild(toastHost);
    setTimeout(() => {
      if (toastHost) {
        toastHost.remove();
        toastHost = null;
      }
    }, 4000);
  }

  function scanTopLevelPrompts() {
    if (!settings.enabled || !settings.confirmStillWatching) return;
    const now = Date.now();
    if (now - lastClickTimestamp < 2500) return;

    const pattern = /^(continue\s*watching|yes,?\s*i'?m\s*still\s*watching|weiter\s*schauen|weiterschauen|ja,?\s*ich\s*schaue\s*noch|fortsetzen)$/i;
    const buttons = document.querySelectorAll('button, [role="button"], a');
    for (const btn of buttons) {
      if (!isElementVisible(btn) || isInsideCaptchaOrAd(btn)) continue;
      const text = (btn.textContent || '').trim().replace(/\s+/g, ' ');
      if (pattern.test(text)) {
        lastClickTimestamp = now;
        btn.click();
        break;
      }
    }
  }

  async function handleNavigateNextEpisode(reason) {
    if (isNavigatingNext) {
      return { navigated: false };
    }
    isNavigatingNext = true;

    try {
      if (!currentEpisodeInfo || !currentEpisodeInfo.nextEpisodeUrl) {
        if (!pipWindow || pipWindow.closed) {
          await scanAndReportEpisode();
        }
      }

      let nextUrl = currentEpisodeInfo ? currentEpisodeInfo.nextEpisodeUrl : null;
      if (!nextUrl) {
        const parsed = SS.parseEpisodeUrl(window.location.href);
        if (parsed) {
          const emergencyUrl = SS.buildEpisodeUrl(parsed, parsed.season, parsed.episode + 1);
          if (emergencyUrl) {
            const isManual = reason === 'popup' || reason === 'shortcut' || reason === 'pip-bar';
            if (isManual || (await verifyCandidateUrl(emergencyUrl))) {
              nextUrl = emergencyUrl;
            }
          }
        }
      }

      if (!nextUrl) {
        showToast('No next episode found.');
        return { navigated: false };
      }

      const limit = Number(settings.bingeLimit) || 0;
      if (limit > 0 && reason !== 'popup' && reason !== 'shortcut' && reason !== 'pip-bar') {
        const localData = await new Promise((resolve) => {
          chrome.storage.local.get({ consecutiveEpisodes: 0 }, resolve);
        });
        if (localData.consecutiveEpisodes >= limit) {
          chrome.storage.local.set({ consecutiveEpisodes: 0 });
          showToast(`Binge limit (${limit} episodes) reached – paused.`);
          return { navigated: false, blockedByBingeLimit: true };
        }
        chrome.storage.local.set({ consecutiveEpisodes: localData.consecutiveEpisodes + 1 });
      } else if (reason === 'popup' || reason === 'shortcut' || reason === 'pip-bar') {
        chrome.storage.local.set({ consecutiveEpisodes: 0 });
      }

      if (pipWindow && !pipWindow.closed && pipIframe) {
        const swapped = await loadNextEpisodeInPiP(nextUrl);
        if (swapped) {
          return { navigated: true, inPiP: true };
        }
      }

      window.location.assign(nextUrl);
      return { navigated: true, inPiP: false };
    } finally {
      isNavigatingNext = false;
    }
  }

  function scheduleRescan() {
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      scanAndReportEpisode();
      tryAutoSelectLanguageAndHoster();
      applyTheaterMode();
      updatePipLauncherButton();
    }, 350);
  }

  async function init() {
    const resp = await sendMsg({ type: 'CHECK_TAB_ACTIVE' });
    if (!resp || !resp.supported) {
      return;
    }
    settings = { ...SS.DEFAULT_SETTINGS, ...(resp.settings || {}) };

    setupUserPreferenceListeners();
    await scanAndReportEpisode();
    await tryAutoSelectLanguageAndHoster();
    applyTheaterMode();
    updatePipLauncherButton();

    const observer = new MutationObserver(() => {
      scheduleRescan();
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener('popstate', scheduleRescan);

    document.addEventListener('keydown', (ev) => {
      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      const isEditable =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement && document.activeElement.isContentEditable);
      if (isEditable) return;

      if (ev.key === 'Escape' && settings.theaterMode) {
        updateTheaterSetting(false);
        return;
      }
      if (ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
        const key = ev.key.toLowerCase();
        if (key === 'n') {
          ev.preventDefault();
          handleNavigateNextEpisode('shortcut');
        } else if (key === 't') {
          ev.preventDefault();
          updateTheaterSetting(!settings.theaterMode);
        } else if (key === 'p') {
          ev.preventDefault();
          openDocumentPiP();
        }
      }
    });

    setInterval(scanTopLevelPrompts, 1500);

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return false;
      if (message.type === 'SETTINGS_CHANGED') {
        settings = { ...SS.DEFAULT_SETTINGS, ...(message.settings || {}) };
        applyTheaterMode();
        updatePipLauncherButton();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'TOGGLE_THEATER_MODE') {
        updateTheaterSetting(!settings.theaterMode);
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'HIGHLIGHT_PIP_LAUNCHER') {
        highlightPipLauncher();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'GET_LIVE_EPISODE_INFO') {
        if (!currentEpisodeInfo && (!pipWindow || pipWindow.closed)) {
          scanAndReportEpisode().then(() => {
            sendResponse({ episodeInfo: currentEpisodeInfo });
          });
          return true;
        }
        sendResponse({ episodeInfo: currentEpisodeInfo });
        return false;
      }
      if (message.type === 'NAVIGATE_NEXT_EPISODE') {
        handleNavigateNextEpisode(message.reason || 'auto').then(sendResponse);
        return true;
      }
      return false;
    });
  }

  init();
})();

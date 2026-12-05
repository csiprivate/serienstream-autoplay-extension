(function () {
  'use strict';

  const SS = globalThis.SSAutoplay;
  if (!SS) return;

  const els = {
    enabled: document.getElementById('enabled'),
    autoNext: document.getElementById('autoNext'),
    autoPlay: document.getElementById('autoPlay'),
    autoPiP: document.getElementById('autoPiP'),
    theaterMode: document.getElementById('theaterMode'),
    skipIntroCombined: document.getElementById('skipIntroCombined'),
    confirmStillWatching: document.getElementById('confirmStillWatching'),
    countdownSeconds: document.getElementById('countdownSeconds'),
    outroSkipSeconds: document.getElementById('outroSkipSeconds'),
    introSkipStepSeconds: document.getElementById('introSkipStepSeconds'),
    autoSkipIntroSeconds: document.getElementById('autoSkipIntroSeconds'),
    preferredHoster: document.getElementById('preferredHoster'),
    preferredLanguage: document.getElementById('preferredLanguage'),
    bingeLimit: document.getElementById('bingeLimit'),
    customDomains: document.getElementById('customDomains'),
    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    episodeMeta: document.getElementById('episode-meta'),
    introdbMeta: document.getElementById('introdb-meta'),
    quickActions: document.getElementById('quick-actions'),
    btnNextEpisode: document.getElementById('btn-next-episode'),
    btnPipBinge: document.getElementById('btn-pip-binge'),
    btnToggleTheater: document.getElementById('btn-toggle-theater'),
    btnSkipIntro: document.getElementById('btn-skip-intro')
  };

  let currentSettings = { ...SS.DEFAULT_SETTINGS };

  function sendMsg(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          resolve(null);
        } else {
          resolve(resp || null);
        }
      });
    });
  }

  function clampNumber(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function renderSettings(settings) {
    currentSettings = { ...SS.DEFAULT_SETTINGS, ...settings };
    els.enabled.checked = Boolean(currentSettings.enabled);
    els.autoNext.checked = Boolean(currentSettings.autoNext);
    els.autoPlay.checked = Boolean(currentSettings.autoPlay);
    els.autoPiP.checked = Boolean(currentSettings.autoPiP);
    els.theaterMode.checked = Boolean(currentSettings.theaterMode);
    els.skipIntroCombined.checked = Boolean(
      currentSettings.skipIntroButtons || currentSettings.showIntroSkipButton
    );
    els.confirmStillWatching.checked = Boolean(currentSettings.confirmStillWatching);

    els.countdownSeconds.value = String(currentSettings.countdownSeconds);
    els.outroSkipSeconds.value = String(currentSettings.outroSkipSeconds);
    els.introSkipStepSeconds.value = String(currentSettings.introSkipStepSeconds);
    els.autoSkipIntroSeconds.value = String(currentSettings.autoSkipIntroSeconds);
    els.preferredHoster.value = currentSettings.preferredHoster || 'auto';
    els.preferredLanguage.value = currentSettings.preferredLanguage || 'auto';
    els.bingeLimit.value = String(currentSettings.bingeLimit || 0);
    els.customDomains.value = Array.isArray(currentSettings.customDomains)
      ? currentSettings.customDomains.join(', ')
      : '';

    const step = clampNumber(currentSettings.introSkipStepSeconds, 10, 180, 85);
    els.btnSkipIntro.textContent = `+${step}s Intro`;
  }

  function formatIntroDbSummary(ep) {
    if (!ep) return '';
    if (ep.segments) {
      if (ep.segments.noIntro && !ep.segments.intro && !ep.segments.recap && !ep.segments.outro) {
        return 'IntroDB: No intro for this episode';
      }
      const parts = [];
      if (ep.segments.intro) {
        parts.push(
          `Intro ${SS.formatTimeMMSS(ep.segments.intro.start)}–${SS.formatTimeMMSS(ep.segments.intro.end)}`
        );
      }
      if (ep.segments.recap) {
        parts.push(
          `Recap ${SS.formatTimeMMSS(ep.segments.recap.start)}–${SS.formatTimeMMSS(ep.segments.recap.end)}`
        );
      }
      if (ep.segments.outro) {
        parts.push(`Outro from ${SS.formatTimeMMSS(ep.segments.outro.start)}`);
      }
      if (parts.length > 0) {
        return `IntroDB: ${parts.join(' · ')}`;
      }
    }
    if (ep.introDbStatus === 'loading') {
      return 'IntroDB: Looking up timestamps…';
    }
    if (Number.isFinite(ep.season) && Number.isFinite(ep.episode)) {
      return 'IntroDB: No timestamps (using fallback skip or +85s)';
    }
    return '';
  }

  function renderTabStatus(stateResp) {
    if (!stateResp || !stateResp.supported) {
      els.statusDot.className = 'status-dot';
      els.statusText.textContent = 'Not on a supported site';
      els.episodeMeta.textContent = 'Open an episode on serienstream.to (or add a domain below).';
      els.introdbMeta.textContent = '';
      els.quickActions.hidden = true;
      return;
    }

    if (!currentSettings.enabled) {
      els.statusDot.className = 'status-dot paused';
      els.statusText.textContent = 'Paused (Disabled)';
    } else {
      els.statusDot.className = 'status-dot active';
      els.statusText.textContent = stateResp.controlledViaPiP
        ? 'Active (PiP-Binge)'
        : 'Active on this page';
    }

    const ep = stateResp.tabState ? stateResp.tabState.episodeInfo : null;
    if (ep && ep.seriesTitle) {
      const currentPart =
        Number.isFinite(ep.season) && Number.isFinite(ep.episode)
          ? `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`
          : '';
      const nextPart = ep.nextEpisodeUrl
        ? ` → ${ep.nextLabel || 'Next Episode'}`
        : ' (No next episode detected)';
      els.episodeMeta.textContent = `${ep.seriesTitle} ${currentPart}${nextPart}`.trim();
      els.introdbMeta.textContent = formatIntroDbSummary(ep);
      els.quickActions.hidden = false;
      els.btnNextEpisode.disabled = !ep.nextEpisodeUrl;
    } else {
      els.episodeMeta.textContent = 'Series page detected – select an episode.';
      els.introdbMeta.textContent = '';
      els.quickActions.hidden = true;
    }
  }

  function collectSettingsFromUI() {
    const customDomains = els.customDomains.value
      .split(/[\s,;]+/)
      .map(SS.normalizeDomain)
      .filter(Boolean);

    const skipIntro = els.skipIntroCombined.checked;

    return {
      ...currentSettings,
      enabled: els.enabled.checked,
      autoNext: els.autoNext.checked,
      autoPlay: els.autoPlay.checked,
      autoPiP: els.autoPiP.checked,
      theaterMode: els.theaterMode.checked,
      skipIntroButtons: skipIntro,
      showIntroSkipButton: skipIntro,
      confirmStillWatching: els.confirmStillWatching.checked,
      countdownSeconds: clampNumber(els.countdownSeconds.value, 0, 30, 3),
      outroSkipSeconds: clampNumber(els.outroSkipSeconds.value, 0, 300, 0),
      introSkipStepSeconds: clampNumber(els.introSkipStepSeconds.value, 10, 180, 85),
      autoSkipIntroSeconds: clampNumber(els.autoSkipIntroSeconds.value, 0, 180, 0),
      preferredHoster: els.preferredHoster.value || 'auto',
      preferredLanguage: els.preferredLanguage.value || 'auto',
      bingeLimit: clampNumber(els.bingeLimit.value, 0, 50, 0),
      customDomains: Array.from(new Set(customDomains))
    };
  }

  function readSettingsFallback(defaults) {
    return new Promise((resolve) => {
      const fromLocal = () => {
        try {
          chrome.storage.local.get(defaults, (localItems) => {
            if (chrome.runtime.lastError || !localItems) {
              resolve({ ...defaults });
              return;
            }
            resolve(localItems);
          });
        } catch {
          resolve({ ...defaults });
        }
      };

      if (!chrome.storage || !chrome.storage.sync) {
        fromLocal();
        return;
      }

      try {
        chrome.storage.sync.get(defaults, (items) => {
          if (chrome.runtime.lastError || !items) {
            fromLocal();
            return;
          }
          resolve(items);
        });
      } catch {
        fromLocal();
      }
    });
  }

  function writeSettingsFallback(values) {
    return new Promise((resolve) => {
      const toLocal = () => {
        try {
          chrome.storage.local.set(values, () => resolve());
        } catch {
          resolve();
        }
      };

      if (!chrome.storage || !chrome.storage.sync) {
        toLocal();
        return;
      }

      try {
        chrome.storage.sync.set(values, () => {
          if (chrome.runtime.lastError) {
            toLocal();
            return;
          }
          resolve();
        });
      } catch {
        toLocal();
      }
    });
  }

  async function saveAndBroadcast() {
    const next = collectSettingsFromUI();
    currentSettings = next;
    els.btnSkipIntro.textContent = `+${next.introSkipStepSeconds}s Intro`;
    await writeSettingsFallback(next);
    await sendMsg({ type: 'SETTINGS_UPDATED', settings: next });
    const refreshed = await sendMsg({ type: 'GET_TAB_STATE' });
    renderTabStatus(refreshed);
  }

  async function init() {
    const stateResp = await sendMsg({ type: 'GET_TAB_STATE' });
    if (stateResp && stateResp.settings) {
      renderSettings(stateResp.settings);
    } else {
      const fallback = await readSettingsFallback(SS.DEFAULT_SETTINGS);
      renderSettings(fallback);
    }
    renderTabStatus(stateResp);

    const settingInputs = [
      els.enabled,
      els.autoNext,
      els.autoPlay,
      els.autoPiP,
      els.theaterMode,
      els.skipIntroCombined,
      els.confirmStillWatching,
      els.countdownSeconds,
      els.preferredHoster,
      els.preferredLanguage,
      els.outroSkipSeconds,
      els.introSkipStepSeconds,
      els.autoSkipIntroSeconds,
      els.bingeLimit,
      els.customDomains
    ];
    for (const el of settingInputs) {
      el.addEventListener('change', saveAndBroadcast);
    }

    els.btnNextEpisode.addEventListener('click', async () => {
      await sendMsg({ type: 'POPUP_ACTION', action: 'nextEpisode' });
      window.close();
    });

    els.btnPipBinge.addEventListener('click', async () => {
      await sendMsg({ type: 'POPUP_ACTION', action: 'startPipFromPopup' });
      window.close();
    });

    els.btnToggleTheater.addEventListener('click', async () => {
      els.theaterMode.checked = !els.theaterMode.checked;
      await saveAndBroadcast();
    });

    els.btnSkipIntro.addEventListener('click', async () => {
      await sendMsg({ type: 'POPUP_ACTION', action: 'skipIntroNow' });
    });
  }

  init();
})();

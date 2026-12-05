'use strict';

if (typeof importScripts === 'function' && typeof globalThis.SSAutoplay === 'undefined') {
  importScripts('shared/defaults.js');
}

const tabStates = new Map();
const pipSessions = new Map();
const pipFrameTabToOpener = new Map();

let sessionLoadPromise = null;

async function ensureSessionLoaded() {
  if (!chrome.storage || !chrome.storage.session) return;
  if (!sessionLoadPromise) {
    sessionLoadPromise = new Promise((resolve) => {
      chrome.storage.session.get(
        { ss_tabStates: {}, ss_pipSessions: {}, ss_pipFrameTabToOpener: {} },
        (items) => {
          if (chrome.runtime.lastError || !items) {
            resolve();
            return;
          }
          for (const [k, v] of Object.entries(items.ss_tabStates || {})) {
            const id = Number(k);
            if (Number.isFinite(id) && !tabStates.has(id)) {
              tabStates.set(id, v);
            }
          }
          for (const [k, v] of Object.entries(items.ss_pipSessions || {})) {
            const id = Number(k);
            if (Number.isFinite(id) && !pipSessions.has(id)) {
              pipSessions.set(id, v);
            }
          }
          for (const [k, v] of Object.entries(items.ss_pipFrameTabToOpener || {})) {
            const id = Number(k);
            if (Number.isFinite(id) && !pipFrameTabToOpener.has(id)) {
              pipFrameTabToOpener.set(id, v);
            }
          }
          resolve();
        }
      );
    });
  }
  await sessionLoadPromise;
}

function persistSessionState() {
  if (!chrome.storage || !chrome.storage.session) return;
  try {
    chrome.storage.session.set({
      ss_tabStates: Object.fromEntries(tabStates.entries()),
      ss_pipSessions: Object.fromEntries(pipSessions.entries()),
      ss_pipFrameTabToOpener: Object.fromEntries(pipFrameTabToOpener.entries())
    });
  } catch {}
}

function getLatestPipOpenerId() {
  let latestOpenerId = null;
  let latestTime = -1;
  for (const [openerId, session] of pipSessions.entries()) {
    if (session && session.updatedAt > latestTime) {
      latestTime = session.updatedAt;
      latestOpenerId = openerId;
    }
  }
  return latestOpenerId;
}

const imdbCache = new Map();
const segmentsCache = new Map();

function isValidImdbId(id) {
  return typeof id === 'string' && /^tt\d{6,10}$/.test(id.trim());
}

async function queryImdbSuggestion(query) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return null;
  const asciiFirst = (q.toLowerCase().match(/[a-z0-9]/) || ['x'])[0];
  const url = `https://v2.sg.media-imdb.com/suggestion/${encodeURIComponent(asciiFirst)}/${encodeURIComponent(q)}.json`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const list = Array.isArray(data && data.d) ? data.d : [];
    const tvMatch = list.find(
      (entry) =>
        entry &&
        isValidImdbId(entry.id) &&
        /tv/i.test(String(entry.qid || entry.q || ''))
    );
    if (tvMatch) return tvMatch.id.trim();
    const anyMatch = list.find((entry) => entry && isValidImdbId(entry.id));
    return anyMatch ? anyMatch.id.trim() : null;
  } catch {
    return null;
  }
}

async function queryTvMazeImdb(query) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return null;
  const url = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(q)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const imdb = data && data.externals ? data.externals.imdb : null;
    return isValidImdbId(imdb) ? imdb.trim() : null;
  } catch {
    return null;
  }
}

async function resolveImdbId(episodeInfo) {
  if (!episodeInfo) return null;
  if (isValidImdbId(episodeInfo.imdbId)) {
    return episodeInfo.imdbId.trim();
  }

  const seriesKey = String(episodeInfo.slug || episodeInfo.seriesTitle || '')
    .toLowerCase()
    .trim();
  if (!seriesKey) return null;

  if (imdbCache.has(seriesKey)) {
    return imdbCache.get(seriesKey);
  }

  const storedMap = await new Promise((resolve) => {
    chrome.storage.local.get({ imdbIdMap: {} }, (items) => {
      resolve(items && items.imdbIdMap ? items.imdbIdMap : {});
    });
  });
  if (isValidImdbId(storedMap[seriesKey])) {
    const cachedId = storedMap[seriesKey].trim();
    imdbCache.set(seriesKey, cachedId);
    return cachedId;
  }

  const queries = [];
  const cleanedTitle = SSAutoplay.cleanSeriesTitleForSearch(episodeInfo.seriesTitle || '');
  if (cleanedTitle) queries.push(cleanedTitle);
  if (episodeInfo.slug) {
    const fromSlug = SSAutoplay.cleanSeriesTitleForSearch(
      String(episodeInfo.slug).replace(/-/g, ' ')
    );
    if (fromSlug && !queries.some((x) => x.toLowerCase() === fromSlug.toLowerCase())) {
      queries.push(fromSlug);
    }
  }

  let foundId = null;
  for (const q of queries) {
    foundId = await queryImdbSuggestion(q);
    if (foundId) break;
  }
  if (!foundId) {
    for (const q of queries) {
      foundId = await queryTvMazeImdb(q);
      if (foundId) break;
    }
  }

  imdbCache.set(seriesKey, foundId || null);
  if (foundId) {
    storedMap[seriesKey] = foundId;
    chrome.storage.local.set({ imdbIdMap: storedMap });
  }
  return foundId;
}

async function fetchIntroDbSegments(episodeInfo) {
  if (
    !episodeInfo ||
    !Number.isFinite(episodeInfo.season) ||
    !Number.isFinite(episodeInfo.episode)
  ) {
    return { imdbId: null, segments: null };
  }

  const imdbId = await resolveImdbId(episodeInfo);
  if (!imdbId) {
    return { imdbId: null, segments: null };
  }

  const cacheKey = `${imdbId}:S${episodeInfo.season}E${episodeInfo.episode}`;
  if (segmentsCache.has(cacheKey)) {
    return { imdbId, segments: segmentsCache.get(cacheKey) };
  }

  const url = `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&season=${episodeInfo.season}&episode=${episodeInfo.episode}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      segmentsCache.set(cacheKey, null);
      return { imdbId, segments: null };
    }
    const json = await res.json();
    const segments = SSAutoplay.normalizeIntroDbSegments(json);
    segmentsCache.set(cacheKey, segments);
    return { imdbId, segments };
  } catch {
    return { imdbId, segments: null };
  }
}

function readSyncSettings(defaults) {
  return new Promise((resolve) => {
    const fallbackToLocal = () => {
      try {
        chrome.storage.local.get(defaults, (localItems) => {
          if (chrome.runtime.lastError || !localItems) {
            resolve(defaults && typeof defaults === 'object' ? { ...defaults } : {});
            return;
          }
          resolve(localItems);
        });
      } catch {
        resolve(defaults && typeof defaults === 'object' ? { ...defaults } : {});
      }
    };

    if (!chrome.storage || !chrome.storage.sync) {
      fallbackToLocal();
      return;
    }

    try {
      chrome.storage.sync.get(defaults, (items) => {
        if (chrome.runtime.lastError || !items) {
          fallbackToLocal();
          return;
        }
        resolve(items);
      });
    } catch {
      fallbackToLocal();
    }
  });
}

function writeSyncSettings(values) {
  return new Promise((resolve) => {
    const fallbackToLocal = () => {
      try {
        chrome.storage.local.set(values, () => resolve());
      } catch {
        resolve();
      }
    };

    if (!chrome.storage || !chrome.storage.sync) {
      fallbackToLocal();
      return;
    }

    try {
      chrome.storage.sync.set(values, () => {
        if (chrome.runtime.lastError) {
          fallbackToLocal();
          return;
        }
        resolve();
      });
    } catch {
      fallbackToLocal();
    }
  });
}

async function getSettings() {
  const items = await readSyncSettings(SSAutoplay.DEFAULT_SETTINGS);
  return { ...SSAutoplay.DEFAULT_SETTINGS, ...items };
}

function getHostnameFromUrl(urlString) {
  if (!urlString) return '';
  try {
    return new URL(urlString).hostname;
  } catch {
    return '';
  }
}

function getOrCreateTabState(tabId) {
  if (!tabStates.has(tabId)) {
    tabStates.set(tabId, {
      url: '',
      supported: false,
      episodeInfo: null,
      videoFrameId: null,
      pipVideoTarget: null,
      videoStatus: null,
      lastUpdated: Date.now()
    });
  }
  return tabStates.get(tabId);
}

function cleanupPipForOpener(openerTabId) {
  pipSessions.delete(openerTabId);
  for (const [pipTabId, mappedOpener] of pipFrameTabToOpener.entries()) {
    if (mappedOpener === openerTabId) {
      pipFrameTabToOpener.delete(pipTabId);
    }
  }
  const state = tabStates.get(openerTabId);
  if (state) {
    state.pipVideoTarget = null;
  }
}

function resolveEffectiveTab(sender, settings) {
  const senderTabId = sender.tab ? sender.tab.id : null;
  const senderUrl = sender.tab ? sender.tab.url : '';
  if (senderTabId === null) {
    return { tabId: null, isPipFrame: false, supported: false };
  }

  const host = getHostnameFromUrl(senderUrl);
  if (SSAutoplay.isHostSupported(host, settings.customDomains)) {
    return { tabId: senderTabId, isPipFrame: false, supported: true };
  }

  if (pipFrameTabToOpener.has(senderTabId)) {
    const openerId = pipFrameTabToOpener.get(senderTabId);
    if (pipSessions.has(openerId)) {
      return { tabId: openerId, isPipFrame: true, supported: true };
    }
    pipFrameTabToOpener.delete(senderTabId);
  }

  // Fallback for newly spawned Document PiP window (tab URL is about:blank or hoster iframe URL)
  if (pipSessions.size > 0) {
    const latestOpenerId = getLatestPipOpenerId();
    if (latestOpenerId !== null) {
      if (senderTabId !== latestOpenerId) {
        pipFrameTabToOpener.set(senderTabId, latestOpenerId);
      }
      return { tabId: latestOpenerId, isPipFrame: true, supported: true };
    }
  }

  return { tabId: senderTabId, isPipFrame: false, supported: false };
}

async function updateBadgeForTab(tabId, tabUrl, settings) {
  if (!tabId || tabId < 0) return;
  const host = getHostnameFromUrl(tabUrl);
  const supported = SSAutoplay.isHostSupported(host, settings.customDomains);
  try {
    if (!supported) {
      await chrome.action.setBadgeText({ tabId, text: '' });
      return;
    }
    if (!settings.enabled) {
      await chrome.action.setBadgeText({ tabId, text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#64748b' });
      return;
    }
    if (pipSessions.has(tabId)) {
      await chrome.action.setBadgeText({ tabId, text: 'PiP' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#6366f1' });
      return;
    }
    await chrome.action.setBadgeText({ tabId, text: 'ON' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#22c55e' });
  } catch {}
}

function safeSendToFrame(tabId, frameId, payload) {
  return new Promise((resolve) => {
    if (typeof tabId !== 'number' || typeof frameId !== 'number') {
      resolve(null);
      return;
    }
    try {
      chrome.tabs.sendMessage(tabId, payload, { frameId }, (resp) => {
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

function safeBroadcastToTab(tabId, payload) {
  if (typeof tabId !== 'number') return;
  chrome.tabs.sendMessage(tabId, payload, () => {
    void chrome.runtime.lastError;
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await readSyncSettings(null);
  const merged = { ...SSAutoplay.DEFAULT_SETTINGS, ...(existing || {}) };
  await writeSyncSettings(merged);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureSessionLoaded();
  tabStates.delete(tabId);
  if (pipSessions.has(tabId)) {
    cleanupPipForOpener(tabId);
  }
  pipFrameTabToOpener.delete(tabId);
  persistSessionState();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureSessionLoaded();
  if (changeInfo.url || changeInfo.status === 'loading') {
    const state = getOrCreateTabState(tabId);
    const isRealPageLoad = changeInfo.status === 'loading';
    if (changeInfo.url) {
      state.url = changeInfo.url;
    }
    // Only wipe episodeInfo & frame references on a real page load when PiP is not managing this tab.
    // Calling history.pushState() inside loadNextEpisodeInPiP() fires changeInfo.url without status === 'loading'.
    if (isRealPageLoad && !pipSessions.has(tabId)) {
      state.episodeInfo = null;
      state.videoFrameId = null;
      state.videoStatus = null;
    }
    state.lastUpdated = Date.now();
    persistSessionState();
    const settings = await getSettings();
    await updateBadgeForTab(tabId, tab.url || changeInfo.url, settings);
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureSessionLoaded();
  try {
    const tab = await chrome.tabs.get(tabId);
    const settings = await getSettings();
    await updateBadgeForTab(tabId, tab.url, settings);
  } catch {}
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    await ensureSessionLoaded();
    const settings = await getSettings();
    const senderTabId = sender.tab ? sender.tab.id : null;
    const tabUrl = sender.tab ? sender.tab.url : '';

    switch (message.type) {
      case 'PIP_SESSION_STATE': {
        if (senderTabId === null) {
          sendResponse({ ok: false });
          break;
        }
        if (message.active) {
          pipSessions.set(senderTabId, {
            active: true,
            resumeTime: Number(message.resumeTime) || 0,
            updatedAt: Date.now()
          });
        } else {
          cleanupPipForOpener(senderTabId);
        }
        persistSessionState();
        await updateBadgeForTab(senderTabId, tabUrl, settings);
        sendResponse({ ok: true });
        break;
      }

      case 'GET_CURRENT_VIDEO_TIME': {
        if (senderTabId === null) {
          sendResponse({ currentTime: 0 });
          break;
        }
        const state = tabStates.get(senderTabId);
        sendResponse({ currentTime: state?.videoStatus?.currentTime || 0 });
        break;
      }

      case 'CHECK_TAB_ACTIVE': {
        const host = getHostnameFromUrl(tabUrl);
        const directSupported = SSAutoplay.isHostSupported(host, settings.customDomains);
        if (directSupported) {
          const active = Boolean(settings.enabled);
          const state = senderTabId !== null ? getOrCreateTabState(senderTabId) : null;
          if (state) {
            state.url = tabUrl;
            state.supported = true;
            persistSessionState();
          }
          if (senderTabId !== null && sender.frameId === 0) {
            await updateBadgeForTab(senderTabId, tabUrl, settings);
          }
          sendResponse({
            active,
            supported: true,
            isPipFrame: false,
            resumeTime: 0,
            settings,
            episodeInfo: state ? state.episodeInfo : null,
            isTopFrame: sender.frameId === 0
          });
          break;
        }

        const resolved = resolveEffectiveTab(sender, settings);
        if (resolved.isPipFrame && settings.enabled && resolved.tabId !== null) {
          const openerState = getOrCreateTabState(resolved.tabId);
          const pipSession = pipSessions.get(resolved.tabId);
          openerState.pipVideoTarget = { tabId: senderTabId, frameId: sender.frameId };
          const resumeTime = pipSession ? Number(pipSession.resumeTime) || 0 : 0;
          if (pipSession) {
            pipSession.resumeTime = 0;
          }
          persistSessionState();
          sendResponse({
            active: true,
            supported: true,
            isPipFrame: true,
            resumeTime,
            settings,
            episodeInfo: openerState.episodeInfo,
            isTopFrame: false
          });
          break;
        }

        sendResponse({
          active: false,
          supported: false,
          isPipFrame: false,
          resumeTime: 0,
          settings,
          episodeInfo: null,
          isTopFrame: sender.frameId === 0
        });
        break;
      }

      case 'EPISODE_INFO_UPDATE': {
        if (senderTabId === null) {
          sendResponse({ ok: false });
          break;
        }
        const state = getOrCreateTabState(senderTabId);
        state.url = tabUrl;
        state.supported = true;
        const incoming = message.episodeInfo || null;
        if (
          incoming &&
          Number.isFinite(incoming.season) &&
          Number.isFinite(incoming.episode) &&
          !incoming.segments
        ) {
          incoming.segments = null;
          incoming.introDbStatus = 'loading';
        }
        state.episodeInfo = incoming;
        state.lastUpdated = Date.now();
        persistSessionState();

        const pushToTargets = async (info) => {
          if (state.pipVideoTarget) {
            await safeSendToFrame(state.pipVideoTarget.tabId, state.pipVideoTarget.frameId, {
              type: 'EPISODE_INFO_PUSH',
              episodeInfo: info
            });
          }
          if (typeof state.videoFrameId === 'number') {
            await safeSendToFrame(senderTabId, state.videoFrameId, {
              type: 'EPISODE_INFO_PUSH',
              episodeInfo: info
            });
          }
        };

        await pushToTargets(state.episodeInfo);

        if (
          incoming &&
          Number.isFinite(incoming.season) &&
          Number.isFinite(incoming.episode)
        ) {
          const expectedSeason = incoming.season;
          const expectedEpisode = incoming.episode;
          fetchIntroDbSegments(incoming).then(async (result) => {
            const latestState = tabStates.get(senderTabId);
            if (
              !latestState ||
              !latestState.episodeInfo ||
              latestState.episodeInfo.season !== expectedSeason ||
              latestState.episodeInfo.episode !== expectedEpisode
            ) {
              return;
            }
            latestState.episodeInfo.imdbId = result.imdbId;
            latestState.episodeInfo.segments = result.segments;
            latestState.episodeInfo.introDbStatus = result.segments
              ? 'found'
              : result.imdbId
                ? 'not_found'
                : 'no_imdb';
            latestState.lastUpdated = Date.now();
            persistSessionState();
            await pushToTargets(latestState.episodeInfo);
          });
        }

        sendResponse({ ok: true });
        break;
      }

      case 'VIDEO_STATUS_UPDATE': {
        const resolved = resolveEffectiveTab(sender, settings);
        if (resolved.tabId === null) {
          sendResponse({ ok: false });
          break;
        }
        const state = getOrCreateTabState(resolved.tabId);
        if (resolved.isPipFrame && senderTabId !== null && typeof sender.frameId === 'number') {
          state.pipVideoTarget = { tabId: senderTabId, frameId: sender.frameId };
        } else if (typeof sender.frameId === 'number') {
          state.videoFrameId = sender.frameId;
        }
        state.videoStatus = message.status || null;
        state.lastUpdated = Date.now();
        persistSessionState();
        sendResponse({
          ok: true,
          episodeInfo: state.episodeInfo
        });
        break;
      }

      case 'REQUEST_NEXT_EPISODE': {
        const resolved = resolveEffectiveTab(sender, settings);
        let targetTabId = resolved.supported ? resolved.tabId : null;
        if (targetTabId === null && pipSessions.size > 0) {
          targetTabId = getLatestPipOpenerId();
        }
        if (targetTabId === null) {
          sendResponse({ ok: false });
          break;
        }
        const state = getOrCreateTabState(targetTabId);
        const hostResp = await safeSendToFrame(targetTabId, 0, {
          type: 'NAVIGATE_NEXT_EPISODE',
          reason: message.reason || 'auto'
        });
        if (hostResp && hostResp.navigated) {
          sendResponse({ ok: true, method: hostResp.inPiP ? 'pip-swap' : 'host' });
          break;
        }
        if (hostResp && hostResp.blockedByBingeLimit) {
          sendResponse({ ok: false, blockedByBingeLimit: true });
          break;
        }
        if (state.episodeInfo && state.episodeInfo.nextEpisodeUrl) {
          await chrome.tabs.update(targetTabId, { url: state.episodeInfo.nextEpisodeUrl });
          sendResponse({ ok: true, method: 'tabs.update' });
          break;
        }
        sendResponse({ ok: false, reason: 'no_next_episode' });
        break;
      }

      case 'GET_TAB_STATE': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!activeTab) {
          sendResponse({ supported: false, settings, tabState: null, tabUrl: '', pipActive: false });
          break;
        }
        const host = getHostnameFromUrl(activeTab.url);
        const supported = SSAutoplay.isHostSupported(host, settings.customDomains);
        if (supported) {
          const state = getOrCreateTabState(activeTab.id);
          if (!state.episodeInfo) {
            const liveResp = await safeSendToFrame(activeTab.id, 0, { type: 'GET_LIVE_EPISODE_INFO' });
            if (liveResp && liveResp.episodeInfo) {
              state.episodeInfo = liveResp.episodeInfo;
              persistSessionState();
            }
          }
          sendResponse({
            supported: true,
            controlledViaPiP: false,
            settings,
            tabId: activeTab.id,
            tabUrl: activeTab.url || '',
            tabState: state,
            pipActive: pipSessions.has(activeTab.id)
          });
          break;
        }

        if (pipSessions.size > 0) {
          const openerId = getLatestPipOpenerId();
          if (openerId !== null) {
            try {
              const openerTab = await chrome.tabs.get(openerId);
              const state = getOrCreateTabState(openerId);
              if (!state.episodeInfo) {
                const liveResp = await safeSendToFrame(openerId, 0, { type: 'GET_LIVE_EPISODE_INFO' });
                if (liveResp && liveResp.episodeInfo) {
                  state.episodeInfo = liveResp.episodeInfo;
                  persistSessionState();
                }
              }
              sendResponse({
                supported: true,
                controlledViaPiP: true,
                settings,
                tabId: openerId,
                tabUrl: openerTab.url || '',
                tabState: state,
                pipActive: true
              });
              break;
            } catch {
              cleanupPipForOpener(openerId);
              persistSessionState();
            }
          }
        }

        sendResponse({
          supported: false,
          controlledViaPiP: false,
          settings,
          tabId: activeTab.id,
          tabUrl: activeTab.url || '',
          tabState: null,
          pipActive: false
        });
        break;
      }

      case 'SETTINGS_UPDATED': {
        const nextSettings = { ...SSAutoplay.DEFAULT_SETTINGS, ...(message.settings || {}) };
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          if (!tab.id) continue;
          const host = getHostnameFromUrl(tab.url);
          const supported = SSAutoplay.isHostSupported(host, nextSettings.customDomains);
          const isPipTab = pipFrameTabToOpener.has(tab.id);
          await updateBadgeForTab(tab.id, tab.url, nextSettings);
          if (supported || isPipTab) {
            safeBroadcastToTab(tab.id, {
              type: 'SETTINGS_CHANGED',
              settings: nextSettings
            });
          }
        }
        sendResponse({ ok: true });
        break;
      }

      case 'POPUP_ACTION': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        let targetTabId = null;
        if (activeTab && activeTab.id) {
          const activeHost = getHostnameFromUrl(activeTab.url);
          if (SSAutoplay.isHostSupported(activeHost, settings.customDomains)) {
            targetTabId = activeTab.id;
          }
        }
        if (targetTabId === null && pipSessions.size > 0) {
          targetTabId = getLatestPipOpenerId();
        }
        if (targetTabId === null) {
          sendResponse({ ok: false });
          break;
        }
        const state = tabStates.get(targetTabId);
        if (message.action === 'nextEpisode') {
          const resp = await safeSendToFrame(targetTabId, 0, {
            type: 'NAVIGATE_NEXT_EPISODE',
            reason: 'popup'
          });
          if ((!resp || !resp.navigated) && state?.episodeInfo?.nextEpisodeUrl) {
            await chrome.tabs.update(targetTabId, { url: state.episodeInfo.nextEpisodeUrl });
          }
          sendResponse({ ok: true });
        } else if (message.action === 'toggleTheater') {
          await safeSendToFrame(targetTabId, 0, { type: 'TOGGLE_THEATER_MODE' });
          sendResponse({ ok: true });
        } else if (message.action === 'skipIntroNow') {
          if (state && state.pipVideoTarget) {
            await safeSendToFrame(state.pipVideoTarget.tabId, state.pipVideoTarget.frameId, {
              type: 'PLAYER_COMMAND',
              command: 'skipIntroNow'
            });
            sendResponse({ ok: true });
          } else if (state && typeof state.videoFrameId === 'number') {
            await safeSendToFrame(targetTabId, state.videoFrameId, {
              type: 'PLAYER_COMMAND',
              command: 'skipIntroNow'
            });
            sendResponse({ ok: true });
          } else {
            sendResponse({ ok: false });
          }
        } else if (message.action === 'startPipFromPopup') {
          await safeSendToFrame(targetTabId, 0, { type: 'HIGHLIGHT_PIP_LAUNCHER' });
          if (!pipSessions.has(targetTabId) && state && typeof state.videoFrameId === 'number') {
            await safeSendToFrame(targetTabId, state.videoFrameId, {
              type: 'PLAYER_COMMAND',
              command: 'enterClassicPiP'
            });
          }
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
        break;
      }

      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});

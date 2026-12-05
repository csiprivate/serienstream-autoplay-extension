(function () {
  'use strict';

  const SS = globalThis.SSAutoplay;
  if (!SS) return;

  let settings = { ...SS.DEFAULT_SETTINGS };
  let episodeInfo = null;
  let isPipFrame = false;
  let pendingResumeTime = 0;
  let resumeApplied = false;
  let classicPiPAttempted = false;
  let activeVideo = null;
  let lastVideoSrc = '';
  let hasPlayedEnough = false;
  let userPaused = false;
  let autoPlayAttempts = 0;
  let autoPlayRetryScheduled = false;
  let autoIntroSkipped = false;
  let autoNextTriggered = false;
  let autoNextCancelled = false;
  let introPillDismissed = false;
  let skippedSegments = new Set();
  let pillFirstShownAt = null;
  let toastTimer = null;
  let undoTargetTime = null;
  let countdownInterval = null;
  let countdownRemaining = 0;
  let lastStatusSentAt = 0;
  let lastButtonClickAt = 0;
  let overlayHost = null;
  let overlayShadow = null;

  const boundVideos = new WeakSet();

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

  function isInsideCaptcha(el) {
    if (!el) return true;
    return Boolean(
      el.closest(
        '[class*="captcha" i], [id*="captcha" i], [class*="turnstile" i], [id*="turnstile" i], [class*="recaptcha" i], [class*="hcaptcha" i]'
      )
    );
  }

  function findPrimaryVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestScore = -1;

    for (const video of videos) {
      const rect = video.getBoundingClientRect();
      if (rect.width < 150 || rect.height < 100) continue;
      if (window.getComputedStyle(video).display === 'none') continue;
      const areaScore = rect.width * rect.height;
      const durationScore = Number.isFinite(video.duration) && video.duration >= 45 ? 1000000 : 0;
      const score = durationScore + areaScore;
      if (score > bestScore) {
        best = video;
        bestScore = score;
      }
    }
    return best;
  }

  function ensureOverlay() {
    const mountTarget = document.fullscreenElement || document.body || document.documentElement;
    if (!mountTarget) return null;

    if (overlayHost && overlayHost.parentNode !== mountTarget) {
      mountTarget.appendChild(overlayHost);
    }

    if (overlayHost) return overlayShadow;

    overlayHost = document.createElement('div');
    overlayHost.id = 'ss-autoplay-player-overlay';
    if (isPipFrame) {
      overlayHost.classList.add('pip-compact');
    }
    overlayShadow = overlayHost.attachShadow({ mode: 'open' });
    overlayShadow.innerHTML = `
      <style>
        :host {
          all: initial;
        }
        .root {
          position: fixed;
          inset: 0;
          pointer-events: none;
          z-index: 2147483646;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .card {
          pointer-events: auto;
          position: fixed;
          right: 22px;
          bottom: 72px;
          width: 286px;
          background: rgba(15, 23, 42, 0.92);
          color: #f8fafc;
          border: 1px solid rgba(129, 140, 248, 0.45);
          border-radius: 14px;
          padding: 14px 16px;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
          backdrop-filter: blur(12px);
          display: none;
        }
        .card.visible {
          display: block;
          animation: ssFadeIn 0.2s ease-out;
        }
        .card-kicker {
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #a5b4fc;
          margin-bottom: 4px;
        }
        .card-title {
          font-size: 15px;
          font-weight: 700;
          margin-bottom: 3px;
        }
        .card-sub {
          font-size: 12px;
          color: #cbd5e1;
          margin-bottom: 10px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .progress-track {
          height: 4px;
          background: rgba(148, 163, 184, 0.25);
          border-radius: 999px;
          overflow: hidden;
          margin-bottom: 12px;
        }
        .progress-fill {
          height: 100%;
          width: 100%;
          background: linear-gradient(90deg, #6366f1, #a855f7);
          transition: width 0.25s linear;
        }
        .btn-row {
          display: flex;
          gap: 8px;
        }
        button {
          border: none;
          border-radius: 8px;
          padding: 8px 12px;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
          font-family: inherit;
        }
        .btn-primary {
          flex: 1;
          background: linear-gradient(135deg, #6366f1, #8b5cf6);
          color: #ffffff;
        }
        .btn-primary:hover {
          filter: brightness(1.1);
        }
        .btn-secondary {
          background: rgba(148, 163, 184, 0.18);
          color: #e2e8f0;
        }
        .btn-secondary:hover {
          background: rgba(148, 163, 184, 0.3);
        }
        .intro-pill-wrap {
          pointer-events: auto;
          position: fixed;
          right: 22px;
          bottom: 72px;
          background: rgba(15, 23, 42, 0.9);
          border: 1px solid rgba(129, 140, 248, 0.5);
          border-radius: 999px;
          backdrop-filter: blur(10px);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
          display: none;
          align-items: center;
          overflow: hidden;
        }
        .intro-pill-wrap.visible {
          display: inline-flex;
        }
        .intro-pill-skip {
          background: transparent;
          color: #f8fafc;
          border-radius: 0;
          padding: 9px 12px 9px 16px;
          font-size: 13px;
          font-weight: 600;
        }
        .intro-pill-skip:hover {
          background: rgba(99, 102, 241, 0.92);
        }
        .intro-pill-close {
          background: transparent;
          color: #94a3b8;
          border-left: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: 0;
          padding: 9px 11px 9px 9px;
          font-size: 14px;
          line-height: 1;
        }
        .intro-pill-close:hover {
          background: rgba(148, 163, 184, 0.22);
          color: #ffffff;
        }
        .unmute-pill {
          pointer-events: auto;
          position: fixed;
          top: 18px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(15, 23, 42, 0.9);
          color: #fde68a;
          border: 1px solid rgba(251, 191, 36, 0.5);
          border-radius: 999px;
          padding: 8px 16px;
          font-size: 12.5px;
          font-weight: 600;
          display: none;
        }
        .unmute-pill.visible {
          display: inline-block;
        }
        .toast {
          pointer-events: auto;
          position: fixed;
          top: 18px;
          right: 18px;
          background: rgba(15, 23, 42, 0.94);
          color: #e2e8f0;
          border: 1px solid rgba(129, 140, 248, 0.45);
          border-radius: 10px;
          padding: 8px 12px;
          font-size: 12.5px;
          display: none;
          align-items: center;
          gap: 10px;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        }
        .toast.visible {
          display: inline-flex;
        }
        .toast-undo {
          background: rgba(99, 102, 241, 0.28);
          color: #c7d2fe;
          border: 1px solid rgba(129, 140, 248, 0.55);
          border-radius: 6px;
          padding: 4px 8px;
          font-size: 11.5px;
          font-weight: 600;
        }
        .toast-undo:hover {
          background: rgba(99, 102, 241, 0.7);
          color: #ffffff;
        }
        .toast-undo[hidden] {
          display: none;
        }
        :host(.pip-compact) .card {
          width: 240px;
          right: 12px;
          bottom: 52px;
          padding: 10px 12px;
        }
        :host(.pip-compact) .intro-pill-wrap {
          right: 12px;
          bottom: 52px;
        }
        :host(.pip-compact) .intro-pill-skip {
          padding: 7px 10px 7px 12px;
          font-size: 12px;
        }
        :host(.pip-compact) .intro-pill-close {
          padding: 7px 9px 7px 7px;
          font-size: 13px;
        }
        @keyframes ssFadeIn {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
      </style>
      <div class="root">
        <button type="button" class="unmute-pill" id="unmute-pill">Audio blocked by browser – click to unmute</button>
        <div class="toast" id="player-toast">
          <span id="toast-text"></span>
          <button type="button" class="toast-undo" id="toast-undo" hidden>Undo</button>
        </div>
        <div class="intro-pill-wrap" id="intro-pill-wrap">
          <button type="button" class="intro-pill-skip" id="intro-pill-skip">Skip Intro (+85s)</button>
          <button type="button" class="intro-pill-close" id="intro-pill-close" title="Dismiss">×</button>
        </div>
        <div class="card" id="next-card">
          <div class="card-kicker" id="card-kicker">Next Episode</div>
          <div class="card-title" id="card-title">Starting in 3s…</div>
          <div class="card-sub" id="card-sub">Loading next episode</div>
          <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
          <div class="btn-row">
            <button type="button" class="btn-primary" id="btn-play-now">Play Now</button>
            <button type="button" class="btn-secondary" id="btn-cancel">Cancel</button>
          </div>
        </div>
      </div>
    `;

    overlayShadow.getElementById('btn-play-now').addEventListener('click', () => {
      triggerNextEpisode('manual-overlay');
    });

    overlayShadow.getElementById('btn-cancel').addEventListener('click', () => {
      cancelCountdown();
    });

    overlayShadow.getElementById('intro-pill-skip').addEventListener('click', () => {
      const segs = episodeInfo && episodeInfo.segments;
      if (
        segs &&
        segs.intro &&
        activeVideo &&
        Number.isFinite(activeVideo.duration) &&
        activeVideo.currentTime >= Math.max(0, segs.intro.start - 1) &&
        activeVideo.currentTime < segs.intro.end - 1
      ) {
        const from = activeVideo.currentTime;
        skippedSegments.add('intro');
        activeVideo.currentTime = Math.min(activeVideo.duration - 5, segs.intro.end);
        showPlayerToast('Intro skipped', from);
      } else {
        skipIntroByStep();
      }
      introPillDismissed = true;
      updateIntroPillVisibility();
    });

    overlayShadow.getElementById('intro-pill-close').addEventListener('click', () => {
      introPillDismissed = true;
      updateIntroPillVisibility();
    });

    overlayShadow.getElementById('toast-undo').addEventListener('click', () => {
      if (activeVideo && Number.isFinite(undoTargetTime)) {
        activeVideo.currentTime = undoTargetTime;
      }
      undoTargetTime = null;
      clearTimeout(toastTimer);
      overlayShadow.getElementById('player-toast').classList.remove('visible');
    });

    overlayShadow.getElementById('unmute-pill').addEventListener('click', () => {
      if (activeVideo) {
        activeVideo.muted = false;
        activeVideo.play().catch(() => {});
      }
      overlayShadow.getElementById('unmute-pill').classList.remove('visible');
    });

    mountTarget.appendChild(overlayHost);
    return overlayShadow;
  }

  function showPlayerToast(text, undoFromSeconds) {
    const shadow = ensureOverlay();
    if (!shadow) return;
    const toast = shadow.getElementById('player-toast');
    const textEl = shadow.getElementById('toast-text');
    const undoBtn = shadow.getElementById('toast-undo');

    clearTimeout(toastTimer);
    textEl.textContent = text;

    if (Number.isFinite(undoFromSeconds)) {
      undoTargetTime = undoFromSeconds;
      undoBtn.hidden = false;
    } else {
      undoTargetTime = null;
      undoBtn.hidden = true;
    }

    toast.classList.add('visible');
    const hideAfterMs = Number.isFinite(undoFromSeconds) ? 6000 : 3000;
    toastTimer = setTimeout(() => {
      toast.classList.remove('visible');
      undoBtn.hidden = true;
      undoTargetTime = null;
    }, hideAfterMs);
  }

  function updateIntroPillVisibility() {
    const shadow = overlayShadow;
    if (!shadow) return;
    const pillWrap = shadow.getElementById('intro-pill-wrap');
    const pillSkip = shadow.getElementById('intro-pill-skip');
    const step = Number(settings.introSkipStepSeconds) || 85;
    const segs = episodeInfo && episodeInfo.segments;

    if (
      segs &&
      segs.intro &&
      activeVideo &&
      activeVideo.currentTime >= Math.max(0, segs.intro.start - 1) &&
      activeVideo.currentTime < segs.intro.end - 1
    ) {
      pillSkip.textContent = 'Skip Intro';
    } else {
      pillSkip.textContent = `Skip Intro (+${step}s)`;
    }

    const nextCardVisible = shadow.getElementById('next-card').classList.contains('visible');
    const isPlayingVideo = Boolean(
      settings.enabled &&
      settings.showIntroSkipButton &&
      !nextCardVisible &&
      activeVideo &&
      !activeVideo.paused
    );

    const pillShownSeconds = pillFirstShownAt ? (Date.now() - pillFirstShownAt) / 1000 : 0;
    const show =
      isPlayingVideo &&
      SS.shouldShowIntroPill({
        currentTime: activeVideo.currentTime,
        duration: activeVideo.duration,
        segments: segs || null,
        skippedKeys: Array.from(skippedSegments),
        dismissed: introPillDismissed,
        stepSeconds: step,
        pillShownSeconds
      });

    if (show && pillFirstShownAt === null) {
      pillFirstShownAt = Date.now();
    }
    pillWrap.classList.toggle('visible', Boolean(show));
  }

  function skipIntroByStep() {
    if (!activeVideo || !Number.isFinite(activeVideo.duration)) return false;
    const step = Math.max(5, Number(settings.introSkipStepSeconds) || 85);
    const targetTime = Math.min(activeVideo.duration - 10, activeVideo.currentTime + step);
    if (targetTime > activeVideo.currentTime) {
      activeVideo.currentTime = targetTime;
      showPlayerToast(`Skipped +${step}s`);
      return true;
    }
    return false;
  }

  function cancelCountdown() {
    clearInterval(countdownInterval);
    countdownInterval = null;
    autoNextCancelled = true;
    autoNextTriggered = false;
    if (overlayShadow) {
      overlayShadow.getElementById('next-card').classList.remove('visible');
    }
    updateIntroPillVisibility();
  }

  function canAutoAdvance() {
    if (episodeInfo && episodeInfo.nextEpisodeUrl === null) {
      return false;
    }
    return true;
  }

  async function triggerNextEpisode(reason) {
    clearInterval(countdownInterval);
    countdownInterval = null;
    autoNextTriggered = true;
    if (overlayShadow) {
      overlayShadow.getElementById('next-card').classList.remove('visible');
    }
    const resp = await sendMsg({ type: 'REQUEST_NEXT_EPISODE', reason });
    if (resp && resp.blockedByBingeLimit) {
      showPlayerToast('Binge limit reached – paused');
    } else if (!resp || !resp.ok) {
      autoNextTriggered = false;
      showPlayerToast('Could not load next episode');
    }
  }

  function startCountdown() {
    if (autoNextTriggered || autoNextCancelled || countdownInterval) return;

    const totalSeconds = Math.max(0, Number(settings.countdownSeconds) || 0);
    if (totalSeconds === 0) {
      triggerNextEpisode('instant');
      return;
    }

    const shadow = ensureOverlay();
    if (!shadow) {
      triggerNextEpisode('no-overlay');
      return;
    }

    autoNextTriggered = true;
    countdownRemaining = totalSeconds;

    const card = shadow.getElementById('next-card');
    const titleEl = shadow.getElementById('card-title');
    const subEl = shadow.getElementById('card-sub');
    const fillEl = shadow.getElementById('progress-fill');

    const series = episodeInfo && episodeInfo.seriesTitle ? episodeInfo.seriesTitle : 'Next Episode';
    const nextLabel = episodeInfo && episodeInfo.nextLabel ? episodeInfo.nextLabel : 'Loading…';
    shadow.getElementById('card-kicker').textContent = series;
    subEl.textContent = nextLabel;

    const renderTick = () => {
      titleEl.textContent = `Next episode in ${countdownRemaining}s`;
      const pct = Math.max(0, Math.min(100, (countdownRemaining / totalSeconds) * 100));
      fillEl.style.width = `${pct}%`;
    };

    renderTick();
    card.classList.add('visible');
    updateIntroPillVisibility();

    countdownInterval = setInterval(() => {
      countdownRemaining -= 1;
      if (countdownRemaining <= 0) {
        triggerNextEpisode('countdown');
      } else {
        renderTick();
      }
    }, 1000);
  }

  async function tryAutoPlay(video) {
    if (!settings.enabled || !settings.autoPlay || userPaused) return;
    if (!video.paused || video.currentTime > 3) return;
    if (autoPlayAttempts >= 4) return;

    autoPlayAttempts += 1;

    if (!autoPlayRetryScheduled) {
      autoPlayRetryScheduled = true;
      for (const delay of [700, 1600, 3000]) {
        setTimeout(() => {
          if (video === activeVideo && video.paused && !userPaused && autoPlayAttempts < 4) {
            tryAutoPlay(video);
          }
        }, delay);
      }
    }

    try {
      await video.play();
      return;
    } catch {}

    const playSelectors = [
      '.jw-icon-display',
      '.plyr__control--overlaid',
      '.vjs-big-play-button',
      '.fp-play',
      '.play-button',
      'button[aria-label*="Play" i]',
      'button[aria-label*="Abspielen" i]'
    ];
    for (const sel of playSelectors) {
      const btn = document.querySelector(sel);
      if (btn && isElementVisible(btn) && !isInsideCaptcha(btn)) {
        btn.click();
        break;
      }
    }

    if (autoPlayAttempts >= 2) {
      setTimeout(async () => {
        if (!video.paused) return;
        try {
          video.muted = true;
          await video.play();
          const shadow = ensureOverlay();
          if (shadow) {
            shadow.getElementById('unmute-pill').classList.add('visible');
          }
        } catch {}
      }, 350);
    }
  }

  async function reportVideoStatus(video, force) {
    const now = Date.now();
    if (!force && now - lastStatusSentAt < 2000) return;
    lastStatusSentAt = now;

    const status = {
      hasVideo: Boolean(video),
      playing: Boolean(video && !video.paused && !video.ended),
      currentTime: video ? Math.floor(video.currentTime || 0) : 0,
      duration: video && Number.isFinite(video.duration) ? Math.floor(video.duration) : 0
    };

    const resp = await sendMsg({ type: 'VIDEO_STATUS_UPDATE', status });
    if (resp && resp.episodeInfo) {
      episodeInfo = resp.episodeInfo;
    }
  }

  function setupNativeAutoPiP(video) {
    if (!video || !settings.enabled || !settings.autoPiP) return;
    try {
      video.disablePictureInPicture = false;
      video.removeAttribute('disablepictureinpicture');
      video.autoPictureInPicture = true;
    } catch {}
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('enterpictureinpicture', async () => {
          if (
            activeVideo &&
            typeof activeVideo.requestPictureInPicture === 'function' &&
            !document.pictureInPictureElement &&
            document.pictureInPictureEnabled
          ) {
            try {
              await activeVideo.requestPictureInPicture();
            } catch {}
          }
        });
      } catch {}
    }
  }

  function resetEpisodePlaybackState() {
    hasPlayedEnough = false;
    userPaused = false;
    autoPlayAttempts = 0;
    autoPlayRetryScheduled = false;
    autoIntroSkipped = false;
    autoNextTriggered = false;
    autoNextCancelled = false;
    introPillDismissed = false;
    classicPiPAttempted = false;
    skippedSegments.clear();
    pillFirstShownAt = null;
    undoTargetTime = null;
    clearTimeout(toastTimer);
    clearInterval(countdownInterval);
    countdownInterval = null;
    if (overlayShadow) {
      overlayShadow.getElementById('next-card').classList.remove('visible');
      overlayShadow.getElementById('unmute-pill').classList.remove('visible');
      overlayShadow.getElementById('intro-pill-wrap').classList.remove('visible');
      overlayShadow.getElementById('player-toast').classList.remove('visible');
    }
  }

  function bindVideo(video) {
    if (!video || boundVideos.has(video)) return;
    boundVideos.add(video);

    video.addEventListener('loadedmetadata', () => {
      const src = video.currentSrc || video.src || '';
      if (src && src !== lastVideoSrc) {
        lastVideoSrc = src;
        resetEpisodePlaybackState();
      }
      if (
        pendingResumeTime > 5 &&
        !resumeApplied &&
        Number.isFinite(video.duration) &&
        pendingResumeTime < video.duration - 15
      ) {
        resumeApplied = true;
        video.currentTime = pendingResumeTime;
      }
      setupNativeAutoPiP(video);
      tryAutoPlay(video);
      reportVideoStatus(video, true);
    });

    video.addEventListener('canplay', () => {
      tryAutoPlay(video);
    });

    video.addEventListener('playing', () => {
      if (overlayShadow && !video.muted) {
        overlayShadow.getElementById('unmute-pill').classList.remove('visible');
      }
      setupNativeAutoPiP(video);
      if (
        settings.enabled &&
        settings.autoPiP &&
        !isPipFrame &&
        !classicPiPAttempted &&
        typeof video.requestPictureInPicture === 'function' &&
        !document.pictureInPictureElement &&
        document.pictureInPictureEnabled
      ) {
        classicPiPAttempted = true;
        video.requestPictureInPicture().catch(() => {});
      }
      reportVideoStatus(video, true);
    });

    video.addEventListener('pause', () => {
      const nearEnd =
        Number.isFinite(video.duration) &&
        video.duration >= 45 &&
        video.duration - video.currentTime <= 2.5;
      if (nearEnd) {
        if (
          settings.enabled &&
          settings.autoNext &&
          !autoNextCancelled &&
          !autoNextTriggered &&
          hasPlayedEnough &&
          canAutoAdvance()
        ) {
          startCountdown();
        }
      } else if (!video.ended && video.currentTime > 1 && video.duration - video.currentTime > 5) {
        userPaused = true;
      }
      reportVideoStatus(video, true);
    });

    video.addEventListener('timeupdate', () => {
      if (video.currentTime >= 10) {
        hasPlayedEnough = true;
      }

      const segs = episodeInfo ? episodeInfo.segments : null;
      if (settings.enabled && segs && !video.paused) {
        const segDecision = SS.evaluateSegmentSkip({
          currentTime: video.currentTime,
          duration: video.duration,
          segments: segs,
          skippedKeys: Array.from(skippedSegments),
          skipIntroRecap: Boolean(settings.skipIntroButtons),
          autoNext: Boolean(
            settings.autoNext &&
              !autoNextCancelled &&
              !autoNextTriggered &&
              canAutoAdvance()
          ),
          hasPlayedEnough
        });

        if (segDecision && segDecision.action === 'seek') {
          skippedSegments.add(segDecision.kind);
          video.currentTime = segDecision.to;
          const label =
            segDecision.kind === 'recap'
              ? 'Recap skipped automatically'
              : 'Intro skipped automatically';
          showPlayerToast(label, segDecision.from);
          updateIntroPillVisibility();
        } else if (segDecision && segDecision.action === 'next') {
          startCountdown();
        }
      }

      const hasIntroDbIntroInfo = Boolean(segs && (segs.intro || segs.noIntro));
      if (
        !hasIntroDbIntroInfo &&
        settings.enabled &&
        Number(settings.autoSkipIntroSeconds) > 0 &&
        !autoIntroSkipped &&
        !video.paused &&
        Number.isFinite(video.duration) &&
        video.duration >= 120 &&
        video.currentTime >= 1 &&
        video.currentTime < 15
      ) {
        autoIntroSkipped = true;
        const skipSec = Number(settings.autoSkipIntroSeconds);
        const dest = Math.min(video.duration - 10, video.currentTime + skipSec);
        if (dest > video.currentTime) {
          const from = video.currentTime;
          video.currentTime = dest;
          showPlayerToast(`Intro skipped automatically (+${skipSec}s)`, from);
        }
      }

      updateIntroPillVisibility();
      reportVideoStatus(video, false);

      if (
        settings.enabled &&
        settings.autoNext &&
        !autoNextCancelled &&
        !autoNextTriggered &&
        canAutoAdvance() &&
        SS.shouldTriggerAutoNext({
          currentTime: video.currentTime,
          duration: video.duration,
          ended: video.ended,
          outroSkipSeconds: Number(settings.outroSkipSeconds) || 0,
          hasPlayedEnough
        })
      ) {
        startCountdown();
      }
    });

    video.addEventListener('ended', () => {
      reportVideoStatus(video, true);
      if (
        settings.enabled &&
        settings.autoNext &&
        !autoNextCancelled &&
        !autoNextTriggered &&
        canAutoAdvance() &&
        SS.shouldTriggerAutoNext({
          currentTime: video.currentTime,
          duration: video.duration,
          ended: true,
          outroSkipSeconds: Number(settings.outroSkipSeconds) || 0,
          hasPlayedEnough
        })
      ) {
        startCountdown();
      }
    });

    if (video.readyState >= 1) {
      if (
        pendingResumeTime > 5 &&
        !resumeApplied &&
        Number.isFinite(video.duration) &&
        pendingResumeTime < video.duration - 15
      ) {
        resumeApplied = true;
        video.currentTime = pendingResumeTime;
      }
      setupNativeAutoPiP(video);
      tryAutoPlay(video);
      reportVideoStatus(video, true);
    }
  }

  function scanPlayerButtons() {
    if (!settings.enabled) return;
    const now = Date.now();
    if (now - lastButtonClickAt < 2500) return;

    const skipPattern =
      /^(skip\s*(intro|recap|opening|op|ed|credits)|intro\s*überspringen|rückblick\s*überspringen|vorspann\s*überspringen)$/i;
    const stillWatchingPattern =
      /^(continue\s*watching|yes,?\s*i'?m\s*still\s*watching|weiter\s*schauen|weiterschauen|ja,?\s*ich\s*schaue\s*noch|fortsetzen)$/i;
    const nativeNextPattern =
      /^(next\s*episode|nächste\s*(folge|episode)|play\s*next)$/i;

    const elements = document.querySelectorAll('button, [role="button"], a');
    for (const el of elements) {
      if (!isElementVisible(el) || isInsideCaptcha(el)) continue;
      if (overlayHost && overlayHost.contains(el)) continue;

      const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
      if (!text || text.length > 50) continue;

      if (settings.skipIntroButtons && skipPattern.test(text)) {
        lastButtonClickAt = now;
        el.click();
        showPlayerToast('Intro / Recap skipped');
        return;
      }
      if (settings.confirmStillWatching && stillWatchingPattern.test(text)) {
        lastButtonClickAt = now;
        el.click();
        return;
      }
      if (settings.autoNext && nativeNextPattern.test(text)) {
        lastButtonClickAt = now;
        el.click();
        return;
      }
    }
  }

  function refreshVideoDetection() {
    const found = findPrimaryVideo();
    if (found && found !== activeVideo) {
      activeVideo = found;
      bindVideo(found);
      ensureOverlay();
    }
  }

  async function init() {
    const resp = await sendMsg({ type: 'CHECK_TAB_ACTIVE' });
    if (!resp || !resp.active) {
      return;
    }

    settings = { ...SS.DEFAULT_SETTINGS, ...(resp.settings || {}) };
    episodeInfo = resp.episodeInfo || null;
    isPipFrame = Boolean(resp.isPipFrame);
    pendingResumeTime = Number(resp.resumeTime) || 0;

    refreshVideoDetection();

    const observer = new MutationObserver(() => {
      refreshVideoDetection();
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    setInterval(() => {
      refreshVideoDetection();
      scanPlayerButtons();
      updateIntroPillVisibility();
    }, 1200);

    document.addEventListener('fullscreenchange', () => {
      if (overlayHost) {
        ensureOverlay();
      }
    });

    document.addEventListener('keydown', (ev) => {
      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      const isEditable =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement && document.activeElement.isContentEditable);
      if (isEditable) return;

      if (ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
        if (ev.key.toLowerCase() === 'n') {
          ev.preventDefault();
          triggerNextEpisode('shortcut');
        } else if (ev.key.toLowerCase() === 's') {
          ev.preventDefault();
          skipIntroByStep();
        }
      }
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return false;
      if (message.type === 'SETTINGS_CHANGED') {
        settings = { ...SS.DEFAULT_SETTINGS, ...(message.settings || {}) };
        updateIntroPillVisibility();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'EPISODE_INFO_PUSH') {
        episodeInfo = message.episodeInfo || null;
        updateIntroPillVisibility();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'PLAYER_COMMAND') {
        if (message.command === 'skipIntroNow') {
          const ok = skipIntroByStep();
          sendResponse({ ok });
          return false;
        }
        if (message.command === 'enterClassicPiP') {
          if (
            activeVideo &&
            typeof activeVideo.requestPictureInPicture === 'function' &&
            document.pictureInPictureEnabled
          ) {
            if (document.pictureInPictureElement && typeof document.exitPictureInPicture === 'function') {
              document.exitPictureInPicture().catch(() => {});
            } else {
              activeVideo.requestPictureInPicture().catch(() => {});
            }
            sendResponse({ ok: true });
            return false;
          }
          sendResponse({ ok: false });
          return false;
        }
      }
      return false;
    });
  }

  init();
})();

'use strict';

// Bottom-left sidebar repository update entry shared across Powertools and standalone desktop builds.
(() => {
  if (typeof window === 'undefined' || window !== window.top) return;
  if (globalThis.__agyLabUpdaterUiInstalled) return;
  const ui = globalThis.__agyLabUi;
  const api = ui?.createLabApi?.();
  if (!ui || !api || typeof api.checkForUpdates !== 'function') return;
  globalThis.__agyLabUpdaterUiInstalled = true;

  const { el, svgIcon, makeText } = ui;
  const SYNC_ICON = [
    'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
    'M3 3v5h5',
    'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16',
    'M16 16h5v5',
  ];
  const DOWNLOAD_ICON = [
    'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4',
    'M7 10l5 5 5-5',
    'M12 15V3',
  ];
  const RESTART_ICON = [
    'M23 4v6h-6',
    'M20.49 15a9 9 0 1 1-2.12-9.36L23 10',
  ];

  let state = { type: 'idle', version: null, waitingTargetAg: null, currentLabVersion: null };
  let wrapEl = null;
  let buttonEl = null;
  let iconWrapEl = null;
  let labelEl = null;
  let badgeEl = null;
  let syncPending = false;

  function currentLang() {
    const htmlLang = String(document.documentElement?.lang || '').trim();
    if (/^zh\b/i.test(htmlLang)) return htmlLang;
    const nav = String(navigator.language || '').trim();
    if (/^zh\b/i.test(nav)) return nav;
    return htmlLang || nav || 'zh-CN';
  }

  function formatView(snapshot) {
    const txt = makeText(currentLang());
    const version = snapshot?.version || '';
    const waitingAg = snapshot?.waitingTargetAg || '';
    const curVer = snapshot?.currentLabVersion ? `v${snapshot.currentLabVersion}` : '';
    switch (snapshot?.type) {
      case 'checking for updates':
        return {
          label: txt('正在检查更新…', 'Checking updates…'),
          badge: '',
          tone: 'busy',
          spinning: true,
          disabled: true,
          icon: SYNC_ICON,
          title: txt('正在检查 Mikewang0801/Antigravity-Lab 仓库更新', 'Checking Mikewang0801/Antigravity-Lab updates'),
        };
      case 'downloaded':
        return {
          label: version ? txt(`发现新版本 ${version}`, `Update ${version}`) : txt('发现可用更新', 'Update available'),
          badge: txt('更新', 'Update'),
          tone: 'available',
          spinning: false,
          disabled: false,
          icon: DOWNLOAD_ICON,
          title: txt('点击下载并构建覆盖更新', 'Click to download, build, and overwrite with the update'),
        };
      case 'downloading':
        return {
          label: txt('正在下载更新…', 'Downloading…'),
          badge: version,
          tone: 'busy',
          spinning: true,
          disabled: false,
          icon: SYNC_ICON,
          title: txt('正在下载更新包（点击可查看或取消）', 'Downloading update (click for status or cancel)'),
        };
      case 'updating':
        return {
          label: txt('正在构建更新…', 'Building…'),
          badge: version,
          tone: 'busy',
          spinning: true,
          disabled: false,
          icon: SYNC_ICON,
          title: txt('正在基于本机原版重建（点击可查看或取消）', 'Rebuilding from local Antigravity (click for status or cancel)'),
        };
      case 'ready':
        return {
          label: version ? txt(`重启以更新 (${version})`, `Restart to update (${version})`) : txt('重启以更新', 'Restart to update'),
          badge: txt('就绪', 'Ready'),
          tone: 'ready',
          spinning: false,
          disabled: false,
          icon: RESTART_ICON,
          title: txt('更新已构建完成，点击立即重启并覆盖安装', 'Update ready; click to restart and overwrite installation'),
        };
      case 'waiting-official':
        return {
          label: waitingAg ? txt(`等待原版升级 (${waitingAg})…`, `Waiting official (${waitingAg})…`) : txt('等待原版升级…', 'Waiting official…'),
          badge: '',
          tone: 'warning',
          spinning: false,
          disabled: false,
          icon: SYNC_ICON,
          title: txt('正在等待本机原版 Antigravity 升级完成', 'Waiting for official Antigravity upgrade'),
        };
      default:
        return {
          label: txt('检查仓库更新', 'Check repo updates'),
          badge: curVer,
          tone: 'idle',
          spinning: false,
          disabled: false,
          icon: SYNC_ICON,
          title: txt('检查 Mikewang0801/Antigravity-Lab 仓库更新并覆盖安装', 'Check Mikewang0801/Antigravity-Lab updates'),
        };
    }
  }

  function renderButton() {
    if (!buttonEl || !iconWrapEl || !labelEl || !badgeEl) return;
    const view = formatView(state);
    buttonEl.disabled = view.disabled;
    buttonEl.title = view.title;
    buttonEl.setAttribute('aria-label', view.label);
    buttonEl.dataset.tone = view.tone;
    iconWrapEl.dataset.spinning = view.spinning ? 'true' : 'false';
    iconWrapEl.replaceChildren(svgIcon(view.icon, 15));
    labelEl.textContent = view.label;
    badgeEl.textContent = view.badge;
    badgeEl.hidden = !view.badge;
  }

  function ensureButton() {
    if (!wrapEl) {
      iconWrapEl = el('span', { className: 'agy-lab-sidebar-update-icon' }, svgIcon(SYNC_ICON, 15));
      labelEl = el('span', { className: 'agy-lab-sidebar-update-label truncate' });
      badgeEl = el('span', { className: 'agy-lab-sidebar-update-badge', hidden: true });
      buttonEl = el('button', {
        type: 'button',
        className: 'agy-lab-sidebar-update-btn flex w-full items-center justify-start h-8 min-w-0 gap-1.5 px-2 py-1 rounded-lg text-secondary-foreground hover:bg-sidebar-muted transition-colors duration-150',
        dataset: { testid: 'agy-lab-sidebar-update-btn' },
        onClick: () => {
          void api.checkForUpdates?.();
        },
      }, iconWrapEl, labelEl, badgeEl);
      wrapEl = el('span', {
        className: 'agy-lab-sidebar-update-wrap block w-full',
        dataset: { agyLabRoot: 'sidebar-update' },
      }, buttonEl);
      renderButton();
    }

    const settingsBtn = document.querySelector('[data-testid="settings-button"]');
    if (!settingsBtn?.parentElement) return;
    let anchor = settingsBtn;
    let parent = settingsBtn.parentElement;
    while (parent?.parentElement && parent !== document.body && parent !== document.documentElement) {
      const style = globalThis.getComputedStyle?.(parent);
      if (style && /^(inline-)?flex$/.test(style.display) && /^row(-reverse)?$/.test(style.flexDirection)) {
        anchor = parent;
        parent = parent.parentElement;
        continue;
      }
      break;
    }
    if (!parent || wrapEl.parentElement === parent && wrapEl.nextSibling === anchor) return;
    parent.insertBefore(wrapEl, anchor);
  }

  function scheduleEnsure() {
    if (syncPending) return;
    syncPending = true;
    queueMicrotask(() => {
      syncPending = false;
      ensureButton();
    });
  }

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    state = { ...state, ...next };
    renderButton();
  }

  api.onUpdateStateChange?.(applyState);
  void api.updateState?.().then(applyState).catch(() => {});

  const observer = new MutationObserver(() => {
    scheduleEnsure();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  ensureButton();
})();

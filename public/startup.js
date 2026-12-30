(() => {
  const surface = document.getElementById('startup-loading');
  const message = document.getElementById('startup-message');
  const retry = document.getElementById('startup-retry');
  const started = performance.now();
  let complete = false;
  const closeDuringLoad = () => {
    if (!window.kapEditor) {
      void window.kapHostCloseApproved?.();
    }
  };
  // The desktop owns a captionless HWND before the editor bundle loads.
  // Provide controls during startup and keep them available on a load error.
  if (typeof window.kapHostWindowCommand === 'function') {
    const bar = document.createElement('div');
    bar.className = 'startup-window';
    const drag = document.createElement('div');
    drag.onpointerdown = (event) => {
      if (event.button === 0) {
        void window.kapHostWindowCommand('drag');
      }
    };
    bar.append(drag);
    for (const [action, label, path] of [
      ['minimize', '最小化', 'M1 6.5h10'],
      ['close', '关闭', 'M2 2l8 8M10 2l-8 8'],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML =
        '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" aria-hidden="true"><path d="' +
        path +
        '"/></svg>';
      button.onclick = () => void window.kapHostWindowCommand(action);
      bar.append(button);
    }
    surface.append(bar);
    // If the module has not loaded yet, no edit session exists to save.
    // Once booted, the editor's own dirty-project confirmation takes over.
    window.addEventListener('kap-host-close-request', closeDuringLoad);
  }
  retry.addEventListener('click', () => location.reload());
  const slow = setTimeout(() => {
    if (complete) {
      return;
    }
    surface.classList.add('is-slow');
    message.textContent = '载入时间较长，请稍候或重新载入';
    retry.hidden = false;
  }, 25000);
  window.__KAP_STARTUP__ = {
    step(text) {
      if (!complete) {
        message.textContent = text;
        surface.classList.remove('is-slow');
      }
    },
    fail(reason) {
      if (complete) {
        return;
      }
      clearTimeout(slow);
      surface.classList.add('is-error');
      message.textContent = reason || '载入失败，请重新打开编辑器';
      retry.hidden = false;
    },
    ready() {
      if (complete) {
        return;
      }
      window.removeEventListener('kap-host-close-request', closeDuringLoad);
      complete = true;
      clearTimeout(slow);
      message.textContent = '准备就绪';
      const delay = matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : Math.max(0, 450 - (performance.now() - started));
      setTimeout(() => {
        surface.classList.add('is-ready');
        setTimeout(() => surface.remove(), 320);
      }, delay);
    },
  };
  addEventListener(
    'error',
    (event) => {
      if (complete) {
        return;
      }
      if (event.target?.tagName === 'SCRIPT') {
        window.__KAP_STARTUP__.fail('编辑器资源载入失败，请检查安装目录后重试');
      } else if (event.message) {
        window.__KAP_STARTUP__.fail('初始化失败：' + event.message);
      }
    },
    true,
  );
  addEventListener('unhandledrejection', (event) => {
    if (!complete) {
      window.__KAP_STARTUP__.fail('初始化失败：' + (event.reason?.message || String(event.reason)));
    }
  });
})();

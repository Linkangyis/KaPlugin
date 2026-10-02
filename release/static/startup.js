(() => {
  const surface = document.getElementById('startup-loading');
  const message = document.getElementById('startup-message');
  const retry = document.getElementById('startup-retry');
  const started = performance.now();
  let complete = false;
  retry.addEventListener('click', () => location.reload());
  const slow = setTimeout(() => {
    if (complete) return;
    surface.classList.add('is-slow');
    message.textContent = '载入时间较长，请稍候或重新载入';
    retry.hidden = false;
  }, 25000);
  window.__KAP_STARTUP__ = {
    step(text) { if (!complete) { message.textContent = text; surface.classList.remove('is-slow'); } },
    fail(reason) {
      if (complete) return;
      clearTimeout(slow); surface.classList.add('is-error');
      message.textContent = reason || '载入失败，请重新打开编辑器'; retry.hidden = false;
    },
    ready() {
      if (complete) return;
      complete = true; clearTimeout(slow); message.textContent = '准备就绪';
      const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.max(0, 450 - (performance.now() - started));
      setTimeout(() => { surface.classList.add('is-ready'); setTimeout(() => surface.remove(), 320); }, delay);
    },
  };
  addEventListener('error', event => {
    if (complete) return;
    if (event.target?.tagName === 'SCRIPT') window.__KAP_STARTUP__.fail('编辑器资源载入失败，请检查安装目录后重试');
    else if (event.message) window.__KAP_STARTUP__.fail('初始化失败：' + event.message);
  }, true);
  addEventListener('unhandledrejection', event => {
    if (!complete) window.__KAP_STARTUP__.fail('初始化失败：' + (event.reason?.message || String(event.reason)));
  });
})();

// Correct Android Chrome's desktop-site layout viewport on narrow touch devices.
(() => {
  try {
    const viewportMeta = document.querySelector('meta[name="viewport"]');
    const screenWidth = Math.round(Number(window.screen && window.screen.width) || 0);
    const layoutWidth = Math.round(Number(window.innerWidth) || 0);
    const coarsePointer = Boolean(
      (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
      (navigator.maxTouchPoints > 0)
    );
    if (viewportMeta && coarsePointer && screenWidth >= 320 &&
        screenWidth <= 650 && layoutWidth > screenWidth * 1.4) {
      viewportMeta.setAttribute(
        "content",
        "width=" + screenWidth + ", initial-scale=1.0, viewport-fit=cover"
      );
      document.documentElement.classList.add("nkj-touch-viewport-corrected");
    }
  } catch (_) {
    // Preserve the default viewport if a browser blocks dynamic viewport updates.
  }
})();

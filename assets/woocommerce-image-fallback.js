(function () {
  "use strict";

  function usePlaceholder(image) {
    if (!image || image.dataset.growsearchPlaceholderFallback) return;
    const owner = image.closest("[data-growsearch-placeholder]");
    const placeholder = owner?.dataset.growsearchPlaceholder;
    if (!placeholder) return;
    image.dataset.growsearchPlaceholderFallback = "true";
    if (image.src !== placeholder) image.src = placeholder;
  }

  function watch(image) {
    // A cached 404 can finish before an image error event reaches the capture listener.
    if (image.complete && image.naturalWidth === 0) usePlaceholder(image);
  }

  function start() {
    document.querySelectorAll("[data-growsearch-placeholder] img").forEach(watch);
    document.addEventListener(
      "error",
      (event) => {
        const image = event.target;
        if (image?.matches?.("img") && image.closest("[data-growsearch-placeholder]"))
          usePlaceholder(image);
      },
      true,
    );
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start);
  else start();
})();

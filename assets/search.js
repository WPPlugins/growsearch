(function () {
  "use strict";

  function safeUrl(value) {
    try {
      const url = new URL(value, location.href);
      return ["https:", "http:"].includes(url.protocol) &&
        !url.username &&
        !url.password
        ? url.href
        : null;
    } catch {
      return null;
    }
  }

  function init(root) {
    if (root.dataset.initialized) return;
    root.dataset.initialized = "true";
    const input = root.querySelector('input[type="search"]');
    const results = root.querySelector(".growsearch__results");
    const status = root.querySelector(".growsearch__status");
    const form = root.querySelector("form");
    const placeholderImage = root.dataset.growsearchPlaceholder
      ? safeUrl(root.dataset.growsearchPlaceholder)
      : null;
    let timer;
    let controller;
    let sequence = 0;
    let composing = false;

    function render(products) {
      const fragment = document.createDocumentFragment();
      for (const product of products) {
        const url = safeUrl(product.url);
        if (!url || new URL(url).origin !== location.origin) continue;
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = url;
        const imageUrl = product.imageUrl && safeUrl(product.imageUrl);
        if (imageUrl) {
          const image = document.createElement("img");
          image.src = imageUrl;
          image.alt = "";
          image.loading = "lazy";
          image.width = 160;
          image.height = 160;
          const usePlaceholder = () => {
            if (!placeholderImage || image.dataset.growsearchPlaceholderFallback) return;
            image.dataset.growsearchPlaceholderFallback = "true";
            if (image.src !== placeholderImage) image.src = placeholderImage;
          };
          image.addEventListener("error", usePlaceholder, { once: true });
          if (image.complete && image.naturalWidth === 0) usePlaceholder();
          link.append(image);
        }
        const title = document.createElement("span");
        title.className = "growsearch__title";
        title.textContent = product.title;
        const price = document.createElement("span");
        price.className = "growsearch__price";
        price.textContent = product.price;
        link.append(title, price);
        item.append(link);
        fragment.append(item);
      }
      results.replaceChildren(fragment);
      const count = results.children.length;
      status.textContent = count
        ? (count === 1
            ? (root.dataset.countSingular || root.dataset.count)
            : root.dataset.count).replace("%d", count)
        : root.dataset.empty;
    }

    async function request(query, mode, signal) {
      const url = new URL(root.dataset.endpoint, location.href);
      url.searchParams.set("query", query);
      url.searchParams.set("mode", mode);
      const response = await fetch(url, {
        signal,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Search unavailable");
      return response.json();
    }

    async function search(query, currentSequence) {
      controller = new AbortController();
      const signal = controller.signal;
      status.textContent = root.dataset.searching;
      results.setAttribute("aria-busy", "true");
      try {
        const native = await request(query, "native", signal);
        if (currentSequence !== sequence) return;
        render(Array.isArray(native.products) ? native.products : []);
        results.removeAttribute("aria-busy");
        // Let the native PHP request finish first. Starting the slower cloud
        // request first can starve native search on small PHP worker pools.
        if (root.dataset.ai !== "true" || !native.aiEnabled) return;
        const refined = await request(query, "ai", signal).catch(() => null);
        if (currentSequence !== sequence) return;
        // Keep useful native results if semantic retrieval finds no candidates.
        if (
          refined?.available &&
          Array.isArray(refined.products) &&
          refined.products.length
        )
          render(refined.products);
      } catch (error) {
        if (currentSequence === sequence && error.name !== "AbortError")
          status.textContent = root.dataset.error;
      } finally {
        if (currentSequence === sequence) results.removeAttribute("aria-busy");
      }
    }

    function changed() {
      clearTimeout(timer);
      controller?.abort();
      const currentSequence = ++sequence;
      results.removeAttribute("aria-busy");
      results.replaceChildren();
      status.textContent = "";
      const query = input.value.trim();
      if (composing || query.length < 2) return;
      timer = setTimeout(() => search(query, currentSequence), 250);
    }
    input.addEventListener("input", changed);
    input.addEventListener("compositionstart", () => {
      composing = true;
      changed();
    });
    input.addEventListener("compositionend", () => {
      composing = false;
      changed();
    });
    form.addEventListener("submit", () => {
      clearTimeout(timer);
      controller?.abort();
    });
  }

  function ready() {
    document.querySelectorAll("[data-growsearch]").forEach(init);
  }
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();

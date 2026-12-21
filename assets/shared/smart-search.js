(function () {
  const SEARCH_DEBOUNCE_MS = 120;
  const FAST_CACHE_TTL_MS = 30 * 1000;
  const FAST_CACHE_MAX = 50;
  const PREDICTIVE_VARIANT_CACHE_TTL_MS = 5 * 60 * 1000;
  const PREDICTIVE_VARIANT_CACHE_MAX = 250;
  const RECENT_KEY = "smart-search:recent";
  const RECENT_LIMIT = 3;
  const VISITOR_KEY = "smart-search:visitor-id";
  const SESSION_KEY = "smart-search:session-id";
  const SEARCH_RESUME_KEY = "smart-search:resume:v1";
  const SEARCH_RESUME_TTL_MS = 5 * 60 * 1000;
  // Per-device record of which onboarding tips a shopper has seen or
  // dismissed, so the phone tips stop once they've done their job.
  const TIPS_KEY = "smart-search:tips:v1";
  const PIN_TIP_MAX_SHOWS = 3;
  const ANSWER_TIP_MAX_SHOWS = 2;
  // The pinned query's label stops growing here and ends in an ellipsis, which
  // leaves room for the "Ask or refine…" placeholder beside it on a phone.
  const PIN_LABEL_MAX_PX = 120;
  // How long a phone shopper has to stop typing over their search's results
  // before the query pins with the keyboard still up.
  const IDLE_PIN_MS = 800;
  const USAGE_SEARCH_IDLE_MS = 30 * 1000;
  const ANALYTICS_BATCH_DELAY_MS = 350;
  const fastResultCache = new Map();
  const predictiveVariantCache = new Map();
  const FAST_STOPWORDS = new Set([
    "i",
    "im",
    "me",
    "my",
    "we",
    "our",
    "you",
    "your",
    "a",
    "an",
    "the",
    "of",
    "for",
    "to",
    "in",
    "on",
    "at",
    "with",
    "and",
    "or",
    "is",
    "are",
    "need",
    "want",
    "looking",
    "look",
    "find",
    "get",
    "buy",
    "some",
    "any",
    "please",
    "something",
    "what",
    "which",
    "should",
    "recommend",
    "product",
    "products",
    "item",
    "items",
    "option",
    "options",
    "show",
    "only",
    "price",
    "priced",
    "cheap",
    "cheapest",
    "affordable",
    "budget",
    "discount",
    "discounted",
    "deal",
    "deals",
    "offer",
    "offers",
    "promotion",
    "promotions",
    "special",
    "specials",
    "sale",
    "above",
    "best",
    "better",
    "biggest",
    "stock",
    "available",
    "ascending",
    "between",
    "buck",
    "bucks",
    "descending",
    "dollar",
    "dollars",
    "expensive",
    "friendly",
    "from",
    "full",
    "high",
    "highest",
    "largest",
    "least",
    "less",
    "low",
    "lowest",
    "maximum",
    "minimum",
    "most",
    "not",
    "out",
    "review",
    "reviewed",
    "reviews",
    "rating",
    "rated",
    "star",
    "stars",
    "sold",
    "than",
    "top",
    "unavailable",
    "under",
    "up",
    "exactly",
  ]);
  const PRICE_RANGE_EXPRESSION =
    /\b(?:between|from)\s*(?:(?:usd|eur|gbp|inr)\s*)?[$€£₹]?\s*\d+(?:[.,]\d+)?\s*[$€£₹]?\s*(?:and|to|[-–—])\s*(?:(?:usd|eur|gbp|inr)\s*)?[$€£₹]?\s*\d+(?:[.,]\d+)?\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?(?=\s|$|[?!,.;])/gi;
  const PRICE_EXPRESSION =
    /\b(?:under|below|less\s+than|no\s+more\s+than|at\s+most|up\s+to|max(?:imum)?|over|above|more\s+than|no\s+less\s+than|at\s+least|min(?:imum)?|exactly|equal\s+to|priced\s+at)\s*(?:[$€£₹]\s*)?\d+(?:[.,]\d+)?\s*[$€£₹]?(?=\s|$|[?!,.;])/gi;
  const PRICE_SUFFIX_EXPRESSION =
    /(?:[$€£₹]\s*)?\d+(?:[.,]\d+)?\s*[$€£₹]?\s*(?:or\s+less|and\s+under|or\s+more|and\s+up|exactly|only)\b/gi;

  function fastSearchQuery(query) {
    const words = query
      .replace(PRICE_RANGE_EXPRESSION, " ")
      .replace(PRICE_EXPRESSION, " ")
      .replace(PRICE_SUFFIX_EXPRESSION, " ")
      .toLowerCase()
      .replace(/-/g, " ")
      .split(/\s+/)
      .map((word) => word.replace(/[^a-z0-9-]/gi, ""))
      .filter(Boolean)
      .filter((word) => !FAST_STOPWORDS.has(word))
      .slice(0, 8);
    return words.join(" ");
  }

  function priceValue(rawValue) {
    if (rawValue === null || rawValue === undefined || rawValue === "") {
      return null;
    }
    const value = Number(String(rawValue).replace(/,/g, ""));
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  function priceNumber(match) {
    return priceValue(match?.[1]);
  }

  function fastCommerceConstraints(query) {
    const normalized = String(query || "")
      .toLowerCase()
      .replace(/([a-z0-9])[-–—]([a-z])/g, "$1 $2");
    const rangeMatch = normalized.match(
      /\b(?:between|from)\s*(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?\s*(?:and|to|[-–—])\s*(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?/,
    );
    const rangePrices = rangeMatch
      ? [priceValue(rangeMatch[1]), priceValue(rangeMatch[2])].filter(
          (value) => value !== null,
        )
      : [];
    const maxPrice =
      rangePrices.length === 2
        ? Math.max(...rangePrices)
        : priceNumber(
            normalized.match(
              /\b(?:under|below|less\s+than|no\s+more\s+than|at\s+most|up\s+to|max(?:imum)?)\s*(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?/,
            ) ||
              normalized.match(
                /(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?\s*(?:or\s+less|and\s+under|maximum|max)\b/,
              ),
          );
    const minPrice =
      rangePrices.length === 2
        ? Math.min(...rangePrices)
        : priceNumber(
            normalized.match(
              /\b(?:over|above|more\s+than|no\s+less\s+than|at\s+least|min(?:imum)?)\s*(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?/,
            ) ||
              normalized.match(
                /(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?\s*(?:or\s+more|and\s+up|minimum|min)\b/,
              ),
          );
    const exactPrice =
      maxPrice === null && minPrice === null
        ? priceNumber(
            normalized.match(
              /\b(?:exactly|equal\s+to|equals?|priced\s+at)\s*(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?/,
            ) ||
              normalized.match(
                /(?:usd\s*)?[$€£₹]?\s*([\d,.]+)\s*[$€£₹]?(?:\s*(?:dollars?|bucks?))?\s*(?:exactly|only)\b/,
              ),
          )
        : null;
    const ratingMatch = normalized.match(
      /\b(?:at least|minimum|min)?\s*([0-5](?:\.\d+)?)\s*(?:\+\s*)?stars?(?:\s*(?:and|or)\s*(?:up|above|higher|better))?\b/,
    );
    let sort = null;
    if (
      /\b(cheap(?:est)?|affordable|budget(?:[- ]friendly)?|lowest[- ]priced?|price low to high)\b/.test(
        normalized,
      )
    ) {
      sort = "price_asc";
    } else if (
      /\b(most expensive|highest[- ]priced?|price high to low)\b/.test(
        normalized,
      )
    ) {
      sort = "price_desc";
    } else if (
      /\b(biggest|best|highest|largest|most)\s+discount\b/.test(normalized)
    ) {
      sort = "discount_desc";
    } else if (
      /\b(highest|best|top)\s*[- ]?(?:rated|reviewed)\b|\bbest (?:ratings?|reviews?)\b/.test(
        normalized,
      )
    ) {
      sort = "rating_desc";
    }

    return {
      maxPrice,
      minPrice,
      exactPrice,
      availability: /\b(?:in stock|available(?: now| products?)?)\b/.test(
        normalized,
      )
        ? "in_stock"
        : /\b(?:sold out|out of stock|unavailable)\b/.test(normalized)
          ? "out_of_stock"
          : null,
      discounted:
        /\b(?:not discounted|not on sale|without (?:a )?discount|full price)\b/.test(
          normalized,
        )
          ? false
          : /\b(?:discounted|discounts?|deals?|offers?|promotions?|specials?|on sale|sale items?|sale)\b/.test(
                normalized,
              )
            ? true
            : null,
      minimumRating: ratingMatch ? Number(ratingMatch[1]) : null,
      sort,
    };
  }

  function fastFilterDescriptor(query) {
    const constraints = fastCommerceConstraints(query);
    const labels = [];
    if (constraints.exactPrice !== null) {
      labels.push(`Exactly $${constraints.exactPrice}`);
    } else if (constraints.minPrice !== null && constraints.maxPrice !== null) {
      labels.push(`$${constraints.minPrice}–$${constraints.maxPrice}`);
    } else if (constraints.minPrice !== null) {
      labels.push(`$${constraints.minPrice} and up`);
    } else if (constraints.maxPrice !== null) {
      labels.push(`Up to $${constraints.maxPrice}`);
    }
    if (constraints.availability === "in_stock") labels.push("In stock");
    if (constraints.availability === "out_of_stock") labels.push("Sold out");
    if (constraints.discounted === true) labels.push("On sale");
    if (constraints.discounted === false) labels.push("Not discounted");
    if (constraints.minimumRating !== null) {
      labels.push(`${constraints.minimumRating}+ stars`);
    }
    if (constraints.sort === "price_asc") labels.push("Lowest price first");
    if (constraints.sort === "price_desc") labels.push("Highest price first");
    if (constraints.sort === "discount_desc") {
      labels.push("Biggest discount first");
    }
    if (constraints.sort === "rating_desc") labels.push("Highest rated first");
    if (!labels.length) return null;

    return {
      label: labels.join(" · "),
      strict:
        constraints.exactPrice !== null ||
        constraints.minPrice !== null ||
        constraints.maxPrice !== null ||
        constraints.availability !== null ||
        constraints.discounted !== null ||
        constraints.minimumRating !== null,
      action: {
        type: "filter_results",
        filters: {
          min_price: constraints.minPrice,
          max_price: constraints.maxPrice,
          exact_price: constraints.exactPrice,
          availability: constraints.availability,
          discounted: constraints.discounted,
          minimum_rating: constraints.minimumRating,
        },
        sort: constraints.sort,
        include_product_ids: null,
      },
    };
  }

  function constraintsFromFilterAction(rawAction, fallback) {
    if (rawAction?.type !== "filter_results") return fallback;
    const filters = rawAction.filters || {};
    return {
      minPrice: priceValue(filters.min_price),
      maxPrice: priceValue(filters.max_price),
      exactPrice: priceValue(filters.exact_price),
      availability: ["in_stock", "out_of_stock"].includes(
        filters.availability,
      )
        ? filters.availability
        : null,
      discounted:
        typeof filters.discounted === "boolean" ? filters.discounted : null,
      minimumRating: priceValue(filters.minimum_rating),
      sort: [
        "price_asc",
        "price_desc",
        "discount_desc",
        "rating_desc",
      ].includes(rawAction.sort)
        ? rawAction.sort
        : null,
    };
  }

  function matchesFastConstraints(
    product,
    constraints,
    { verifiedRatings = false } = {},
  ) {
    const price = Number(product?.price?.amount);
    if (
      constraints.exactPrice !== null &&
      (!Number.isFinite(price) ||
        Math.round(price * 100) !== Math.round(constraints.exactPrice * 100))
    ) {
      return false;
    }
    if (
      constraints.minPrice !== null &&
      (!Number.isFinite(price) || price < constraints.minPrice)
    ) {
      return false;
    }
    if (
      constraints.maxPrice !== null &&
      (!Number.isFinite(price) || price > constraints.maxPrice)
    ) {
      return false;
    }
    if (constraints.availability === "in_stock" && product.available !== true) {
      return false;
    }
    if (
      constraints.availability === "out_of_stock" &&
      product.available !== false
    ) {
      return false;
    }
    if (
      constraints.discounted !== null &&
      product.onSale !== constraints.discounted
    ) {
      return false;
    }
    if (
      constraints.minimumRating !== null ||
      constraints.sort === "rating_desc"
    ) {
      if (product.rating === null || product.rating === undefined) return false;
      const rating = Number(product.rating);
      if (!verifiedRatings || !Number.isFinite(rating)) return false;
      if (
        constraints.minimumRating !== null &&
        rating < constraints.minimumRating
      ) {
        return false;
      }
    }
    return true;
  }

  function sortFastResults(products, constraints) {
    const results = [...products];
    const price = (product) => Number(product?.price?.amount);
    if (constraints.sort === "price_asc") {
      results.sort((left, right) => price(left) - price(right));
    } else if (constraints.sort === "price_desc") {
      results.sort((left, right) => price(right) - price(left));
    } else if (constraints.sort === "discount_desc") {
      results.sort(
        (left, right) =>
          (right.discountPercent || 0) - (left.discountPercent || 0),
      );
    } else if (constraints.sort === "rating_desc") {
      results.sort(
        (left, right) =>
          Number(right.rating) - Number(left.rating) ||
          Number(right.ratingCount || 0) - Number(left.ratingCount || 0),
      );
    }
    return results;
  }

  function readFastCache(key) {
    const hit = fastResultCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      fastResultCache.delete(key);
      return null;
    }
    fastResultCache.delete(key);
    fastResultCache.set(key, hit);
    return hit.results;
  }

  function writeFastCache(key, results) {
    fastResultCache.set(key, {
      results,
      expiresAt: Date.now() + FAST_CACHE_TTL_MS,
    });
    if (fastResultCache.size > FAST_CACHE_MAX) {
      fastResultCache.delete(fastResultCache.keys().next().value);
    }
  }

  function isResultResetRequest(message) {
    const normalized = String(message || "")
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/[^a-z0-9$]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return [
      /^(?:ok )?(?:please )?show (?:me )?(?:all|everything|all results|all products|the original results)(?: again)?$/,
      /^(?:ok )?(?:please )?(?:take|bring) me back(?: to (?:all|all results|all products|the original results))?$/,
      /^(?:ok )?(?:please )?(?:go|switch) back(?: to (?:all|all results|the original results))?$/,
      /^(?:ok )?(?:please )?(?:clear|remove|reset|undo)(?: it| that| this| the filter| my filter| current filter| the filters| my filters| current filters)?$/,
      /^(?:ok )?(?:please )?(?:reset|start over)$/,
    ].some((pattern) => pattern.test(normalized));
  }

  function randomId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function storedId(storage, key) {
    try {
      const current = storage.getItem(key);
      if (current) return current;
      const created = randomId();
      storage.setItem(key, created);
      return created;
    } catch {
      return randomId();
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatPrice(price) {
    if (!price) return "";
    if (price.display) return price.display;
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: price.currencyCode,
      }).format(price.amount);
    } catch {
      return `${price.amount} ${price.currencyCode}`;
    }
  }

  function imageUrl(image, width) {
    if (!image) return null;
    const separator = image.url.includes("?") ? "&" : "?";
    return `${image.url}${separator}width=${width}`;
  }

  function normalizedColor(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed) return "";
    return /^-?\d+(?:\.\d+)?%?\s*,/.test(trimmed) ? `rgb(${trimmed})` : trimmed;
  }

  function resolvedColor(context, value) {
    const candidate = normalizedColor(value);
    if (!candidate) return "";
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;visibility:hidden;pointer-events:none;color:transparent";
    probe.style.color = candidate;
    context.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved && resolved !== "rgba(0, 0, 0, 0)" ? resolved : "";
  }

  // Near-black or white, whichever reads better on `fill` painted over
  // `base` (any CSS colours), so a light button never gets white text.
  // White when the colours can't be measured.
  function readableTextOn(fill, base = "#ffffff") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return "#ffffff";
      // Opaque white first, so translucent colours are judged as painted
      // over a page rather than over nothing.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = base;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = fill;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.04045
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      const luminance =
        0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
      // #111111 has a relative luminance of 0.0056.
      const onDark = (luminance + 0.05) / (0.0056 + 0.05);
      const onWhite = 1.05 / (luminance + 0.05);
      return onDark >= onWhite ? "#111111" : "#ffffff";
    } catch {
      return "#ffffff";
    }
  }

  function inheritedThemeColor(context, propertyNames) {
    const style = getComputedStyle(context);
    for (const propertyName of propertyNames) {
      const resolved = resolvedColor(
        context,
        style.getPropertyValue(propertyName),
      );
      if (resolved) return resolved;
    }
    return "";
  }

  function themePrimaryColor(context) {
    // Theme authors use several names for the same merchant-controlled primary
    // color. Custom properties inherit into the app block, so resolving them
    // here preserves the exact color scheme that contains Smart Search.
    return inheritedThemeColor(context, [
      "--color-primary",
      "--primary-color",
      "--color-button",
      "--button-background-primary",
      "--button-background",
      "--color-base-accent-1",
      "--color-accent",
      "--accent-color",
    ]);
  }

  function nearestOpaqueBackground(start) {
    let element = start;
    while (element) {
      const background = getComputedStyle(element).backgroundColor;
      if (
        background &&
        background !== "transparent" &&
        background !== "rgba(0, 0, 0, 0)"
      ) {
        return background;
      }
      element = element.parentElement;
    }
    return "";
  }

  const MARQUEE_GAP = 34;
  const MARQUEE_PX_PER_SEC = 32;

  // Matches Digital Salesman's seamless title loop, including its fit check
  // and reduced-motion fallback.
  function setupMarquee(container) {
    container.querySelectorAll(".smart-search__card-title").forEach((title) => {
      const track = title.querySelector(".smart-search__marquee-inner");
      const titleText = track?.firstElementChild;
      if (!track || !titleText) return;

      track
        .querySelectorAll("[data-smart-search-duplicate]")
        .forEach((node) => node.remove());
      title.classList.remove("smart-search__card-title--marquee");
      title.style.removeProperty("--marquee-shift");
      title.style.removeProperty("--marquee-duration");
      if (title.closest(".smart-search__card--recommended")) return;

      const width = titleText.getBoundingClientRect().width;
      if (width - title.clientWidth <= 2) return;

      const duplicate = titleText.cloneNode(true);
      duplicate.setAttribute("data-smart-search-duplicate", "");
      duplicate.setAttribute("aria-hidden", "true");
      track.appendChild(duplicate);

      const shift = width + MARQUEE_GAP;
      title.style.setProperty("--marquee-shift", `${shift}px`);
      title.style.setProperty(
        "--marquee-duration",
        `${Math.max(7, shift / MARQUEE_PX_PER_SEC)}s`,
      );
      title.classList.add("smart-search__card-title--marquee");
    });
  }

  // Digital Salesman samples each product image so pale photography gets dark
  // chrome and dark photography gets light chrome without merchant tuning.
  // The card is filled with one flat tone taken from the photo's own border, so
  // a contained image reads as if it filled the card — no gradient wash around
  // it, which is what a stretched, blurred edge strip used to produce.
  function tintCardFromImage(card, image) {
    const average = (pixels, includes) => {
      let red = 0;
      let green = 0;
      let blue = 0;
      let count = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const pixel = index / 4;
        if (!includes(pixel)) continue;
        red += pixels[index];
        green += pixels[index + 1];
        blue += pixels[index + 2];
        count += 1;
      }
      if (!count) return null;
      red = Math.round(red / count);
      green = Math.round(green / count);
      blue = Math.round(blue / count);
      return {
        css: `rgb(${red}, ${green}, ${blue})`,
        luminance: (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255,
      };
    };

    const paint = () => {
      try {
        const size = 24;
        const band = 3;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context) return;
        context.drawImage(image, 0, 0, size, size);
        const pixels = context.getImageData(0, 0, size, size).data;

        const row = (pixel) => Math.floor(pixel / size);
        const column = (pixel) => pixel % size;
        const bottom = average(pixels, (pixel) => row(pixel) >= size - band);
        const top = average(pixels, (pixel) => row(pixel) < band);
        const edge = average(
          pixels,
          (pixel) =>
            row(pixel) < band ||
            row(pixel) >= size - band ||
            column(pixel) < band ||
            column(pixel) >= size - band,
        );
        if (!bottom || !top || !edge) return;

        // Takeover cards stack their details under the photo, so only the
        // photo takes the fill. A dark fill on the whole card framed the
        // details in black.
        const fillTarget =
          (card.closest(".smart-search__results--takeover") &&
            card.querySelector(".smart-search__card-image-link")) ||
          card;
        fillTarget.style.backgroundColor = edge.css;

        // The overlay now sits on the flat card fill rather than on the photo,
        // so the glass follows the fill; the corner link still follows whatever
        // the photo shows behind it.
        const lightThreshold = 0.6;
        const glassBacking = Math.min(edge.luminance, bottom.luminance);
        card.classList.toggle(
          "smart-search__card--light",
          glassBacking >= lightThreshold,
        );
        card.classList.toggle(
          "smart-search__card--light-top",
          top.luminance >= lightThreshold,
        );
      } catch {
        // A restrictive image CDN can block canvas reads; the dark-card
        // fallback remains fully usable in that case.
      }
    };

    if (image.complete && image.naturalWidth) paint();
    else image.addEventListener("load", paint, { once: true });
  }

  function setupProductCards(container, { marquee }) {
    container
      .querySelectorAll(
        ".smart-search__card-image:not(.smart-search__card-image--placeholder)",
      )
      .forEach((image) => {
        const card = image.closest(".smart-search__card");
        if (card) tintCardFromImage(card, image);
      });
    if (!marquee) return;
    setupMarquee(container);
    document.fonts?.ready?.then(() => setupMarquee(container)).catch(() => {});
  }

  function getRecent() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return parsed.slice(0, RECENT_LIMIT);
    } catch {
      return [];
    }
  }

  function addRecent(query) {
    try {
      const existing = getRecent().filter(
        (item) => item.toLowerCase() !== query.toLowerCase(),
      );
      const updated = [query, ...existing].slice(0, RECENT_LIMIT);
      localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
    } catch {
      // localStorage unavailable (private browsing, etc.) - recent search history is best-effort.
    }
  }

  function readTips() {
    try {
      const parsed = JSON.parse(localStorage.getItem(TIPS_KEY) || "null");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function updateTips(changes) {
    const next = { ...readTips(), ...changes };
    try {
      localStorage.setItem(TIPS_KEY, JSON.stringify(next));
    } catch {
      // Without storage the tips simply show again next visit.
    }
    return next;
  }

  const pinIconSvg = `
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z"></path>
    </svg>
  `;

  const searchIconSvg = `
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6">
      <circle cx="9" cy="9" r="6.5"></circle>
      <line x1="17" y1="17" x2="13.7" y2="13.7"></line>
    </svg>
  `;

  function listItem(text) {
    return `
      <div class="smart-search__list-item" data-fill-query="${escapeHtml(text)}">
        <span class="smart-search__list-icon">${searchIconSvg}</span>
        <span>${escapeHtml(text)}</span>
      </div>
    `;
  }

  function chip(text, { label = text, recent = false, trending = false } = {}) {
    return `
      <button type="button" class="smart-search__chip${recent ? " smart-search__chip--recent" : ""}${trending ? " smart-search__chip--trending" : ""}" data-fill-query="${escapeHtml(text)}"${trending ? ` aria-label="${escapeHtml(`${text}, trending`)}"` : ""}>
        ${recent ? `<span class="smart-search__chip-icon">${searchIconSvg}</span>` : ""}
        <span class="smart-search__chip-text">${escapeHtml(label)}</span>
        ${trending ? `<span class="smart-search__chip-trend-arrow" aria-hidden="true">&#8599;</span>` : ""}
      </button>
    `;
  }

  function section(name, inner) {
    return `<section class="smart-search__section" data-section="${name}">${inner}</section>`;
  }

  const instances = new Map();

  function initSearch(root) {
    // The theme editor replaces the whole block on every setting change, so an
    // instance has to be disposable: one controller owns every listener it
    // registers, and teardown also removes the nodes it portaled to <body>.
    const listeners = new AbortController();
    const { signal } = listeners;

    const field = root.querySelector(".smart-search__field");
    const input = root.querySelector("[data-smart-search-input]");
    const resultsEl = root.querySelector("[data-smart-search-results]");
    // A root whose parts have already been portaled out is a leftover, not a
    // block to set up; bailing keeps one odd node from breaking every other
    // block on the page.
    if (!field || !input || !resultsEl) return;

    const proxyUrl = root.dataset.proxyUrl;
    const platformAdapter = window.GrowsearchPlatforms?.[root.dataset.platform]?.(root) || null;
    const searchUrl = root.dataset.searchUrl || "/search";
    const routeRoot = String(
      root.dataset.routeRoot || window.Shopify?.routes?.root || "/",
    ).replace(/\/?$/, "/");
    const searchPageUrl = new URL(
      searchUrl,
      new URL(routeRoot, window.location.origin),
    );
    const normalizedPathname = (pathname) =>
      pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    const normalizedResumeQuery = (value) =>
      String(value || "")
        .trim()
        .replace(/\s+/g, " ")
        .toLocaleLowerCase();
    const escapeShopifySearchValue = (value) =>
      String(value || "")
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
    const exactProductSearchQuery = (products) => {
      const titles = Array.from(
        new Set(
          (products || [])
            .map((product) => String(product?.title || "").trim())
            .filter(Boolean),
        ),
      );
      if (!titles.length) return "";
      return `(${titles
        .map((title) => `title:"${escapeShopifySearchValue(title)}"`)
        .join(" OR ")})`;
    };
    const savedBuyerQueryForNativeQuery = (nativeQuery) => {
      try {
        const saved = JSON.parse(
          window.sessionStorage.getItem(SEARCH_RESUME_KEY) || "null",
        );
        const savedNativeQuery =
          String(saved?.nativeQuery || "").trim() ||
          exactProductSearchQuery(saved?.state?.results);
        if (
          saved?.version !== 1 ||
          !Number.isFinite(saved?.savedAt) ||
          Date.now() - saved.savedAt > SEARCH_RESUME_TTL_MS ||
          saved.origin !== window.location.origin ||
          saved.searchPath !== normalizedPathname(searchPageUrl.pathname) ||
          normalizedResumeQuery(savedNativeQuery) !==
            normalizedResumeQuery(nativeQuery) ||
          !String(saved.query || "").trim()
        ) {
          return "";
        }
        return String(saved.query).trim().slice(0, 500);
      } catch {
        return "";
      }
    };
    const currentSearchPageQuery = () => {
      const currentUrl = new URL(window.location.href);
      if (
        normalizedPathname(currentUrl.pathname) !==
        normalizedPathname(searchPageUrl.pathname)
      ) {
        return "";
      }
      const nativeQuery = String(currentUrl.searchParams.get("q") || "");
      return String(
        currentUrl.searchParams.get("smart_search_query") ||
          savedBuyerQueryForNativeQuery(nativeQuery) ||
          nativeQuery,
      )
        .trim()
        .slice(0, 500);
    };
    const isSearchResultsContinuation = () => {
      const currentUrl = new URL(window.location.href);
      return (
        normalizedPathname(currentUrl.pathname) ===
          normalizedPathname(searchPageUrl.pathname) &&
        (currentUrl.searchParams.get("smart_search") === "results" ||
          Boolean(
            savedBuyerQueryForNativeQuery(
              currentUrl.searchParams.get("q") || "",
            ),
          )) &&
        Boolean(currentSearchPageQuery())
      );
    };
    const currencyCode =
      root.dataset.currency || window.Shopify?.currency?.active || "USD";
    const followUpInputId = `smart-search-follow-up-${randomId()}`;
    // Off means a name that doesn't fit is truncated instead of scrolling. The
    // attribute drives the CSS; the flag keeps the marquee wiring from running.
    const titleMarquee = root.dataset.titleMarquee !== "false";
    resultsEl.dataset.marquee = titleMarquee ? "on" : "off";
    const examples = [
      root.dataset.example1,
      root.dataset.example2,
      root.dataset.example3,
    ].filter(Boolean);

    const themeTokenTargets = [root, field, resultsEl];
    const setThemeToken = (name, value) => {
      if (!value) return;
      themeTokenTargets.forEach((element) =>
        element.style.setProperty(name, value),
      );
    };

    const PILL_SHAPE_RADII = { pill: "999px", rounded: "10px", square: "0" };

    // Merchant-editable pill appearance. Every token is only written when the
    // setting is actually set, so an untouched block keeps the theme-derived
    // defaults baked into the stylesheet.
    const syncPillStyle = () => {
      // The takeover's single Corners setting shapes its pills in CSS (see
      // --smart-search-corner); only the inline block sets them here.
      if (!root.dataset.cornerStyle) {
        const automaticRadius = root.dataset.automaticRadius !== "false";
        const shape = root.dataset.pillShape || "pill";
        const radius = automaticRadius
          ? "var(--smart-search-pill-radius-auto, 999px)"
          : shape === "custom"
            ? `${Math.max(0, Number(root.dataset.pillRadius) || 0)}px`
            : PILL_SHAPE_RADII[shape];
        if (radius) setThemeToken("--smart-search-pill-radius", radius);
      }

      // Label and box are independent: the icon and gap follow the text size,
      // while padding sets the pill's height on its own.
      const textSize = Number(root.dataset.pillTextSize);
      if (Number.isFinite(textSize) && textSize > 0) {
        setThemeToken("--smart-search-pill-text-size", `${textSize}px`);
      }

      const padding = Number(root.dataset.pillPadding);
      if (Number.isFinite(padding) && padding >= 0) {
        setThemeToken("--smart-search-pill-padding", `${padding}px`);
      }

      const pillColor = resolvedColor(root, root.dataset.pillColor);
      if (pillColor) {
        setThemeToken("--smart-search-pill-bg", pillColor);
        // A merchant-chosen fill is meant to read as one flat shape, so the
        // theme-derived outline steps aside.
        setThemeToken("--smart-search-pill-border", "transparent");
      }

      const pillTextColor = resolvedColor(root, root.dataset.pillTextColor);
      if (pillTextColor)
        setThemeToken("--smart-search-pill-text", pillTextColor);
    };

    // Merchant-editable Add-to-cart button appearance. Same "only write what's
    // set" contract as syncPillStyle, so an untouched block keeps each
    // surface's built-in button look (accent-tinted takeover pill, white
    // inline pill) byte-for-byte.
    const syncButtonStyle = (background) => {
      const buttonColor = resolvedColor(root, root.dataset.buttonColor);
      if (buttonColor) setThemeToken("--smart-search-button-bg", buttonColor);

      // A button colour without a text colour gets readable text for that
      // colour, not the accent's.
      const buttonTextColor =
        resolvedColor(root, root.dataset.buttonTextColor) ||
        (buttonColor ? readableTextOn(buttonColor, background) : "");
      if (buttonTextColor)
        setThemeToken("--smart-search-button-text", buttonTextColor);

      const soldOutButtonColor = resolvedColor(
        root,
        root.dataset.soldOutButtonColor,
      );
      if (soldOutButtonColor)
        setThemeToken(
          "--smart-search-button-disabled-bg",
          soldOutButtonColor,
        );

      const soldOutTextColor = resolvedColor(
        root,
        root.dataset.soldOutTextColor,
      );
      if (soldOutTextColor)
        setThemeToken(
          "--smart-search-button-disabled-text",
          soldOutTextColor,
        );
    };

    const FIELD_SHAPE_RADII = { pill: "999px", rounded: "16px", square: "0" };
    const PANEL_SHAPE_RADII = { rounded: "16px", soft: "24px", square: "0" };

    // Merchant-editable corner rounding for the input field and the results
    // panel, independent of each other and of the pill settings above.
    // "Auto" is the default and deliberately never sets these tokens at all —
    // the CSS falls through to the theme-matched radius that
    // smart-search-theme-sync.js derives from the storefront's own controls.
    // Any other shape is an explicit choice and always wins, because the CSS
    // checks this token before the auto-derived one (see
    // smart-search-theme-sync.css) rather than the two scripts racing to set
    // the same property.
    const syncCornerStyle = () => {
      const fieldShape = root.dataset.fieldShape || "auto";
      if (fieldShape !== "auto") {
        const fieldRadius =
          fieldShape === "custom"
            ? `${Math.max(0, Number(root.dataset.fieldRadius) || 0)}px`
            : FIELD_SHAPE_RADII[fieldShape];
        if (fieldRadius)
          setThemeToken("--smart-search-field-radius", fieldRadius);
      }

      const panelShape = root.dataset.panelShape || "auto";
      if (panelShape !== "auto") {
        const panelRadius =
          panelShape === "custom"
            ? `${Math.max(0, Number(root.dataset.panelRadius) || 0)}px`
            : PANEL_SHAPE_RADII[panelShape];
        if (panelRadius)
          setThemeToken("--smart-search-panel-radius", panelRadius);
      }
    };

    const syncTheme = () => {
      const fallbackBackground = root.dataset.surfaceColor || "#ffffff";
      const fallbackText = root.dataset.textColor || "#1a1a1a";
      const fallbackAccent = root.dataset.accentColor || "#000000";
      const shouldSync = root.dataset.themeSync !== "false";

      let background = fallbackBackground;
      let text = fallbackText;
      let accent = fallbackAccent;
      let accentText = "";

      if (shouldSync) {
        background =
          inheritedThemeColor(root, [
            "--color-background",
            "--color-base-background-1",
          ]) ||
          nearestOpaqueBackground(root) ||
          background;
        text =
          inheritedThemeColor(root, [
            "--color-foreground",
            "--color-base-text",
          ]) ||
          getComputedStyle(root).color ||
          text;

        const primaryAccent = themePrimaryColor(root);
        const salesmanRoot = document.getElementById("digital-salesman-root");
        const salesmanAccent = salesmanRoot
          ? resolvedColor(
              salesmanRoot,
              getComputedStyle(salesmanRoot).getPropertyValue("--bubble-color"),
            )
          : "";
        accent = primaryAccent || salesmanAccent || accent;
        accentText = inheritedThemeColor(root, [
          "--color-button-text",
          "--color-base-solid-button-labels",
        ]);
      }

      const resolvedBackground =
        resolvedColor(root, background) || fallbackBackground;
      const resolvedAccent = resolvedColor(root, accent) || fallbackAccent;
      setThemeToken("--smart-search-bg", resolvedBackground);
      setThemeToken(
        "--smart-search-text",
        resolvedColor(root, text) || fallbackText,
      );
      setThemeToken("--smart-search-accent", resolvedAccent);
      // Labels on accent buttons (Add, Ask): the theme's own button text when
      // it has one, else whichever of near-black or white reads on the
      // accent. Always white used to vanish on a light accent.
      setThemeToken(
        "--smart-search-accent-text",
        resolvedColor(root, accentText) ||
          readableTextOn(resolvedAccent, resolvedBackground),
      );

      syncPillStyle();
      syncButtonStyle(resolvedBackground);
      syncCornerStyle();

      const storefrontFont =
        getComputedStyle(root).fontFamily ||
        getComputedStyle(document.body).fontFamily;
      themeTokenTargets.forEach((element) => {
        if (storefrontFont) element.style.fontFamily = storefrontFont;
      });
    };

    syncTheme();

    let debounceTimer;
    let requestId = 0;
    let searchController = null;
    let followUpController = null;
    let currentView = null;
    // Trimming to fit is destructive, so a resize replays the current view from
    // its source data instead of trying to grow what's left on screen.
    let rerender = null;
    let resizeTimer = null;
    let browseData = null;
    let activeSearchId = null;
    let activeUsageSearchId = null;
    let usageSearchQuery = "";
    let usageSearchTouchedAt = 0;
    let activeResultState = null;

    // On phones the conversation pane is gone: the search bar itself carries
    // the back-and-forth. Committing a search (Enter, a tapped suggestion, or
    // dismissing the keyboard over its results) pins the query into the bar
    // as a chip and empties the input. While pinned, typed text asks about
    // those results instead of firing live searches, so a shopper who is
    // still typing a search is never switched into asking mid-word. The
    // pin's × (or closing the panel) returns the bar to search mode.
    // Matches the pane-hiding breakpoint in smart-search.css.
    const mobilePanelQuery = window.matchMedia("(max-width: 700px)");
    const isMobilePanel = () => mobilePanelQuery.matches;

    const pinEl = document.createElement("span");
    pinEl.className = "smart-search__pin";
    pinEl.hidden = true;
    pinEl.innerHTML = `${pinIconSvg}<span class="smart-search__pin-label"></span><button type="button" class="smart-search__pin-clear" data-pin-clear><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"></path></svg></button>`;
    const pinLabel = pinEl.querySelector(".smart-search__pin-label");
    const pinClear = pinEl.querySelector("[data-pin-clear]");
    const sendButton = document.createElement("button");
    sendButton.type = "button";
    sendButton.className = "smart-search__send";
    sendButton.hidden = true;
    sendButton.setAttribute("aria-label", "Send question");
    sendButton.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"></path></svg>`;
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "smart-search__ask-cancel";
    cancelButton.hidden = true;
    cancelButton.textContent = "Cancel";
    input.before(pinEl);
    field.append(sendButton, cancelButton);

    let pinnedQuery = "";
    let measuredPinLabel = "";
    // Set by a committed search so its results pin even if the input still
    // has focus when they land (the keyboard is being dismissed).
    let pinOnArrival = false;
    // Tracks focus with the same short grace period as the blur handler, so
    // tapping a control inside the bar doesn't flash the layout.
    let inputFocused = false;
    let blurTimer = null;
    // A query that pinned because the shopper stopped typing keeps its results
    // on screen: typing mode waits for the next keystroke or a tap on the bar.
    let askingDeferred = false;
    let lastTypedAt = 0;
    let idlePinTimer = null;
    // A pause while picking an IME candidate (Japanese, Chinese, Korean…)
    // isn't the end of the search, so idle pinning waits for compositionend.
    let composing = false;

    // The pin doesn't wait for the assistant: quick matches pin as soon as
    // the search is committed. A question asked before the full results
    // (and their context token) land is queued and sent when they arrive.
    const mobileConversationActive = () =>
      Boolean(pinnedQuery) &&
      isMobilePanel() &&
      currentView === "results" &&
      !resultsEl.hidden &&
      activeResultState?.query === pinnedQuery;
    const isAsking = () =>
      mobileConversationActive() && inputFocused && !askingDeferred;
    // While pinned the input holds a follow-up draft, not the search, so
    // analytics read the query from the pin.
    const currentSearchQuery = () => pinnedQuery || input.value.trim();

    const searchPlaceholder = input.placeholder;
    const searchAriaLabel = input.getAttribute("aria-label");

    const measurePinLabel = () => {
      if (!pinnedQuery || measuredPinLabel === pinnedQuery) return;
      pinLabel.style.maxWidth = "none";
      // Rounded up: scrollWidth rounds down, and a fraction of a pixel short
      // is enough for the ellipsis to clip a query that fits.
      const width = Math.ceil(pinLabel.getBoundingClientRect().width);
      pinLabel.style.maxWidth = "";
      // Zero while the bar is hidden; the next sync measures again.
      if (!width) return;
      measuredPinLabel = pinnedQuery;
      field.style.setProperty(
        "--smart-search-pin-label-width",
        `${Math.min(width, PIN_LABEL_MAX_PX)}px`,
      );
    };

    // The pin and send button sit inside the bar, so their corners follow the
    // bar's rather than the pill setting: a square chip inside a round bar
    // reads as a mismatch. The bar's radius comes from several settings
    // (takeover, block shape, theme matching) whose rules override each
    // other, so read the one the input actually rendered with. Roundness is
    // that radius as a share of half the bar's height, so a tall bar with
    // modest corners doesn't hold a fully round pin.
    const cornerPx = (value, size) =>
      value.endsWith("%")
        ? (parseFloat(value) / 100) * size
        : parseFloat(value) || 0;
    let barShape = "";
    const syncBarShape = () => {
      if (pinEl.hidden) return;
      const height = input.offsetHeight;
      if (!height) return;
      // Elliptical corners compute as "x y"; the smaller axis is the curve.
      const [x, y = x] = getComputedStyle(input).borderTopLeftRadius.split(" ");
      const radius = Math.min(
        cornerPx(x, input.offsetWidth),
        cornerPx(y, height),
      );
      const roundness = Math.min(1, radius / (height / 2));
      const shape = `${radius}:${roundness}`;
      if (shape === barShape) return;
      barShape = shape;
      field.style.setProperty("--smart-search-bar-radius", `${radius}px`);
      field.style.setProperty("--smart-search-bar-roundness", `${roundness}`);
    };
    // Theme matching rewrites its tokens inline, and the bar's height changes
    // with the viewport, both without a conversation-bar sync, so either
    // re-reads the shape while a query is pinned.
    const barShapeObserver = new MutationObserver(syncBarShape);
    new Set([root, field]).forEach((element) =>
      barShapeObserver.observe(element, {
        attributes: true,
        attributeFilter: ["style"],
      }),
    );
    const barSizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(syncBarShape)
        : null;
    barSizeObserver?.observe(input);
    signal.addEventListener("abort", () => {
      barShapeObserver.disconnect();
      barSizeObserver?.disconnect();
    });

    const syncSendButton = () => {
      const draft = mobileConversationActive() && Boolean(input.value.trim());
      sendButton.hidden = !draft;
      field.classList.toggle("smart-search__field--has-draft", draft);
    };

    let conversationBarState = null;
    const syncConversationBar = () => {
      const conversational = mobileConversationActive();
      const asking = conversational && inputFocused && !askingDeferred;
      const thinking =
        conversational && Boolean(activeResultState?.followUpPending);
      const next = `${conversational}:${asking}:${thinking}:${pinnedQuery}`;
      if (next !== conversationBarState) {
        conversationBarState = next;
        input.enterKeyHint = conversational ? "send" : "search";
        input.placeholder = conversational
          ? asking
            ? "Ask a follow-up…"
            : "Ask or refine…"
          : searchPlaceholder;
        // aria-label wins accessible-name computation over placeholder, so the
        // mode switch must be announced there too.
        if (searchAriaLabel) {
          input.setAttribute(
            "aria-label",
            conversational
              ? `Ask about results for ${pinnedQuery}`
              : searchAriaLabel,
          );
        }
        field.classList.toggle("smart-search__field--thinking", thinking);
        field.classList.toggle("smart-search__field--pinned", conversational);
        field.classList.toggle("smart-search__field--asking", asking);
        resultsEl.classList.toggle("smart-search__results--asking", asking);
        pinEl.hidden = !conversational;
        cancelButton.hidden = !asking;
        if (pinLabel.textContent !== pinnedQuery) {
          pinLabel.textContent = pinnedQuery;
          pinClear.setAttribute(
            "aria-label",
            `Remove pinned search “${pinnedQuery}”`,
          );
        }
        if (!asking) pinEl.classList.remove("smart-search__pin--armed");
        // Collapsed to zero width while asking, so out of the tab order too,
        // as is the takeover's ×, which steps aside for Cancel.
        pinClear.tabIndex = asking ? -1 : 0;
        const takeoverClose = field.querySelector(
          "[data-smart-search-takeover-close]",
        );
        if (takeoverClose) takeoverClose.tabIndex = asking ? -1 : 0;
      }
      if (conversational) {
        measurePinLabel();
        syncBarShape();
      }
      syncSendButton();
      // While typing, the results under the layer are covered, so they leave
      // the tab order and the accessibility tree: Tab moves between the bar's
      // controls and the layer's suggestions only. Re-applied on every sync
      // because each render replaces the panel's children.
      Array.from(resultsEl.children).forEach((child) => {
        const covered =
          asking &&
          !child.matches("[data-ask-layer], .smart-search__pin-tip");
        if (covered) child.setAttribute("inert", "");
        else child.removeAttribute("inert");
      });
    };

    // Rotation can cross the breakpoint while the panel is closed, where no
    // render would refresh the bar's placeholder/enterKeyHint; an open panel
    // additionally swaps between the pane and the mobile surfaces. Desktop
    // never pins, so a pinned query goes back into the input there.
    mobilePanelQuery.addEventListener?.(
      "change",
      () => {
        if (!isMobilePanel() && pinnedQuery) {
          if (!input.value.trim()) input.value = pinnedQuery;
          unpinQuery();
        }
        syncConversationBar();
        if (!resultsEl.hidden) rerender?.();
      },
      { signal },
    );

    // First-run tip under the pin: the pinned chip and the emptied bar are
    // the whole affordance for follow-ups, so it explains them once, up to a
    // few searches, and stops for good after "Got it" or a first question.
    // It lives in the results panel (re-attached after every render), so taps
    // on it count as inside the search and it stacks above the cards.
    let pinTip = null;
    let pinTipTimer = null;
    let pinTipEligible = false;
    const pinTipTextId = `smart-search-pin-tip-${randomId()}`;

    const positionPinTip = () => {
      if (!pinTip || pinTip.hidden) return;
      const rect = pinEl.getBoundingClientRect();
      const panel = resultsEl.getBoundingClientRect();
      if (!rect.width || !panel.width) {
        hidePinTip();
        return;
      }
      const width = Math.min(300, panel.width - 16);
      const left = Math.max(
        8,
        Math.min(rect.left - panel.left - 10, panel.width - width - 8),
      );
      pinTip.style.width = `${width}px`;
      pinTip.style.left = `${left}px`;
      pinTip.style.top = `${Math.max(8, rect.bottom + 12 - panel.top)}px`;
      pinTip.style.setProperty(
        "--smart-search-pin-tip-arrow",
        `${Math.max(12, Math.min(rect.left - panel.left + 16 - left - 7, width - 26))}px`,
      );
    };

    const hidePinTip = () => {
      clearTimeout(pinTipTimer);
      if (!pinTip || pinTip.hidden) return;
      pinTip.hidden = true;
      input.removeAttribute("aria-describedby");
    };

    const dismissPinTip = () => {
      pinTipEligible = false;
      updateTips({ pinDone: true });
      hidePinTip();
    };

    const ensurePinTip = () => {
      if (pinTip) return pinTip;
      pinTip = document.createElement("div");
      pinTip.className = "smart-search__pin-tip";
      pinTip.hidden = true;
      pinTip.setAttribute("role", "dialog");
      pinTip.setAttribute("aria-label", "Search pinned");
      pinTip.innerHTML = `
        <span class="smart-search__pin-tip-arrow" aria-hidden="true"></span>
        <p class="smart-search__pin-tip-title">${pinIconSvg}Search pinned</p>
        <p class="smart-search__pin-tip-text" id="${pinTipTextId}">Type here to ask about these results.</p>
        <div class="smart-search__pin-tip-actions">
          <button type="button" class="smart-search__pin-tip-try" data-pin-tip-try></button>
          <button type="button" class="smart-search__pin-tip-ok" data-pin-tip-ok>Got it</button>
        </div>`;
      pinTip.addEventListener(
        "click",
        (event) => {
          const tryButton = event.target.closest("[data-pin-tip-try]");
          if (tryButton) {
            const question = tryButton.dataset.question;
            dismissPinTip();
            if (question && activeResultState) {
              track("follow_up_suggestion_clicked", {
                query: question,
                source: "pin-tip",
              });
              askFollowUp(activeResultState, question, { source: "starter" });
            }
            return;
          }
          if (event.target.closest("[data-pin-tip-ok]")) dismissPinTip();
        },
        { signal },
      );
      resultsEl.appendChild(pinTip);
      return pinTip;
    };

    const pinTipWanted = () =>
      pinTipEligible &&
      mobileConversationActive() &&
      !isAsking() &&
      !readTips().pinDone;

    const showPinTip = () => {
      if (!pinTipWanted()) return;
      const tip = ensurePinTip();
      const tryButton = tip.querySelector("[data-pin-tip-try]");
      const question = activeResultState?.suggestedQuestions?.[0] || "";
      tryButton.hidden = !question;
      tryButton.dataset.question = question;
      tryButton.textContent = question ? `Try “${question}”` : "";
      tip.hidden = false;
      positionPinTip();
      input.setAttribute("aria-describedby", pinTipTextId);
      pinEl.classList.remove("smart-search__pin--pulse");
      void pinEl.offsetWidth;
      pinEl.classList.add("smart-search__pin--pulse");
    };

    const schedulePinTip = () => {
      clearTimeout(pinTipTimer);
      if (!pinTipWanted()) {
        hidePinTip();
        return;
      }
      if (pinTip && !pinTip.hidden) {
        positionPinTip();
        return;
      }
      // After the pin has finished growing, so the arrow lands on it.
      pinTipTimer = setTimeout(showPinTip, 450);
    };

    // The answer tip is a callout attached under the answer strip, shown when
    // a phone shopper asks their first question (and their second, if the
    // first went unacknowledged). It pushes the cards down rather than
    // covering the picks it points at.
    const answerTipHtml = (state) =>
      state.answerTip
        ? `<div class="smart-search__answer-tip${state.answerTip === "enter" ? " smart-search__answer-tip--enter" : ""}" role="note">
            <span class="smart-search__answer-tip-text"><span aria-hidden="true">✦</span> Your answer shows here</span>
            <button type="button" class="smart-search__answer-tip-ok" data-answer-tip-dismiss>Got it</button>
          </div>`
        : "";

    const dismissAnswerTip = () => {
      const state = activeResultState;
      if (!state?.answerTip) return;
      state.answerTip = null;
      updateTips({ answerDone: true });
      const tip = resultsEl.querySelector(".smart-search__answer-tip");
      if (!tip) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        tip.remove();
        return;
      }
      tip.classList.add("smart-search__answer-tip--leaving");
      const remove = () => tip.remove();
      tip.addEventListener("animationend", remove, { once: true });
      setTimeout(remove, 400);
    };

    const offerAnswerTip = (state) => {
      if (!isMobilePanel()) return;
      const tips = readTips();
      const shows = Number(tips.answerShows) || 0;
      if (tips.answerDone || shows >= ANSWER_TIP_MAX_SHOWS) return;
      if (!state.answerTip) state.answerTip = "enter";
      updateTips({ answerShows: shows + 1 });
    };

    // A search can pin once it has results that can still be asked about:
    // the full results' context token, or quick matches while that token is
    // on its way. If the AI search failed, the bar stays a plain search bar.
    const pinnableState = (state) => {
      // On WooCommerce a local search may have no assistant at all.
      if (platformAdapter && !platformAdapter.questions) return Boolean(state?.query && state.searchContextToken);
      return Boolean(
        state?.query && (state.searchContextToken || state.semanticPending),
      );
    };

    const pinQuery = (state) => {
      if (!isMobilePanel() || !pinnableState(state)) return;
      pinOnArrival = false;
      if (pinnedQuery === state.query) {
        syncConversationBar();
        return;
      }
      pinnedQuery = state.query;
      measuredPinLabel = "";
      if (input.value.trim() === state.query) input.value = "";
      // The label grows out of the pin, so the query reads as moving into it.
      field.classList.add("smart-search__field--pin-entering");
      syncConversationBar();
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          field.classList.remove("smart-search__field--pin-entering"),
        ),
      );
      const tips = readTips();
      const shows = Number(tips.pinShows) || 0;
      pinTipEligible = !tips.pinDone && shows < PIN_TIP_MAX_SHOWS;
      if (pinTipEligible) updateTips({ pinShows: shows + 1 });
      schedulePinTip();
    };

    const unpinQuery = () => {
      if (!pinnedQuery) return;
      pinnedQuery = "";
      askingDeferred = false;
      measuredPinLabel = "";
      pinTipEligible = false;
      hidePinTip();
      syncConversationBar();
    };

    // The typing layer covers only what the keyboard leaves visible, so its
    // "Back to results" strip sits just above the keyboard, not behind it.
    const updateAskHeight = () => {
      const rect = resultsEl.getBoundingClientRect();
      const viewport = window.visualViewport;
      const visibleBottom = viewport
        ? viewport.offsetTop + viewport.height
        : window.innerHeight;
      // Never taller than what's visible, however little that is: the
      // "Back to results" strip has to stay above the keyboard.
      const height = Math.max(
        0,
        Math.min(rect.height || visibleBottom, visibleBottom - rect.top),
      );
      resultsEl.style.setProperty(
        "--smart-search-ask-height",
        `${Math.round(height)}px`,
      );
    };

    const clearSearchPageState = () => {
      try {
        window.sessionStorage.removeItem(SEARCH_RESUME_KEY);
      } catch {
        // Storage can be unavailable in privacy-restricted storefronts.
      }
    };

    const persistSearchPageState = (state, destinationUrl) => {
      if (
        !state ||
        state.semanticPending ||
        state.semanticFailed ||
        state.followUpPending
      ) {
        return false;
      }

      const destination = new URL(destinationUrl, window.location.href);
      const destinationQuery = String(
        destination.searchParams.get("smart_search_query") ||
          destination.searchParams.get("q") ||
          "",
      ).trim();
      if (
        destination.origin !== window.location.origin ||
        normalizedPathname(destination.pathname) !==
          normalizedPathname(searchPageUrl.pathname) ||
        normalizedResumeQuery(destinationQuery) !==
          normalizedResumeQuery(state.query)
      ) {
        return false;
      }

      try {
        window.sessionStorage.setItem(
          SEARCH_RESUME_KEY,
          JSON.stringify({
            version: 1,
            savedAt: Date.now(),
            origin: window.location.origin,
            searchPath: normalizedPathname(searchPageUrl.pathname),
            query: String(state.query || "").trim().slice(0, 500),
            nativeQuery: String(
              destination.searchParams.get("q") || "",
            ).trim(),
            searchId: activeSearchId,
            state: {
              ...state,
              conversation: Array.isArray(state.conversation)
                ? state.conversation.slice(-10)
                : [],
              semanticPending: false,
              followUpPending: false,
              focusConversationInput: false,
              answerSheetOpen: false,
            },
          }),
        );
        return true;
      } catch {
        return false;
      }
    };

    const restoreSearchPageState = (query) => {
      try {
        const saved = JSON.parse(
          window.sessionStorage.getItem(SEARCH_RESUME_KEY) || "null",
        );
        const state = saved?.state;
        const expired =
          !Number.isFinite(saved?.savedAt) ||
          Date.now() - saved.savedAt > SEARCH_RESUME_TTL_MS;
        const invalid =
          saved?.version !== 1 ||
          expired ||
          saved.origin !== window.location.origin ||
          saved.searchPath !== normalizedPathname(searchPageUrl.pathname) ||
          normalizedResumeQuery(saved.query) !== normalizedResumeQuery(query) ||
          !state ||
          !Array.isArray(state.results) ||
          !Array.isArray(state.baseResults) ||
          state.semanticPending ||
          state.semanticFailed ||
          state.followUpPending;
        if (invalid) {
          clearSearchPageState();
          return null;
        }

        return {
          searchId:
            typeof saved.searchId === "string" ? saved.searchId : null,
          state: {
            ...state,
            query: saved.query,
            conversation: Array.isArray(state.conversation)
              ? state.conversation.slice(-10)
              : [],
            suggestedQuestions: Array.isArray(state.suggestedQuestions)
              ? state.suggestedQuestions
              : [],
            relatedProductIds: Array.isArray(state.relatedProductIds)
              ? state.relatedProductIds
              : [],
            semanticPending: false,
            followUpPending: false,
            focusConversationInput: false,
            answerSheetOpen: false,
          },
        };
      } catch {
        clearSearchPageState();
        return null;
      }
    };

    const buildNativeResultsUrl = (state) => {
      if (platformAdapter) return platformAdapter.resultsUrl(state.query);
      const destination = new URL(searchPageUrl.href);
      const buyerQuery = String(state?.query || "").trim().slice(0, 500);
      const constraints = constraintsFromFilterAction(
        state?.resultAction,
        fastCommerceConstraints(buyerQuery),
      );

      destination.search = "";
      // q is the buyer's own words: the native page runs its own search on
      // them and shows its own header/URL, never the internal title-OR
      // query Smart Search matched on. That semantic result set isn't
      // reproduced here — smart_search_query still carries the buyer query
      // so reopening Smart Search resumes the AI session.
      destination.searchParams.set("q", buyerQuery);
      destination.searchParams.set("type", "product");
      destination.searchParams.set("smart_search", "results");
      destination.searchParams.set("smart_search_query", buyerQuery);

      if (constraints.exactPrice !== null) {
        destination.searchParams.set(
          "filter.v.price.gte",
          String(constraints.exactPrice),
        );
        destination.searchParams.set(
          "filter.v.price.lte",
          String(constraints.exactPrice),
        );
      } else {
        if (constraints.minPrice !== null) {
          destination.searchParams.set(
            "filter.v.price.gte",
            String(constraints.minPrice),
          );
        }
        if (constraints.maxPrice !== null) {
          destination.searchParams.set(
            "filter.v.price.lte",
            String(constraints.maxPrice),
          );
        }
      }
      if (constraints.availability === "in_stock") {
        destination.searchParams.set("filter.v.availability", "1");
      } else if (constraints.availability === "out_of_stock") {
        destination.searchParams.set("filter.v.availability", "0");
      }
      if (constraints.sort === "price_asc") {
        destination.searchParams.set("sort_by", "price-ascending");
      } else if (constraints.sort === "price_desc") {
        destination.searchParams.set("sort_by", "price-descending");
      }

      return destination.href;
    };

    const syncNativeContinuationInput = () => {
      if (!isSearchResultsContinuation()) return;
      const buyerQuery = currentSearchPageQuery();
      if (!buyerQuery) return;
      document
        .querySelectorAll('input[name="q"]:not([type="hidden"])')
        .forEach((nativeInput) => {
          nativeInput.value = buyerQuery;
          nativeInput.defaultValue = buyerQuery;
        });
    };

    const visitorId = platformAdapter ? null : storedId(window.localStorage, VISITOR_KEY);
    const sessionId = platformAdapter && !platformAdapter.analytics ? null : storedId(window.sessionStorage, SESSION_KEY);
    const deviceType =
      window.innerWidth < 640
        ? "mobile"
        : window.innerWidth < 1024
          ? "tablet"
          : "desktop";
    let analyticsQueue = [];
    let analyticsTimer = null;

    const flushAnalytics = () => {
      if (platformAdapter && !platformAdapter.analytics) return;
      clearTimeout(analyticsTimer);
      analyticsTimer = null;
      if (!analyticsQueue.length) return;

      const events = analyticsQueue.splice(0, 20);
      (platformAdapter ? platformAdapter.analytics(events) : fetch(`${proxyUrl}?analytics=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events }),
        keepalive: true,
      })).catch(() => {
        // Analytics must never interrupt or delay the shopper's search.
      });

      if (analyticsQueue.length) {
        analyticsTimer = setTimeout(flushAnalytics, ANALYTICS_BATCH_DELAY_MS);
      }
    };

    const track = (eventType, details = {}) => {
      if (platformAdapter && !platformAdapter.analytics) return;
      analyticsQueue.push({
        eventType,
        visitorId,
        sessionId,
        searchId: activeSearchId,
        deviceType,
        occurredAt: new Date().toISOString(),
        ...details,
      });
      if (!analyticsTimer) {
        analyticsTimer = setTimeout(flushAnalytics, ANALYTICS_BATCH_DELAY_MS);
      }
    };

    const usageSearchIdForQuery = (query) => {
      const normalized = String(query || "")
        .trim()
        .toLocaleLowerCase();
      const now = Date.now();
      const isTypingRefinement =
        activeUsageSearchId &&
        now - usageSearchTouchedAt <= USAGE_SEARCH_IDLE_MS &&
        (normalized.startsWith(usageSearchQuery) ||
          usageSearchQuery.startsWith(normalized));
      if (!isTypingRefinement) activeUsageSearchId = randomId();
      usageSearchQuery = normalized;
      usageSearchTouchedAt = now;
      return activeUsageSearchId;
    };

    const beginSearch = (query, source) => {
      activeSearchId = randomId();
      usageSearchIdForQuery(query);
      track("search_submitted", { query, source });
      return activeSearchId;
    };

    // The first N products a search actually rendered, for the search_results
    // analytics event. Bounded and shaped to match the server's ingestion
    // validation (see analyticsProducts in api.search-proxy.jsx).
    const searchResultProducts = (results) =>
      results.slice(0, 8).map((product) => ({
        id: String(product.id),
        title: String(product.title || "")
          .trim()
          .slice(0, 80),
      }));

    const addAnalyticsContext = (params, searchId = activeSearchId) => {
      params.set("analytics_visitor_id", visitorId);
      params.set("analytics_session_id", sessionId);
      if (searchId) params.set("analytics_search_id", searchId);
      if (activeUsageSearchId) {
        params.set("usage_search_id", activeUsageSearchId);
      }
      return params;
    };

    // Kick off once per page load so real examples/recommendations are ready
    // by the time the shopper focuses the field. Falls back to the merchant-
    // configured examples if this fails or the shop has no products. Trending
    // searches never fall back to merchant-demo placeholders.
    const browseDataPromise = (platformAdapter
      ? platformAdapter.browse()
      : fetch(`${proxyUrl}?browse=1`))
      .then(async (response) => {
        if (platformAdapter) return response;
        if (!response.ok) return null;
        const data = await response.json().catch(() => null);
        return data?.ok === false ? null : data;
      })
      .catch(() => null)
      .then((data) => {
        browseData = data;
        if (currentView === "browse") renderBrowsePanel();
        return data;
      });

    // The example settings ship with generic placeholder copy (shoes, gifts,
    // laptop bags); auto-generated store-derived prompts are meant to replace
    // that — but only that. The moment a merchant edits any prompt, their
    // words win over generation.
    const DEFAULT_EXAMPLE_PROMPTS = new Set([
      "Black shoes for a formal event under $150",
      "A birthday gift for my 50yr old sister",
      'Laptop bag that fits a 16" MacBook',
    ]);
    const merchantEditedExamples = examples.some(
      (example) => !DEFAULT_EXAMPLE_PROMPTS.has(example),
    );
    const currentExamples = () =>
      merchantEditedExamples || !browseData?.examples?.length
        ? examples
        : browseData.examples;
    const currentTrends = () => browseData?.trending ?? [];
    const collectionLookupKey = (value) => {
      const noise = new Set([
        "all",
        "above",
        "available",
        "below",
        "category",
        "cheap",
        "collection",
        "discount",
        "discounted",
        "deal",
        "deals",
        "find",
        "for",
        "in",
        "less",
        "me",
        "more",
        "only",
        "offer",
        "offers",
        "over",
        "price",
        "promotion",
        "promotions",
        "product",
        "products",
        "rated",
        "rating",
        "sale",
        "shop",
        "show",
        "special",
        "specials",
        "stock",
        "the",
        "than",
        "top",
        "under",
      ]);
      return (
        String(value || "")
          .toLocaleLowerCase()
          .match(/[a-z0-9]+/g) || []
      )
        .filter((term) => !noise.has(term) && !/^\d+$/.test(term))
        .join("");
    };
    const matchingCollection = (query, data = browseData) => {
      const key = collectionLookupKey(query);
      if (!key) return null;
      return (data?.collections || []).find(
        (collection) =>
          collectionLookupKey(collection.title) === key ||
          collectionLookupKey(collection.handle) === key,
      );
    };

    const abortSearches = () => {
      searchController?.abort();
      followUpController?.abort();
      searchController = null;
      followUpController = null;
    };

    const reportLatency = (query, phase, startedAt, resultCount) => {
      const latencyMs = Math.round(performance.now() - startedAt);
      root.dataset.lastSearchLatencyMs = String(latencyMs);
      root.dispatchEvent(
        new CustomEvent("smart-search:latency", {
          bubbles: true,
          detail: { query, phase, latencyMs, resultCount },
        }),
      );
    };

    const fetchProxyResults = async (query, signal, collection = null) => {
      if (platformAdapter) {
        return platformAdapter.refine(query, { signal, nativeQuery: fastSearchQuery(query), collection });
      }
      const params = new URLSearchParams({ q: query });
      if (collection?.handle) params.set("collection", collection.handle);
      addAnalyticsContext(params);

      const response = await fetch(`${proxyUrl}?${params.toString()}`, {
        signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok === false) {
        const error = new Error(
          data?.error || `Search proxy failed: ${response.status}`,
        );
        error.code = data?.code || "search_proxy_failed";
        error.status = data?.httpStatus || response.status;
        throw error;
      }
      return data;
    };

    const mapPredictiveProduct = (product) => {
      const variants = Array.isArray(product.variants) ? product.variants : [];
      const variant = variants.find((item) => item.available) || variants[0];
      const featuredImage = product.featured_image;
      const imageSource =
        (featuredImage && typeof featuredImage === "object"
          ? featuredImage.url
          : null) || (typeof product.image === "string" ? product.image : null);
      const priceAmount = variant?.price ?? product.price_min ?? product.price;
      const compareAtAmount =
        variant?.compare_at_price ?? product.compare_at_price_min;
      const currentPrice = Number(priceAmount);
      const compareAtPrice = Number(compareAtAmount);
      const onSale =
        Number.isFinite(currentPrice) &&
        Number.isFinite(compareAtPrice) &&
        compareAtPrice > currentPrice;

      return {
        id: String(product.id),
        handle: product.handle || null,
        title: product.title,
        vendor: product.vendor || "",
        subtitle: [product.vendor, product.type].filter(Boolean).join(" · "),
        url: product.url,
        image: imageSource
          ? {
              url: imageSource,
              alt: featuredImage?.alt || product.title,
            }
          : null,
        price:
          priceAmount == null ? null : { amount: priceAmount, currencyCode },
        compareAtPrice: onSale
          ? { amount: compareAtAmount, currencyCode }
          : null,
        onSale,
        discountPercent: onSale
          ? ((compareAtPrice - currentPrice) / compareAtPrice) * 100
          : 0,
        variantId: variant?.id ? String(variant.id) : null,
        available: Boolean(variant?.available ?? product.available),
      };
    };

    const productHandle = (product) => {
      if (product?.handle) return String(product.handle);
      try {
        const match = new URL(
          product?.url || "",
          window.location.origin,
        ).pathname.match(/\/products\/([^/]+)/);
        return match ? decodeURIComponent(match[1]) : null;
      } catch {
        return null;
      }
    };

    const cachedPredictiveVariant = (handle) => {
      const cached = predictiveVariantCache.get(handle);
      if (!cached) return null;
      if (cached.expiresAt <= Date.now()) {
        predictiveVariantCache.delete(handle);
        return null;
      }
      predictiveVariantCache.delete(handle);
      predictiveVariantCache.set(handle, cached);
      return cached.variant;
    };

    const rememberPredictiveVariant = (handle, variant) => {
      predictiveVariantCache.set(handle, {
        variant,
        expiresAt: Date.now() + PREDICTIVE_VARIANT_CACHE_TTL_MS,
      });
      if (predictiveVariantCache.size > PREDICTIVE_VARIANT_CACHE_MAX) {
        predictiveVariantCache.delete(
          predictiveVariantCache.keys().next().value,
        );
      }
      return variant;
    };

    const loadPredictiveVariant = async (product, signal) => {
      if (platformAdapter) return null;
      if (product.variantId) {
        return {
          variantId: product.variantId,
          available: product.available,
        };
      }
      const handle = productHandle(product);
      if (!handle) return null;
      const cached = cachedPredictiveVariant(handle);
      if (cached) return cached;

      const response = await fetch(
        `${routeRoot}products/${encodeURIComponent(handle)}.js`,
        { signal, headers: { Accept: "application/json" } },
      );
      if (!response.ok) return null;
      const productJson = await response.json();
      const variants = Array.isArray(productJson?.variants)
        ? productJson.variants
        : [];
      const targetPrice = Number(product.price?.amount);
      const priceMatch = Number.isFinite(targetPrice)
        ? variants.find(
            (variant) =>
              variant.available && Number(variant.price) / 100 === targetPrice,
          )
        : null;
      const variant =
        priceMatch || variants.find((item) => item.available) || variants[0];
      const result = variant
        ? {
            variantId: String(variant.id),
            available: Boolean(variant.available),
          }
        : { variantId: null, available: false };
      return rememberPredictiveVariant(handle, result);
    };

    const hydratePredictiveVariants = (products, signal) =>
      Promise.all(
        products.map(async (product) => {
          try {
            const variant = await loadPredictiveVariant(product, signal);
            return variant ? { ...product, ...variant } : product;
          } catch (error) {
            if (error.name === "AbortError") throw error;
            return product;
          }
        }),
      );

    const mergePurchasableVariants = (products, hydratedProducts) => {
      const variantsByProductId = new Map(
        hydratedProducts
          .filter((product) => product.variantId)
          .map((product) => [product.id, product]),
      );
      return products.map((product) => {
        if (product.variantId) return product;
        const hydrated = variantsByProductId.get(product.id);
        return hydrated
          ? {
              ...product,
              variantId: hydrated.variantId,
              available: hydrated.available,
            }
          : product;
      });
    };

    const fetchPredictiveProducts = async (query, signal) => {
      const normalizedQuery = fastSearchQuery(query);
      if (!normalizedQuery && !platformAdapter) return [];
      const constraints = fastCommerceConstraints(query);
      const cacheKey = [
        routeRoot,
        currencyCode,
        query.trim().toLowerCase(),
      ].join(":");
      const cached = readFastCache(cacheKey);
      if (cached) return cached;

      if (platformAdapter) {
        const products = await platformAdapter.search(normalizedQuery, signal, query);
        const results = sortFastResults(products.filter((product) => matchesFastConstraints(product, constraints)), constraints);
        writeFastCache(cacheKey, results);
        return results;
      }

      const params = new URLSearchParams({
        q: normalizedQuery,
        "resources[type]": "product",
        "resources[limit]": "6",
        "resources[limit_scope]": "each",
        "resources[options][unavailable_products]": "last",
        "resources[options][fields]":
          "title,product_type,tag,variants.title,vendor",
      });
      const response = await fetch(
        routeRoot + "search/suggest.json?" + params.toString(),
        {
          signal,
          headers: { Accept: "application/json" },
        },
      );
      if (!response.ok) {
        throw new Error("Predictive search failed: " + response.status);
      }

      const data = await response.json();
      const products = data.resources?.results?.products;
      const results = Array.isArray(products)
        ? sortFastResults(
            products
              .map(mapPredictiveProduct)
              .filter((product) =>
                matchesFastConstraints(product, constraints),
              ),
            constraints,
          )
        : [];
      writeFastCache(cacheKey, results);
      return results;
    };

    // Themes commonly wrap app blocks in a container with `overflow: hidden`
    // and a fixed icon-button width (this theme's header icon row clamps app
    // blocks to 44px). That clips the input entirely, so typed text is in the
    // DOM but never visible. Move both the field and the results panel to
    // <body> and position them with `fixed`, leaving a same-sized spacer
    // behind so the header layout doesn't shift.
    const restRect = root.getBoundingClientRect();
    root.style.width = `${restRect.width}px`;
    root.style.height = `${restRect.height}px`;

    document.body.appendChild(field);
    field.classList.add("smart-search__field--portaled");
    document.body.appendChild(resultsEl);
    resultsEl.classList.add("smart-search__results--portaled");

    const isExpanded = () =>
      field.classList.contains("smart-search__field--expanded");
    let expandedTopOffset = null;
    let expandedCenterX = null;

    // Some themes place this block in a row that isn't part of the sticky
    // header group, so on scroll the row (and our anchor) can go off-screen
    // while a separate sticky header stays pinned at the top. Find the
    // bottom edge of whatever's actually pinned there so the expanded bar
    // docks just below it instead of overlapping it or scrolling away.
    // Computed once per expand (not per scroll tick) since it's a DOM-wide scan.
    const findStickyHeaderBottom = () => {
      const margin = 8;
      let bottom = 0;
      document.querySelectorAll("body *").forEach((el) => {
        if (
          el === field ||
          field.contains(el) ||
          el === resultsEl ||
          resultsEl.contains(el)
        )
          return;
        const style = getComputedStyle(el);
        if (style.position !== "sticky" && style.position !== "fixed") return;
        const rect = el.getBoundingClientRect();
        if (
          rect.top <= margin &&
          rect.height > 0 &&
          rect.bottom > bottom &&
          rect.bottom < window.innerHeight * 0.6
        ) {
          bottom = rect.bottom;
        }
      });
      return bottom;
    };

    const positionField = () => {
      const anchor = root.getBoundingClientRect();
      const margin = 8;

      if (!isExpanded()) {
        field.style.top = `${anchor.top}px`;
        field.style.left = `${anchor.left}px`;
        field.style.width = `${anchor.width}px`;
        return;
      }

      const maxWidth = window.innerWidth - margin * 2;
      const width = Math.min(560, maxWidth);
      // Horizontal center and vertical dock point are both captured once at
      // expand time (see expandField) and reused for the whole session,
      // rather than re-read from the anchor on every scroll tick. Some
      // themes hide/collapse a non-sticky row on scroll, which would
      // otherwise make the anchor's rect momentarily collapse to zero and
      // yank the bar to the edge.
      const centerX = expandedCenterX ?? anchor.left + anchor.width / 2;
      let left = centerX - width / 2;
      left = Math.max(
        margin,
        Math.min(left, window.innerWidth - width - margin),
      );
      const top =
        expandedTopOffset > 0
          ? expandedTopOffset + margin
          : Math.max(anchor.top, margin);

      field.style.top = `${top}px`;
      field.style.left = `${left}px`;
      field.style.width = `${width}px`;
    };

    const expandField = () => {
      const anchor = root.getBoundingClientRect();
      expandedTopOffset = findStickyHeaderBottom();
      expandedCenterX =
        anchor.width > 0
          ? anchor.left + anchor.width / 2
          : window.innerWidth / 2;
      field.classList.add("smart-search__field--expanded");
      positionField();
    };

    const collapseField = () => {
      field.classList.remove("smart-search__field--expanded");
      expandedTopOffset = null;
      expandedCenterX = null;
      positionField();
    };

    const PANEL_GAP = 8;
    const CARD_TARGET_WIDTH = 145;
    // The proxy sends browse products in rows of five.
    const BROWSE_ROW_SIZE = 5;

    // Drawer and full-screen placements: the takeover runtime sizes the panel
    // to its own surface in CSS, so only the column count and height budget
    // follow that surface here. Phones keep the overlay's layout.
    const SHEET_CONTENT_MAX = 1200;
    const positionSheetResults = () => {
      const sheetWidth =
        parseFloat(
          resultsEl.style.getPropertyValue("--smart-search-sheet-width"),
        ) || 720;
      const width =
        resultsEl.dataset.smartSearchPlacement === "fullscreen"
          ? Math.min(window.innerWidth, SHEET_CONTENT_MAX)
          : Math.min(sheetWidth, window.innerWidth - 48);
      // The panel starts 12px below the field. Measured on every layout,
      // because the field moves when the window crosses the phone width.
      const top = Math.round(field.getBoundingClientRect().bottom + 12);
      resultsEl.style.setProperty("--smart-search-sheet-top", `${top}px`);
      resultsEl.style.setProperty(
        "--smart-search-panel-max",
        `${Math.max(0, Math.round(window.innerHeight - top))}px`,
      );
      const columns = Math.max(
        2,
        Math.min(5, Math.round((width - 22) / (CARD_TARGET_WIDTH + 10))),
      );
      resultsEl.style.setProperty("--smart-search-columns", String(columns));
    };

    const positionResults = () => {
      if (resultsEl.dataset.smartSearchPlacement && !isMobilePanel()) {
        positionSheetResults();
        return;
      }
      const rect = input.getBoundingClientRect();
      const margin = 8;
      const maxWidth = window.innerWidth - margin * 2;
      const width = Math.min(Math.max(rect.width, 800), maxWidth);
      // Center under the search bar, then clamp so the panel can never spill
      // past either side of the viewport.
      let left = rect.left + rect.width / 2 - width / 2;
      left = Math.min(left, window.innerWidth - width - margin);
      left = Math.max(margin, left);

      resultsEl.style.top = `${rect.bottom}px`;
      resultsEl.style.left = `${left}px`;
      resultsEl.style.width = `${width}px`;

      // The panel owns exactly the room between the field and the bottom of
      // the viewport, less the gap above it and a matching one below.
      const available = window.innerHeight - rect.bottom - PANEL_GAP * 2;
      resultsEl.style.setProperty(
        "--smart-search-panel-max",
        `${Math.max(0, Math.round(available))}px`,
      );
      // Narrow cards, so the column count follows the panel's real width
      // rather than a viewport breakpoint the panel doesn't match.
      // Capped at five to match the row size the proxy returns products in, so
      // the last row is never ragged.
      // Rounded, not floored: flooring a panel that fits 2.9 cards drops to two
      // very wide cards, which is the opposite of what these cards are for.
      const columns = Math.max(
        2,
        Math.min(5, Math.round((width - 22) / (CARD_TARGET_WIDTH + 10))),
      );
      resultsEl.style.setProperty("--smart-search-columns", String(columns));
    };

    // Nothing in the panel may scroll, so anything that doesn't fit the height
    // measured above is trimmed here — whole card rows first, then the least
    // valuable sections, and only as a last resort by shortening the cards.
    const fitPanel = () => {
      if (
        resultsEl.classList.contains("smart-search__results--conversation-mode")
      )
        return;
      const overflow = () => resultsEl.scrollHeight - resultsEl.clientHeight;
      if (overflow() <= 1) return;

      const grid = resultsEl.querySelector(
        ".smart-search__grid, .smart-search__skeleton-grid",
      );
      if (grid) {
        const columns =
          Number(
            getComputedStyle(grid).getPropertyValue("--smart-search-columns"),
          ) || 1;
        // Give up one whole row at a time, so a grid that had to be cut short
        // reads as a deliberate first page rather than a row sliced in half.
        let rows = Math.ceil(grid.children.length / columns);
        while (overflow() > 1 && rows > 1) {
          rows -= 1;
          while (grid.children.length > rows * columns)
            grid.lastElementChild.remove();
        }

        // Keep the heading honest about what survived the trim.
        const total = Number(grid.dataset.total);
        const label = resultsEl.querySelector("[data-result-label]");
        if (label && total && grid.children.length < total) {
          label.textContent = `Top ${grid.children.length} of ${total} semantic matches`;
        }
      }

      for (const selector of [
        ".smart-search__chip--trending",
        ".smart-search__list-item",
        ".smart-search__chip--recent",
      ]) {
        const nodes = Array.from(resultsEl.querySelectorAll(selector));
        while (overflow() > 1 && nodes.length > 1) nodes.pop().remove();
      }

      // Whole context sections go next, least useful to the shopper first.
      // Products survive because they're the only actionable part of the panel.
      for (const name of ["recent", "examples"]) {
        if (overflow() <= 1) break;
        resultsEl.querySelector(`[data-section="${name}"]`)?.remove();
      }

      // A last row that still doesn't fit is shortened rather than clipped.
      // Each pass re-measures, because shortening cards can reflow a wrapped
      // label above them; the overlay shrinks with the card so the product
      // photo keeps most of the space.
      const firstCard = grid?.firstElementChild;
      for (let pass = 0; firstCard && pass < 3 && overflow() > 1; pass += 1) {
        const box = firstCard.getBoundingClientRect();
        const height = Math.max(box.width * 0.7, box.height - overflow());
        if (height >= box.height - 1) break;
        grid.style.setProperty(
          "--smart-search-card-aspect",
          `${box.width} / ${height}`,
        );
        grid.style.setProperty(
          "--smart-search-card-chrome",
          `${Math.min(58, Math.round(height * 0.45))}px`,
        );
      }

      // On an exceptionally short viewport, a browse panel may still have no
      // room for a complete card after every other section has gone.
      if (overflow() > 1) {
        resultsEl.querySelector('[data-section="recommended"]')?.remove();
      }
    };

    // The proxy sends up to two rows of five browse products. The centred
    // overlay and phones show one row. Drawers, full screen and a theme's own
    // surface have the height for more, so they keep whole rows and fitPanel
    // drops the ones that don't fit. Either way no ragged extra row is left
    // when the panel has fewer columns.
    const trimRaggedBrowseRow = () => {
      const grid = resultsEl.querySelector(
        '[data-section="recommended"] .smart-search__grid',
      );
      if (!grid) return;
      const columns = Number(
        getComputedStyle(grid).getPropertyValue("--smart-search-columns"),
      );
      const count = grid.children.length;
      // Drawers and full screen are tall enough for whole extra rows.
      const tall = resultsEl.dataset.smartSearchPlacement && !isMobilePanel();
      // The List card style has one product per row, so a proxy row of five
      // is five list rows: the overlay keeps those, taller panels keep all.
      if (resultsEl.dataset.cardStyle === "list") {
        const keep = tall ? count : Math.min(count, BROWSE_ROW_SIZE);
        while (grid.children.length > keep) grid.lastElementChild.remove();
        return;
      }
      if (!(columns >= 2) || count <= columns) return;
      const keep = tall ? count - (count % columns) : columns;
      while (grid.children.length > keep) grid.lastElementChild.remove();
    };

    const show = (html) => {
      // Parsed in a detached template, not via resultsEl.innerHTML: if the
      // panel ever sits inside a <form>, the HTML parser drops nested <form>
      // tags, which would turn the follow-up form's Ask into a submission of
      // the outer form.
      const template = document.createElement("template");
      template.innerHTML = html;
      resultsEl.replaceChildren(template.content);
      if (pinTip) resultsEl.appendChild(pinTip);
      positionResults();
      resultsEl.hidden = false;
      trimRaggedBrowseRow();
      input.setAttribute("aria-expanded", "true");
      // Phone cards are three to a row, too narrow for a scrolling title, so
      // titles wrap to two lines there instead (see smart-search.css).
      setupProductCards(resultsEl, {
        marquee: titleMarquee && !isMobilePanel(),
      });
      fitPanel();
      syncConversationBar();
    };

    const hideResults = () => {
      resultsEl.hidden = true;
      input.setAttribute("aria-expanded", "false");
      syncConversationBar();
      hidePinTip();
    };

    // A follow-up click can synchronously rerender resultsEl before the same
    // click reaches the document listener. At that point event.target belongs
    // to the detached, previous panel DOM, so Node.contains() alone falsely
    // treats the click as outside and closes the freshly rendered workspace.
    // The event propagation path is captured before dispatch and therefore
    // continues to identify the original in-panel click across that rerender.
    // A takeover drawer or full-screen surface drawn behind this panel
    // (marked with the panel's id) counts as inside too.
    const isOwnSheet = (element) =>
      element instanceof Element &&
      Boolean(resultsEl.id) &&
      element.dataset.smartSearchSheetFor === resultsEl.id;

    const eventOriginatedInsideSearch = (event) => {
      const path =
        typeof event.composedPath === "function" ? event.composedPath() : [];
      return (
        path.includes(field) ||
        path.includes(resultsEl) ||
        path.some(isOwnSheet) ||
        field.contains(event.target) ||
        resultsEl.contains(event.target)
      );
    };

    const publishCartUpdate = (cart, addedProduct = null) => {
      if (!cart) return;
      if (platformAdapter) {
        platformAdapter.publishCart(cart);
        return;
      }

      // Shopify themes do not share one cart-refresh API. Publish the native
      // event used by Fox/Horizon-style themes, then emit neutral events for
      // other themes and app integrations. The direct DOM update is the final
      // fallback for a header that exposes only a cart-count element.
      const pubsub = window.FoxTheme?.pubsub;
      const cartUpdateEvent = pubsub?.PUB_SUB_EVENTS?.cartUpdate;
      if (typeof pubsub?.publish === "function" && cartUpdateEvent) {
        pubsub.publish(cartUpdateEvent, { cart, source: "smart-search" });
      }

      document.querySelectorAll("cart-count").forEach((el) => {
        el.textContent = cart.item_count > 99 ? "99+" : String(cart.item_count);
        el.hidden = cart.item_count === 0;
        el.setAttribute(
          "aria-label",
          `${cart.item_count} item${cart.item_count === 1 ? "" : "s"}`,
        );
      });
      document.documentElement.classList.toggle(
        "cart-has-items",
        cart.item_count > 0,
      );

      const detail = { cart, source: "smart-search", addedProduct };
      document.dispatchEvent(new CustomEvent("cart:updated", { detail }));
      document.dispatchEvent(new CustomEvent("cart:refresh", { detail }));
      window.dispatchEvent(
        new CustomEvent("smart-search:cart-updated", { detail }),
      );
    };

    const renderNativeCart = (addedState, trigger) => {
      for (const selector of ["cart-drawer", "cart-notification"]) {
        const cartSurface = document.querySelector(selector);
        if (typeof cartSurface?.renderContents === "function") {
          cartSurface.renderContents(addedState);
        }
      }

      const drawer = document.querySelector("cart-drawer");
      if (typeof drawer?.show === "function") drawer.show(trigger);
      if (typeof drawer?.open === "function") drawer.open(trigger);
    };

    const cartCountHtml = platformAdapter?.cartUrl
      ? `<a class="smart-search__cart-count" data-cart-count href="${escapeHtml(platformAdapter.cartUrl)}">Cart</a>`
      : '<span class="smart-search__cart-count" data-cart-count>Cart</span>';

    const fetchCartCount = async ({
      publish = false,
      addedProduct = null,
    } = {}) => {
      try {
        const response = platformAdapter ? await platformAdapter.cart({ publish }) : await fetch(`${routeRoot}cart.js`, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return null;
        const cart = await response.json();
        resultsEl.querySelectorAll("[data-cart-count]").forEach((el) => {
          el.textContent = `Cart · ${cart.item_count} item${cart.item_count === 1 ? "" : "s"}`;
        });
        if (publish) publishCartUpdate(cart, addedProduct);
        return cart;
      } catch {
        // Cart count is a nice-to-have; ignore failures.
        return null;
      }
    };

    // State 1a: empty & focused — example prompts drawn from the shop's own
    // catalog prompts combined with privacy-thresholded store trends, the
    // shopper's own recent searches, and real recommended products.
    const renderBrowsePanel = () => {
      activeResultState = null;
      resultsEl.classList.remove("smart-search__results--conversation-mode");
      currentView = "browse";
      rerender = renderBrowsePanel;
      const recent = getRecent();
      const shownExamples = currentExamples();
      const shownTrends = currentTrends();
      const trendKeys = new Set(
        shownTrends.map((trend) => trend.query.trim().toLocaleLowerCase()),
      );
      const promptChips = [
        ...shownExamples
          .filter(
            (example) => !trendKeys.has(example.trim().toLocaleLowerCase()),
          )
          .map((example) => chip(example, { label: `"${example}"` })),
        ...shownTrends.map((trend) => chip(trend.query, { trending: true })),
      ];

      const examplesHtml = promptChips.length
        ? section(
            "examples",
            `
              <div class="smart-search__section-label">Try asking for</div>
              <div class="smart-search__chips">
                ${promptChips.join("")}
              </div>
            `,
          )
        : "";

      // Recent searches ride as one wrapping row of chips rather than a stack
      // of full-width rows: same information, a third of the height.
      const recentHtml = recent.length
        ? section(
            "recent",
            `
              <div class="smart-search__section-label">Last searched</div>
              <div class="smart-search__chips">
                ${recent.map((item) => chip(item, { recent: true })).join("")}
              </div>
            `,
          )
        : "";

      const recommended = browseData?.recommended ?? [];
      const recommendedHeading =
        typeof browseData?.recommendedHeading === "string" &&
        browseData.recommendedHeading.trim()
          ? escapeHtml(browseData.recommendedHeading)
          : "You might like";
      const recommendedHtml = recommended.length
        ? section(
            "recommended",
            `
              <div class="smart-search__section-label">${recommendedHeading}</div>
              <div class="smart-search__grid">${recommended.map(cardHtml).join("")}</div>
            `,
          )
        : "";

      const html = examplesHtml + recentHtml + recommendedHtml;
      if (!html) {
        hideResults();
        return;
      }
      show(html);
    };

    // State 1b (lightweight, non-LLM version): as the shopper types, surface
    // matching example/recent/trending terms as instant completions while the
    // debounce timer for the real product search is still running.
    const renderCompletions = (query) => {
      activeResultState = null;
      resultsEl.classList.remove("smart-search__results--conversation-mode");
      currentView = "completions";
      rerender = () => renderCompletions(query);
      const pool = [
        ...currentExamples(),
        ...getRecent(),
        ...currentTrends().map((trend) => trend.query),
      ];
      const seen = new Set();
      const matches = pool.filter((item) => {
        const key = item.toLowerCase();
        if (!key.includes(query.toLowerCase()) || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      if (!matches.length) return;
      show(
        section(
          "completions",
          `<div class="smart-search__section-label">Completions</div>${matches.map(listItem).join("")}`,
        ),
      );
    };

    // State 1c: submitted, waiting on the real product search.
    const renderLoading = () => {
      activeResultState = null;
      resultsEl.classList.remove("smart-search__results--conversation-mode");
      currentView = "loading";
      rerender = renderLoading;
      const card = `
        <div class="smart-search__skeleton-card">
          <div class="smart-search__skeleton-image"></div>
          <div class="smart-search__skeleton-line"></div>
          <div class="smart-search__skeleton-line smart-search__skeleton-line--short"></div>
        </div>
      `;
      show(
        section(
          "loading",
          `<div class="smart-search__section-label">Searching…</div>` +
            `<div class="smart-search__skeleton-grid">${card.repeat(5)}</div>`,
        ),
      );
    };

    const prioritizedProducts = (products, productIds) => {
      const rankById = new Map(
        (Array.isArray(productIds) ? productIds : []).map((id, index) => [
          id,
          index,
        ]),
      );
      return [...products].sort((left, right) => {
        const leftRank = rankById.get(left.id);
        const rightRank = rankById.get(right.id);
        if (leftRank === undefined && rightRank === undefined) return 0;
        if (leftRank === undefined) return 1;
        if (rightRank === undefined) return -1;
        return leftRank - rightRank;
      });
    };

    const addLabel = escapeHtml(root.dataset.addLabel || "Add");
    const soldOutLabel = escapeHtml(root.dataset.soldOutLabel || "Sold out");
    const addingLabel = root.dataset.addingLabel || "Adding…";
    const addedLabel = root.dataset.addedLabel || "Added ✓";

    const cardHtml = (product, index, state = {}) => {
      const image = platformAdapter ? product.image?.url : imageUrl(product.image, 600);
      const price = formatPrice(product.price);
      const compareAtPrice = product.onSale
        ? formatPrice(product.compareAtPrice)
        : "";
      const soldOut = product.available === false;
      // Shown on the photo by the takeover's card styles (hidden elsewhere):
      // sold out wins over a sale.
      const saleAmount = Number(product.price?.amount);
      const compareAmount = Number(product.compareAtPrice?.amount);
      const discount =
        compareAtPrice && compareAmount > saleAmount && saleAmount > 0
          ? Math.round(((compareAmount - saleAmount) / compareAmount) * 100)
          : 0;
      const badge = soldOut
        ? `<span class="smart-search__card-badge">${soldOutLabel}</span>`
        : discount > 0
          ? `<span class="smart-search__card-badge smart-search__card-badge--sale">−${discount}%</span>`
          : "";
      const vendor = typeof product.vendor === "string" ? product.vendor.trim() : "";
      const recommendationRank = (state.recommendedProductIds || []).indexOf(
        product.id,
      );
      const recommended = recommendationRank >= 0;
      const pulse =
        recommended && state.recommendationPulse && !state.answerRevealing;
      const trackingAttributes = `
        data-track-product
        data-product-id="${escapeHtml(product.id)}"
        data-product-title="${escapeHtml(product.title)}"
        data-product-url="${escapeHtml(product.url)}"
        data-product-position="${index + 1}"
      `;

      return `
        <div
          class="smart-search__card${recommended ? " smart-search__card--recommended" : ""}${pulse ? " smart-search__card--recommendation-pulse" : ""}${soldOut ? " smart-search__card--sold-out" : ""}"
          data-product-card-id="${escapeHtml(product.id)}"
          ${recommended ? 'tabindex="-1"' : ""}
        >
          <a class="smart-search__card-image-link" href="${escapeHtml(product.url)}" ${trackingAttributes}>
            ${
              image
                ? `<img class="smart-search__card-image" ${platformAdapter ? "" : 'crossorigin="anonymous"'} src="${escapeHtml(image)}" alt="${escapeHtml(product.image.alt)}" loading="lazy">`
                : '<div class="smart-search__card-image smart-search__card-image--placeholder">—</div>'
            }
            ${badge}
          </a>
          <a class="smart-search__card-open" href="${escapeHtml(product.url)}" aria-label="Go to ${escapeHtml(product.title)} product page" ${trackingAttributes}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
              <polyline points="15 3 21 3 21 9"></polyline>
              <line x1="10" y1="14" x2="21" y2="3"></line>
            </svg>
          </a>
          <div class="smart-search__card-overlay">
            ${vendor ? `<span class="smart-search__card-vendor">${escapeHtml(vendor)}</span>` : ""}
            <a class="smart-search__card-title" href="${escapeHtml(product.url)}" ${trackingAttributes}><span class="smart-search__marquee-inner"><span>${escapeHtml(product.title)}</span></span></a>
            <div class="smart-search__card-footer">
              <span class="smart-search__card-price${compareAtPrice ? " smart-search__card-price--sale" : ""}">
                <span>${escapeHtml(price)}</span>
                ${compareAtPrice ? `<s class="smart-search__card-compare-price">${escapeHtml(compareAtPrice)}</s>` : ""}
              </span>
              ${
                product.variantId
                  ? `<button
                      type="button"
                      class="smart-search__add-to-cart"
                      data-variant-id="${escapeHtml(product.variantId)}"
                      aria-label="Add ${escapeHtml(product.title)} to cart"
                      ${trackingAttributes}
                      ${product.available ? "" : "disabled"}
                    >${product.available ? addLabel : soldOutLabel}</button>`
                  : ""
              }
            </div>
          </div>
        </div>
      `;
    };

    const fallbackAnswerHtml = (content) => {
      const sentences = String(content || "")
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim())
        .filter(Boolean);
      const paragraphs = sentences.length ? sentences : [String(content || "")];
      return paragraphs
        .slice(0, 3)
        .map(
          (paragraph) =>
            `<p class="smart-search__answer-copy">${escapeHtml(paragraph)}</p>`,
        )
        .join("");
    };

    // The store's own blog articles an answer drew on. The server only sends
    // /blogs/<blog>/<article> paths; they are prefixed with the storefront's
    // locale root so a shopper on /fr/ stays in French.
    const answerSources = (message) =>
      (Array.isArray(message?.sources) ? message.sources : [])
        .filter(
          (source) =>
            source?.title &&
            /^\/blogs\/[^/]+\/[^/]+$/.test(String(source.url || "")),
        )
        .slice(0, 2);
    // The main post is shown as a card quoting the sentence the answer relied
    // on (the server only sends a quote it found word for word in the post);
    // any other post is a plain link under it. Without a quote, every post is
    // a compact chip.
    const answerSourcesHtml = (message, className = "") => {
      const sources = answerSources(message);
      if (!sources.length) return "";
      const root = String(window.Shopify?.routes?.root || "/").replace(
        /\/+$/,
        "",
      );
      const href = (source) => escapeHtml(`${root}${source.url}`);
      const [main, ...rest] = sources;
      const quote = typeof main.quote === "string" ? main.quote.trim() : "";
      const body = quote
        ? `<a class="smart-search__answer-guide" href="${href(main)}">
            <q class="smart-search__answer-guide-quote">${escapeHtml(quote)}</q>
            <span class="smart-search__answer-guide-title">${escapeHtml(main.title)}</span>
            <span class="smart-search__answer-guide-cta">Read the article <span aria-hidden="true">→</span></span>
          </a>
          ${
            rest.length
              ? `<span class="smart-search__answer-also">Also: ${rest
                  .map(
                    (source) =>
                      `<a class="smart-search__answer-source" href="${href(source)}">${escapeHtml(source.title)}</a>`,
                  )
                  .join(", ")}</span>`
              : ""
          }`
        : `<span class="smart-search__answer-chips">${sources
            .map(
              (source) =>
                `<a class="smart-search__answer-chip" href="${href(source)}" title="${escapeHtml(source.title)}"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.5c2-.8 4-.8 6 .5 2-1.3 4-1.3 6-.5v9c-2-.8-4-.8-6 .5-2-1.3-4-1.3-6-.5z"></path><path d="M8 4v9"></path></svg><span>${escapeHtml(source.title)}</span></a>`,
            )
            .join("")}</span>`;
      return `
        <div class="smart-search__answer-sources${className ? ` ${className}` : ""}">
          <span class="smart-search__answer-sources-label">From the store's blog</span>
          ${body}
        </div>`;
    };

    const assistantMessageHtml = (message) => {
      const presentation = message?.presentation;
      const recommendations = Array.isArray(presentation?.recommendations)
        ? presentation.recommendations.slice(0, 3)
        : [];
      if (
        !presentation ||
        (!presentation.headline && !recommendations.length)
      ) {
        return `${fallbackAnswerHtml(message?.content)}${answerSourcesHtml(message)}`;
      }

      const singleRecommendation = recommendations.length === 1;
      return `
        <article class="smart-search__answer-card">
          <div class="smart-search__answer-kicker"><span aria-hidden="true">✦</span> ${singleRecommendation ? "Recommended" : "Top recommendations"}</div>
          ${!singleRecommendation && presentation.headline ? `<p class="smart-search__answer-headline">${escapeHtml(presentation.headline)}</p>` : ""}
          ${
            recommendations.length
              ? `<div class="smart-search__answer-picks">
                  ${recommendations
                    .map(
                      (recommendation, index) => `
                        <button
                          type="button"
                          class="smart-search__answer-pick${singleRecommendation ? " smart-search__answer-pick--single" : ""}"
                          data-focus-product-id="${escapeHtml(recommendation.productId)}"
                        >
                          ${singleRecommendation ? "" : `<span class="smart-search__answer-pick-rank">${index + 1}</span>`}
                          <span class="smart-search__answer-pick-body">
                            <strong>${escapeHtml(recommendation.title)}</strong>
                            <span>${escapeHtml(recommendation.reason)}</span>
                          </span>
                          <span class="smart-search__answer-pick-arrow" aria-hidden="true">View</span>
                        </button>`,
                    )
                    .join("")}
                </div>`
              : ""
          }
          ${presentation.detail && presentation.detail !== recommendations[0]?.reason ? `<p class="smart-search__answer-detail">${escapeHtml(presentation.detail)}</p>` : ""}
          ${answerSourcesHtml(message)}
        </article>`;
    };

    // The phone answer sheet, in reading order: what was asked, the answer
    // in large type, each pick as a row (photo, reason, price, View and Add),
    // then any caveat. Photos and prices come from the results already
    // loaded, and Add is the card's own button, so it behaves and looks the
    // same. Desktop keeps assistantMessageHtml in the conversation pane.
    const answerSheetHtml = (state, message, question) => {
      const presentation = message?.presentation;
      const recommendations = Array.isArray(presentation?.recommendations)
        ? presentation.recommendations.slice(0, 3)
        : [];
      const products = new Map(
        [...(state.baseResults || []), ...(state.results || [])].map(
          (product) => [product.id, product],
        ),
      );
      const positions = new Map(
        (state.results || []).map((product, index) => [product.id, index + 1]),
      );
      const ranked = recommendations.length > 1;
      const pickHtml = (recommendation, index) => {
        const product = products.get(recommendation.productId);
        const image = product?.image ? imageUrl(product.image, 200) : "";
        const price = product ? formatPrice(product.price) : "";
        const compareAtPrice = product?.onSale
          ? formatPrice(product.compareAtPrice)
          : "";
        const title = recommendation.title || product?.title || "";
        const add = product?.variantId
          ? `<button
              type="button"
              class="smart-search__add-to-cart smart-search__sheet-add"
              data-variant-id="${escapeHtml(product.variantId)}"
              aria-label="Add ${escapeHtml(title)} to cart"
              data-track-product
              data-product-id="${escapeHtml(product.id)}"
              data-product-title="${escapeHtml(product.title)}"
              data-product-url="${escapeHtml(product.url)}"
              data-product-position="${positions.get(product.id) || index + 1}"
              ${product.available ? "" : "disabled"}
            >${product.available ? addLabel : soldOutLabel}</button>`
          : "";
        return `
          <li class="smart-search__sheet-pick">
            <span class="smart-search__sheet-thumb">
              ${image ? `<img src="${escapeHtml(image)}" alt="">` : ""}
              ${ranked ? `<span class="smart-search__sheet-rank">${index + 1}</span>` : ""}
            </span>
            <span class="smart-search__sheet-pick-body">
              <strong class="smart-search__sheet-pick-title">${escapeHtml(title)}</strong>
              <span class="smart-search__sheet-pick-reason">${escapeHtml(recommendation.reason)}</span>
              ${price ? `<span class="smart-search__sheet-pick-price">${escapeHtml(price)}${compareAtPrice ? ` <s>${escapeHtml(compareAtPrice)}</s>` : ""}</span>` : ""}
            </span>
            <span class="smart-search__sheet-pick-actions">
              <button type="button" class="smart-search__sheet-view" data-focus-product-id="${escapeHtml(recommendation.productId)}" aria-label="View ${escapeHtml(title)}">View</button>
              ${add}
            </span>
          </li>`;
      };
      // Same test as the strip and assistantMessageHtml: without a headline
      // or picks, the answer text itself is the answer (a caveat-only
      // presentation must not hide it).
      const rich = Boolean(
        presentation && (presentation.headline || recommendations.length),
      );
      const headline = rich ? presentation.headline || "" : "";
      const body = rich ? "" : message?.content || "";
      const detail =
        rich &&
        presentation.detail &&
        presentation.detail !== recommendations[0]?.reason
          ? presentation.detail
          : "";
      return `
        <div class="smart-search__sheet-top">
          <span class="smart-search__sheet-kicker"><span aria-hidden="true">✦</span> Answer</span>
          <button type="button" class="smart-search__sheet-close" data-answer-dismiss aria-label="Close answer"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
        </div>
        ${question ? `<p class="smart-search__sheet-asked">You asked: “${escapeHtml(question)}”</p>` : ""}
        ${headline ? `<h2 class="smart-search__sheet-headline">${escapeHtml(headline)}</h2>` : ""}
        ${body ? `<p class="smart-search__sheet-text">${escapeHtml(body)}</p>` : ""}
        ${recommendations.length ? `<ul class="smart-search__sheet-picks">${recommendations.map(pickHtml).join("")}</ul>` : ""}
        ${detail ? `<p class="smart-search__sheet-note"><span class="smart-search__sheet-note-icon" aria-hidden="true">i</span><span>${escapeHtml(detail)}</span></p>` : ""}
        ${answerSourcesHtml(message, "smart-search__answer-sources--sheet")}`;
    };

    const questionButtonsHtml = (state, { compact = false, bare = false } = {}) => {
      const questions = state.suggestedQuestions ?? [];
      if (!questions.length) return "";
      const buttons = questions
        .map(
          (question) => `
            <button
              type="button"
              class="smart-search__question-starter"
              data-follow-up-question="${escapeHtml(question)}"
            >${escapeHtml(question)}</button>`,
        )
        .join("");
      if (bare) return buttons;
      return `
        <div class="smart-search__question-options${compact ? " smart-search__question-options--compact" : ""}">
          ${buttons}
        </div>`;
    };

    const conversationPaneHtml = (state) => {
      const messages = state.conversation
        .slice(-10)
        .map(
          (message) => `
            <div class="smart-search__conversation-message smart-search__conversation-message--${message.role}">
              ${message.role === "assistant" ? assistantMessageHtml(message) : escapeHtml(message.content)}
            </div>`,
        )
        .join("");
      // The intro is assistant speech, so it renders as a chat bubble; the
      // pending/failed/blank states stay muted status text.
      const emptyStateHtml = state.semanticPending
        ? `<div class="smart-search__conversation-empty">Showing quick matches while semantic search finishes…</div>`
        : state.semanticFailed
          ? `<div class="smart-search__conversation-empty">${escapeHtml(state.assistantUnavailableMessage || "The assistant is temporarily unavailable. The products are still ready to browse.")}</div>`
          : state.assistantIntro
            ? `<div class="smart-search__conversation-intro"><span class="smart-search__conversation-intro-icon" aria-hidden="true">✦</span>${escapeHtml(state.assistantIntro)}</div>`
            : `<div class="smart-search__conversation-empty"></div>`;
      const formDisabled = state.followUpPending || !state.searchContextToken;
      const formButtonLabel = state.followUpPending
        ? "Thinking…"
        : state.searchContextToken
          ? "Ask"
          : state.semanticFailed
            ? "Unavailable"
            : "Finding…";

      return `
        <aside class="smart-search__conversation-pane">
          <div class="smart-search__conversation-header">
            <div>
              <div class="smart-search__conversation-title">${platformAdapter ? "Ask AI" : "Assistant"}</div>
              ${state.conversation.length ? "" : '<div class="smart-search__conversation-context">Ask about these results.</div>'}
            </div>
          </div>
          <div class="smart-search__conversation-log" aria-live="polite">
            ${messages || emptyStateHtml}
          </div>
          ${state.conversation.length ? "" : questionButtonsHtml(state, { compact: true })}
          <form class="smart-search__conversation-form" data-follow-up-form>
            <label class="smart-search__conversation-label" for="${followUpInputId}">Ask about these results</label>
            <div class="smart-search__conversation-controls">
              <input
                id="${followUpInputId}"
                class="smart-search__conversation-input"
                name="message"
                type="text"
                maxlength="500"
                autocomplete="off"
                placeholder="Ask another question…"
                ${formDisabled ? "disabled" : ""}
              >
              <button class="smart-search__conversation-send" type="submit" ${formDisabled ? "disabled" : ""}>
                ${formButtonLabel}
              </button>
            </div>
          </form>
        </aside>`;
    };

    const resultFilterHtml = (state) => {
      if (!state.resultFilter) return "";
      const count = state.resultFilter.matchedProductIds.length;
      const label =
        count === 1
          ? state.resultFilter.label.replace(/products\b/i, "product")
          : state.resultFilter.label;
      return `
        <span class="smart-search__result-filter" aria-live="polite">
          <span class="smart-search__result-filter-label">${count} ${escapeHtml(label)}</span>
          <button type="button" class="smart-search__result-filter-clear" data-clear-result-filter aria-label="Clear filter: ${escapeHtml(state.resultFilter.label)}">&times;</button>
        </span>`;
    };

    // Phone layout: the conversation pane is hidden and the bar carries the
    // chat (the query itself is pinned inside the bar), so its supporting UI
    // lives in slim pieces around the grid — a context row (refinements +
    // question starters), an answer strip for the assistant's latest reply, a
    // bottom sheet for answers too long for two lines, and the typing layer
    // shown while the shopper writes a follow-up. Desktop hides all of it in
    // CSS.
    const mobileAssistantHtml = (state) => {
      let lastAssistant = null;
      let lastBuyer = null;
      for (let i = state.conversation.length - 1; i >= 0; i--) {
        const message = state.conversation[i];
        if (!lastAssistant && message.role === "assistant") {
          lastAssistant = message;
        } else if (!lastBuyer && message.role === "buyer") {
          lastBuyer = message;
        }
        if (lastAssistant && lastBuyer) break;
      }

      // The query lives in the bar's pin, so this row only carries what the
      // bar can't: an active refinement and, before the first question,
      // example questions labelled as things to ask.
      const refinement = state.resultFilter
        ? `<button
            type="button"
            class="smart-search__question-starter smart-search__mobile-refinement"
            data-clear-result-filter
            aria-label="Clear filter: ${escapeHtml(state.resultFilter.label)}"
          ><span>${escapeHtml(state.resultFilter.label)}</span><span class="smart-search__mobile-chip-x" aria-hidden="true">&times;</span></button>`
        : "";
      const starters = state.conversation.length
        ? ""
        : questionButtonsHtml(state, { bare: true });
      const context =
        refinement || starters
          ? `
        <div class="smart-search__mobile-context" aria-label="Search context">
          ${refinement}
          ${starters ? `<span class="smart-search__ask-label"><span aria-hidden="true">✦</span> Ask</span>${starters}` : ""}
        </div>`
          : "";

      const askQuestions = (state.suggestedQuestions ?? []).slice(0, 3);
      const ask = `
        <div class="smart-search__ask-layer" data-ask-layer>
          <div class="smart-search__ask-panel">
            <p class="smart-search__ask-context">${pinIconSvg}<span>Asking about <strong>“${escapeHtml(state.query)}”</strong></span></p>
            ${
              askQuestions.length
                ? `<p class="smart-search__ask-heading">Suggested questions</p>${askQuestions
                    .map(
                      (question) => `
                        <button type="button" class="smart-search__ask-suggestion" data-follow-up-question="${escapeHtml(question)}">
                          <span aria-hidden="true">✦</span>${escapeHtml(question)}
                        </button>`,
                    )
                    .join("")}`
                : ""
            }
          </div>
          <button type="button" class="smart-search__ask-away" data-ask-dismiss>
            <span class="smart-search__ask-away-hint"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>Back to results</span>
          </button>
        </div>`;

      // Same predicate assistantMessageHtml uses to pick the rich card, so
      // the expand affordance never opens a sheet that just repeats the strip.
      const presentation = lastAssistant?.presentation;
      const rich = Boolean(
        presentation &&
          (presentation.headline || presentation.recommendations?.length),
      );
      let strip = "";
      if (state.followUpPending) {
        strip = `
          <div class="smart-search__answer-strip smart-search__answer-strip--pending">
            <span class="smart-search__answer-strip-icon" aria-hidden="true">✦</span>
            <span class="smart-search__answer-strip-text">${lastBuyer ? `“${escapeHtml(lastBuyer.content)}” — ` : ""}Thinking…</span>
          </div>`;
      } else if (lastAssistant) {
        const preview =
          (rich && presentation.headline) || lastAssistant.content || "";
        // Article links only live in the sheet, so an answer citing one
        // must open it even when its text fits the strip.
        const expandable =
          rich ||
          preview.length > 90 ||
          answerSources(lastAssistant).length > 0;
        // Only the render that introduces an answer types it out. Screen
        // readers get the whole sentence once instead of word by word.
        const text =
          lastAssistant.reveal === "enter"
            ? `<span class="smart-search__answer-strip-text" data-answer-reveal aria-hidden="true">${escapeHtml(preview)}</span><span class="smart-search__sr-only">${escapeHtml(preview)}</span>`
            : `<span class="smart-search__answer-strip-text">${escapeHtml(preview)}</span>`;
        lastAssistant.reveal = "shown";
        strip = expandable
          ? `
            <button type="button" class="smart-search__answer-strip smart-search__answer-strip--answer smart-search__answer-strip--expandable" data-answer-expand aria-expanded="${state.answerSheetOpen ? "true" : "false"}">
              <span class="smart-search__answer-strip-icon" aria-hidden="true">✦</span>
              ${text}
              <span class="smart-search__answer-strip-more" aria-hidden="true">⌄</span>
            </button>`
          : `
            <div class="smart-search__answer-strip smart-search__answer-strip--answer">
              <span class="smart-search__answer-strip-icon" aria-hidden="true">✦</span>
              ${text}
            </div>`;
      } else if (state.assistantIntro) {
        strip = `
          <div class="smart-search__answer-strip">
            <span class="smart-search__answer-strip-icon" aria-hidden="true">✦</span>
            <span class="smart-search__answer-strip-text">${escapeHtml(state.assistantIntro)}</span>
          </div>`;
      }
      if (!strip && state.assistantUnavailableMessage) {
        strip = `<div class="smart-search__answer-strip"><span class="smart-search__answer-strip-icon" aria-hidden="true">✦</span><span class="smart-search__answer-strip-text">${escapeHtml(state.assistantUnavailableMessage)}</span></div>`;
      }
      // The live region is rendered even when empty so answer arrivals are
      // announced — the pane's aria-live log is display:none on phones.
      strip = `<div class="smart-search__answer-strip-region" aria-live="polite">${strip}</div>${answerTipHtml(state)}`;

      const sheet = lastAssistant
        ? `
          <div class="smart-search__answer-sheet" data-answer-sheet ${state.answerSheetOpen ? "" : "hidden"}>
            <button type="button" class="smart-search__answer-sheet-backdrop" data-answer-dismiss aria-label="Close answer"></button>
            <div class="smart-search__answer-sheet-body" role="dialog" aria-label="Assistant answer" tabindex="-1">
              <div class="smart-search__answer-sheet-handle" aria-hidden="true"></div>
              ${answerSheetHtml(state, lastAssistant, lastBuyer?.content)}
            </div>
          </div>`
        : "";

      return { context, strip, sheet, ask };
    };

    const refinementMotionAllowed = () =>
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const createOutgoingCardGhosts = (nextProductIds) => {
      if (!refinementMotionAllowed()) return [];
      const panelRect = resultsEl.getBoundingClientRect();
      const inheritedTokens = [
        "--smart-search-bg",
        "--smart-search-text",
        "--smart-search-muted",
        "--smart-search-secondary",
        "--smart-search-border",
        "--smart-search-accent",
        "--smart-search-accent-text",
        "--smart-search-card-radius",
        "--smart-search-card-radius-auto",
        "--smart-search-button-radius",
        "--smart-search-button-radius-auto",
      ];

      return Array.from(
        resultsEl.querySelectorAll("[data-product-card-id]"),
      )
        .filter((card) => !nextProductIds.has(card.dataset.productCardId))
        .filter((card) => {
          const rect = card.getBoundingClientRect();
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            rect.bottom > panelRect.top &&
            rect.top < panelRect.bottom
          );
        })
        .slice(0, 6)
        .map((card) => {
          const rect = card.getBoundingClientRect();
          const computed = getComputedStyle(card);
          const ghost = card.cloneNode(true);
          ghost.classList.add("smart-search__card--exit-ghost");
          ghost.setAttribute("aria-hidden", "true");
          ghost.querySelectorAll("a, button, input").forEach((control) => {
            control.setAttribute("tabindex", "-1");
          });
          Object.assign(ghost.style, {
            position: "fixed",
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            zIndex: "2147483004",
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            margin: "0",
            color: computed.color,
            background: computed.background,
            borderRadius: computed.borderRadius,
            fontFamily: computed.fontFamily,
            pointerEvents: "none",
          });
          inheritedTokens.forEach((token) => {
            const value = computed.getPropertyValue(token);
            if (value) ghost.style.setProperty(token, value);
          });
          document.body.appendChild(ghost);
          return ghost;
        });
    };

    const animateRefinementArrival = (previousCardRects, outgoingGhosts) => {
      if (!refinementMotionAllowed()) {
        outgoingGhosts.forEach((ghost) => ghost.remove());
        return;
      }

      outgoingGhosts.forEach((ghost) => {
        if (typeof ghost.animate !== "function") {
          ghost.remove();
          return;
        }
        const animation = ghost.animate(
          [
            { opacity: 1, transform: "translateY(0) scale(1)" },
            {
              opacity: 0,
              transform: "translateY(-10px) scale(0.88, 0.78)",
            },
          ],
          {
            duration: 320,
            easing: "cubic-bezier(0.4, 0, 1, 1)",
            fill: "forwards",
          },
        );
        animation.finished.catch(() => {}).finally(() => ghost.remove());
      });

      Array.from(
        resultsEl.querySelectorAll("[data-product-card-id]"),
      ).forEach((card, index) => {
        if (typeof card.animate !== "function") return;
        const previousRect = previousCardRects.get(card.dataset.productCardId);
        const nextRect = card.getBoundingClientRect();
        const timing = {
          duration: 440,
          delay: Math.min(index, 4) * 55,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          fill: "both",
        };
        if (previousRect) {
          // Already on screen (e.g. only its rank moved because the answer
          // referenced a product): reposition only. Fading it out through
          // the shared opacity keyframe too — as if it were newly arriving —
          // is what read as the whole grid vanishing on every follow-up that
          // merely re-ordered the existing cards instead of replacing them.
          const deltaX = previousRect.left - nextRect.left;
          const deltaY = previousRect.top - nextRect.top;
          if (deltaX || deltaY) {
            card.animate(
              [
                { transform: `translate(${deltaX}px, ${deltaY}px)` },
                { transform: "translate(0, 0)" },
              ],
              timing,
            );
          }
          return;
        }
        card.animate(
          [
            {
              opacity: 0.18,
              transform: "translateY(18px) scale(0.94)",
            },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          timing,
        );
      });

      const assistantAnswer = resultsEl.querySelector(
        ".smart-search__conversation-message--assistant:last-child",
      );
      assistantAnswer?.animate?.(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        {
          duration: 320,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        },
      );

      field.querySelector(".smart-search__icon--ai")?.animate?.(
        [
          { opacity: 0.55, transform: "rotate(-12deg) scale(0.72)" },
          { opacity: 1, transform: "rotate(8deg) scale(1.42)", offset: 0.52 },
          { opacity: 1, transform: "rotate(0) scale(1)" },
        ],
        {
          duration: 560,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        },
      );
    };

    // Results open directly in the assistant workspace. Shopify's local
    // predictive lane can render cards first; semantic retrieval then replaces
    // them with the grounded result set and enables follow-up questions.
    // The shopper stopped typing over their search's results: pin the query
    // without waiting for the keyboard to go. The results stay uncovered
    // until they start a follow-up (askingDeferred).
    const scheduleIdlePin = (state) => {
      clearTimeout(idlePinTimer);
      idlePinTimer = setTimeout(
        () => {
          if (
            composing ||
            activeResultState !== state ||
            pinnedQuery ||
            document.activeElement !== input ||
            currentView !== "results" ||
            resultsEl.hidden ||
            input.value.trim() !== state.query
          ) {
            return;
          }
          askingDeferred = true;
          pinQuery(state);
        },
        Math.max(0, lastTypedAt + IDLE_PIN_MS - Date.now()),
      );
    };

    // Results pin their query once the search is committed: it was
    // submitted (pinOnArrival), they landed while the shopper wasn't typing,
    // or the shopper has since stopped typing. Quick matches count too, so
    // the pin never waits for the assistant's answer.
    const syncPinAfterRender = (state) => {
      const pinnable =
        isMobilePanel() && pinnableState(state) && pinnedQuery !== state.query;
      if (pinnable && (pinOnArrival || document.activeElement !== input)) {
        pinQuery(state);
      } else {
        if (pinnable && input.value.trim() === state.query) {
          scheduleIdlePin(state);
        }
        syncConversationBar();
        schedulePinTip();
      }
      if (isAsking()) updateAskHeight();
      // Only the render that introduces the answer tip animates it in.
      if (state.answerTip === "enter") state.answerTip = "shown";
    };

    // Types a new answer out word by word (about a second at most), then
    // pulses the cards it picked, so the eye goes from the answer to them.
    // A re-render mid-reveal just shows the whole answer; the pulse still
    // follows once the timer finishes.
    // Rings a card twice so the eye lands on it. Removing and re-adding the
    // class in one frame doesn't restart a CSS animation, so the reflow in
    // between is what makes a second tap on "View" ring it again.
    const spotlightCard = (card) => {
      card.classList.remove("smart-search__card--spotlight");
      void card.offsetWidth;
      card.classList.add("smart-search__card--spotlight");
    };

    let answerRevealTimer = null;
    const revealAnswer = (state) => {
      const target = resultsEl.querySelector("[data-answer-reveal]");
      if (!target) return;
      clearTimeout(answerRevealTimer);
      const words = target.textContent.trim().split(/\s+/);
      const step = Math.min(55, 1100 / Math.max(words.length, 1));
      const caret = document.createElement("span");
      caret.className = "smart-search__answer-caret";
      target.textContent = "";
      target.append(caret);
      target
        .closest(".smart-search__answer-strip")
        ?.scrollIntoView({ block: "nearest" });
      let shown = 0;
      const tick = () => {
        if (!target.isConnected) {
          finishAnswerReveal(state);
          return;
        }
        shown += 1;
        caret.before(`${shown > 1 ? " " : ""}${words[shown - 1]}`);
        if (shown < words.length) {
          answerRevealTimer = setTimeout(tick, step);
          return;
        }
        answerRevealTimer = setTimeout(() => {
          caret.remove();
          finishAnswerReveal(state);
        }, 220);
      };
      answerRevealTimer = setTimeout(tick, step);
    };

    const finishAnswerReveal = (state) => {
      if (!state.answerRevealing) return;
      state.answerRevealing = false;
      if (state !== activeResultState) return;
      resultsEl
        .querySelectorAll(".smart-search__card--recommended")
        .forEach(spotlightCard);
    };

    const renderResults = (state) => {
      const { query, fallback, notice } = state;
      const animateResultTransition = Boolean(state.animateResultTransition);
      const results = prioritizedProducts(
        state.results,
        state.recommendedProductIds,
      );
      const previousCardRects = animateResultTransition
        ? new Map(
            Array.from(
              resultsEl.querySelectorAll("[data-product-card-id]"),
            ).map((card) => [
              card.dataset.productCardId,
              card.getBoundingClientRect(),
            ]),
          )
        : null;
      const outgoingGhosts = animateResultTransition
        ? createOutgoingCardGhosts(
            new Set(results.map((product) => product.id)),
          )
        : [];
      state.results = results;
      resultsEl.dataset.resultCount = String(results.length);
      resultsEl.classList.toggle(
        "smart-search__results--sparse",
        results.length > 0 && results.length <= 2,
      );
      activeResultState = state;
      resultsEl.classList.add("smart-search__results--conversation-mode");
      resultsEl.classList.toggle(
        "smart-search__results--refining",
        Boolean(state.followUpPending),
      );
      field.classList.toggle(
        "smart-search__field--refining",
        Boolean(state.followUpPending),
      );
      resultsEl.setAttribute(
        "aria-busy",
        state.followUpPending ? "true" : "false",
      );
      currentView = "results";
      rerender = () => renderResults(state);
      // The pane and the phone surfaces are alternatives, not layers: build
      // only the one the current breakpoint shows (a resize rerender swaps
      // them), so the DOM never holds duplicate assistant controls.
      const mobile = isMobilePanel();
      const productsOnly = Boolean(platformAdapter && !state.searchContextToken && !(platformAdapter.questions && state.semanticPending));
      const mobileAssistant = mobile && !productsOnly
        ? mobileAssistantHtml(state)
        : { context: "", strip: "", sheet: "", ask: "" };
      if (!results.length && !state.resultFilter) {
        // The assistant surfaces render here too: with a context token the
        // query is pinned and the bar is asking, so the answer strip and the
        // typing layer have to exist even with no cards to show.
        show(`
          ${mobileAssistant.context}
          ${mobileAssistant.strip}
          <div class="smart-search__notice">${escapeHtml(notice || "Our catalog is being updated. Try browsing all products while we catch up.")}</div>
          <div class="smart-search__footer">
            <a class="smart-search__see-all" data-track-results-page href="${escapeHtml(platformAdapter ? platformAdapter.resultsUrl(query) : `${searchUrl}?q=${encodeURIComponent(query)}`)}">Browse all products &rarr;</a>
            ${cartCountHtml}
          </div>
          ${mobileAssistant.sheet}
          ${mobileAssistant.ask}
        `);
        syncPinAfterRender(state);
        fetchCartCount();
        return;
      }

      const noticeHtml = notice
        ? `<div class="smart-search__notice">${escapeHtml(notice)}</div>`
        : "";
      const resultCountLabel = (singular, plural = `${singular}s`) =>
        `${results.length} ${results.length === 1 ? singular : plural}`;
      const relatedIds = new Set(state.relatedProductIds || []);
      const splitRelatedResults =
        !state.resultFilter && !fallback && relatedIds.size > 0;
      const closestResults = splitRelatedResults
        ? results.filter((product) => !relatedIds.has(product.id))
        : results;
      const usefulResults = splitRelatedResults
        ? results.filter((product) => relatedIds.has(product.id))
        : [];
      const metaLabel = state.resultFilter
        ? ""
        : fallback
          ? `${results.length} product${results.length === 1 ? "" : "s"} to try instead`
          : state.resultMode === "structured"
            ? resultCountLabel("matching product")
            : state.resultMode === "collection"
              ? `${state.resultTotal || results.length} ${state.collection?.title || "collection"} product${(state.resultTotal || results.length) === 1 ? "" : "s"}`
              : state.resultMode === "browse"
                ? resultCountLabel("product to explore", "products to explore")
                : state.resultMode === "predictive"
                  ? resultCountLabel("quick match", "quick matches")
                  : `${results.length} semantic match${results.length === 1 ? "" : "es"}`;
      const productsHtml = splitRelatedResults
        ? section(
            "results",
            `<div class="smart-search__results-meta"><div class="smart-search__section-label" data-result-label>${escapeHtml(closestResults.length === 1 ? "Closest match" : `${closestResults.length} closest matches`)}</div></div>` +
              `<div class="smart-search__grid" data-total="${closestResults.length}">${closestResults.map((product, index) => cardHtml(product, index, state)).join("")}</div>`,
          ) +
          section(
            "useful-results",
            `<div class="smart-search__results-meta"><div class="smart-search__section-label">You may also find these useful</div></div>` +
              `<div class="smart-search__grid" data-total="${usefulResults.length}">${usefulResults.map((product, index) => cardHtml(product, closestResults.length + index, state)).join("")}</div>`,
          )
        : section(
            "results",
            `<div class="smart-search__results-meta">${metaLabel ? `<div class="smart-search__section-label" data-result-label>${escapeHtml(metaLabel)}</div>` : ""}${resultFilterHtml(state)}</div>` +
              (results.length
                ? `<div class="smart-search__grid${state.resultFilter ? " smart-search__grid--filtered" : ""}" data-total="${state.resultTotal || results.length}">${results.map((product, index) => cardHtml(product, index, state)).join("")}</div>`
                : `<div class="smart-search__notice" role="status">No products match ${escapeHtml(state.resultFilter.label.toLowerCase())}. Try changing or clearing the filter.</div>`),
          );
      // Shopify renders the full page so the merchant's search form, facets,
      // sorting, cards, and layout stay native, searching on the buyer's own
      // words (never the internal semantic match query); supported dynamic
      // constraints use Shopify's own filter parameters. smart_search_query
      // still carries the buyer query so reopening Smart Search continues
      // the natural-language request.
      const allResultsUrl = buildNativeResultsUrl(state);
      const allResultsLabel = "See all results →";

      show(`
        ${noticeHtml}
        ${mobileAssistant.context}
        ${mobileAssistant.strip}
        <div class="smart-search__workspace${productsOnly ? " smart-search__workspace--products" : ""}">
          ${mobile || productsOnly ? "" : conversationPaneHtml(state)}
          <div class="smart-search__products-pane">${productsHtml}</div>
        </div>
        <div class="smart-search__footer">
          <a class="smart-search__see-all" data-track-results-page href="${escapeHtml(allResultsUrl)}">${escapeHtml(allResultsLabel)}</a>
          ${cartCountHtml}
        </div>
        ${mobileAssistant.sheet}
        ${mobileAssistant.ask}
      `);
      syncPinAfterRender(state);
      revealAnswer(state);
      if (previousCardRects) {
        animateRefinementArrival(previousCardRects, outgoingGhosts);
      }
      fetchCartCount();
      requestAnimationFrame(() => {
        const log = resultsEl.querySelector(".smart-search__conversation-log");
        if (log) log.scrollTop = log.scrollHeight;
        if (state.focusConversationInput && !state.followUpPending) {
          // Consume the flag on both breakpoints; acting on it is desktop-
          // only. A latched flag would steal focus after a later rotation.
          state.focusConversationInput = false;
          if (!isMobilePanel()) {
            resultsEl
              .querySelector(".smart-search__conversation-input")
              ?.focus();
          }
        }
      });
      state.recommendationPulse = false;
      state.animateResultTransition = false;
    };

    const performSearch = async (query) => {
      const currentRequestId = ++requestId;
      const searchId = beginSearch(query, "shopify-predictive");
      const localQueryFilter = fastFilterDescriptor(query);
      if (localQueryFilter && platformAdapter?.priceLabel) {
        localQueryFilter.label = platformAdapter.priceLabel(localQueryFilter.label);
      }
      const productQuery = fastSearchQuery(query);
      abortSearches();
      const controller = new AbortController();
      searchController = controller;
      renderLoading();
      const startedAt = performance.now();
      let collection = matchingCollection(query);
      if (!collection && !browseData) {
        const likelyCategoryQuery =
          (query.match(/[a-z0-9]+/gi) || []).length <= 4;
        if (likelyCategoryQuery) {
          const data = await Promise.race([
            browseDataPromise,
            new Promise((resolve) => setTimeout(() => resolve(null), 80)),
          ]);
          if (currentRequestId !== requestId || controller.signal.aborted)
            return;
          collection = matchingCollection(query, data);
        }
      }
      const semanticRequest = fetchProxyResults(
        query,
        controller.signal,
        collection,
      )
        .then((data) => ({ data, error: null }))
        .catch((error) => ({ data: null, error }));

      let state = null;
      let fastResults = [];
      try {
        fastResults = await fetchPredictiveProducts(query, controller.signal);
      } catch (error) {
        if (error.name === "AbortError" || currentRequestId !== requestId)
          return;
      }

      if (currentRequestId !== requestId) return;
      if (fastResults.length) {
        state = {
          query,
          results: fastResults,
          baseResults: [...fastResults],
          fallback: false,
          resultMode: "predictive",
          notice: null,
          searchContextToken: null,
          suggestedQuestions: [],
          conversation: [],
          conversationOpen: true,
          focusConversationInput: false,
          followUpPending: false,
          semanticPending: true,
          semanticFailed: false,
          relatedProductIds: [],
          activeProductIds: localQueryFilter
            ? fastResults.map((product) => product.id)
            : null,
          resultFilter: localQueryFilter
            ? {
                label: localQueryFilter.label,
                matchedProductIds: fastResults.map((product) => product.id),
                source: "query",
              }
            : null,
          resultAction: localQueryFilter?.action || null,
          baseResultFilter: localQueryFilter
            ? {
                label: localQueryFilter.label,
                matchedProductIds: fastResults.map((product) => product.id),
                source: "query",
              }
            : null,
          baseResultAction: localQueryFilter?.action || null,
          baseActiveProductIds: localQueryFilter
            ? fastResults.map((product) => product.id)
            : null,
          productQuery,
        };
        renderResults(state);
        const latencyMs = Math.round(performance.now() - startedAt);
        reportLatency(
          query,
          "shopify-predictive-results",
          startedAt,
          fastResults.length,
        );
        if (searchId === activeSearchId) {
          track("search_results", {
            query,
            resultCount: fastResults.length,
            latencyMs,
            source: "shopify-predictive",
            products: searchResultProducts(fastResults),
          });
        }

        // Shopify predictive search intentionally returns matching product
        // data before it returns purchasable variant IDs. Hydrate those IDs
        // from the public product JSON endpoint independently of the optional
        // AI request, then merge only the commerce fields into whichever
        // result set is current. Product actions must never wait on AI.
        hydratePredictiveVariants(fastResults, controller.signal)
          .then((hydratedProducts) => {
            if (
              currentRequestId !== requestId ||
              controller.signal.aborted ||
              !state
            ) {
              return;
            }
            fastResults = mergePurchasableVariants(
              fastResults,
              hydratedProducts,
            );
            state.results = mergePurchasableVariants(
              state.results,
              hydratedProducts,
            );
            state.baseResults = mergePurchasableVariants(
              state.baseResults,
              hydratedProducts,
            );
            if (state === activeResultState) renderResults(state);
          })
          .catch(() => {
            // A product detail request may be cancelled by continued typing.
            // The quick matches remain useful links even without cart actions.
          });
      }

      const { data, error } = await semanticRequest;
      if (
        currentRequestId !== requestId ||
        error?.name === "AbortError" ||
        controller.signal.aborted
      ) {
        return;
      }

      if (!data) {
        if (state) {
          state.semanticPending = false;
          state.semanticFailed = true;
          renderResults(state);
          flushQueuedFollowUp(state);
          return;
        }
        track("search_error", { query, source: "embedding-vector" });
        const fallbackResults = browseData?.recommended ?? [];
        renderResults({
          query,
          results: fallbackResults,
          baseResults: [...fallbackResults],
          fallback: true,
          resultMode: "fallback",
          notice:
            "Search is taking a break, but you might like these in the meantime.",
          searchContextToken: null,
          suggestedQuestions: [],
          conversation: [],
          conversationOpen: true,
          focusConversationInput: false,
          followUpPending: false,
          semanticPending: false,
          semanticFailed: true,
          relatedProductIds: [],
          activeProductIds: null,
          resultFilter: null,
          resultAction: null,
        });
        return;
      }

      const semanticQueryFilter = data.understood?.resultFilter;
      // Preserve the deterministic browser interpretation as a handoff
      // fallback. A progressive response must not remove the active filter or
      // reintroduce cards that violate it when filter metadata is absent.
      const effectiveQueryFilter = semanticQueryFilter || localQueryFilter;
      const semanticConstraints = constraintsFromFilterAction(
        effectiveQueryFilter?.action,
        fastCommerceConstraints(query),
      );
      const semanticResults = effectiveQueryFilter
        ? sortFastResults(
            (data.results ?? []).filter((product) =>
              matchesFastConstraints(product, semanticConstraints, {
                verifiedRatings: true,
              }),
            ),
            semanticConstraints,
          )
        : data.results ?? [];
      const finalResults = semanticResults.length
        ? semanticResults
        : effectiveQueryFilter?.strict
          ? []
          : fastResults;
      const queryResultFilter = effectiveQueryFilter?.label
        ? {
            label: effectiveQueryFilter.label,
            matchedProductIds: finalResults.map((product) => product.id),
            source: "query",
          }
        : null;
      const queryResultAction = effectiveQueryFilter?.action || null;
      const baseActiveProductIds = queryResultFilter
        ? finalResults.map((product) => product.id)
        : null;
      state ||= { conversation: [] };
      Object.assign(state, {
        query,
        results: finalResults,
        baseResults: [...finalResults],
        fallback: semanticResults.length ? Boolean(data.fallback) : false,
        resultMode: data.understood?.mode || "semantic",
        resultTotal: data.resultTotal || semanticResults.length,
        collection: data.collection || null,
        notice:
          semanticResults.length || !fastResults.length
            ? data.notice || null
            : null,
        searchContextToken: data.searchContextToken || null,
        assistantIntro: data.assistantIntro || null,
        suggestedQuestions: data.suggestedQuestions ?? [],
        conversationOpen: true,
        focusConversationInput: false,
        followUpPending: Boolean(state.queuedFollowUp),
        semanticPending: false,
        semanticFailed: Boolean(data.assistantUnavailable),
        assistantUnavailableMessage: data.assistantUnavailableMessage || null,
        relatedProductIds: data.relatedProductIds ?? [],
        activeProductIds: baseActiveProductIds,
        resultFilter: queryResultFilter,
        resultAction: queryResultAction,
        baseResultFilter: queryResultFilter,
        baseResultAction: queryResultAction,
        baseActiveProductIds,
        productQuery:
          Array.isArray(data.understood?.productTerms) &&
          data.understood.productTerms.length
            ? data.understood.productTerms.join(" ")
            : productQuery,
      });
      renderResults(state);
      flushQueuedFollowUp(state);
      const latencyMs = Math.round(performance.now() - startedAt);
      reportLatency(
        query,
        "embedding-vector-results",
        startedAt,
        finalResults.length,
      );
      if ((!fastResults.length || platformAdapter?.analytics) && searchId === activeSearchId) {
        track("search_results", {
          query,
          resultCount: finalResults.length,
          latencyMs,
          source: state.fallback ? "fallback-products" : "embedding-vector",
          products: searchResultProducts(finalResults),
        });
      }
    };

    // commit marks a search the shopper submitted (Enter, a tapped suggestion,
    // an assistant pivot) rather than one fired by typing, so on a phone its
    // results pin their query even if they land while the input has focus.
    const runQuery = (query, { immediate = false, commit = false } = {}) => {
      clearTimeout(debounceTimer);
      clearTimeout(idlePinTimer);
      abortSearches();
      requestId++; // invalidate any in-flight search from a previous keystroke
      if (query !== pinnedQuery) unpinQuery();
      pinOnArrival = commit && isMobilePanel();

      if (!query) {
        activeUsageSearchId = null;
        usageSearchQuery = "";
        usageSearchTouchedAt = 0;
        renderBrowsePanel();
        return;
      }

      if (immediate) {
        performSearch(query);
        return;
      }

      renderCompletions(query);
      debounceTimer = setTimeout(
        () => performSearch(query),
        SEARCH_DEBOUNCE_MS,
      );
    };

    // Focusing the bar over pinned results is the start of a follow-up: the
    // pin collapses to its icon, the typing layer covers the results, and
    // any open tips step aside.
    const enterAsking = () => {
      syncConversationBar();
      if (!isAsking()) return;
      hidePinTip();
      dismissAnswerTip();
      updateAskHeight();
    };

    input.addEventListener("focus", () => {
      clearTimeout(blurTimer);
      inputFocused = true;
      askingDeferred = false;
      expandField();
      if (!resultsEl.hidden) {
        enterAsking();
        return;
      }

      const pageQuery = currentSearchPageQuery();
      if (!input.value.trim() && !pinnedQuery && pageQuery) {
        input.value = pageQuery;
      }
      const query = input.value.trim();
      if (!query || pinnedQuery) {
        // Mobile follow-ups empty the bar; reopening the panel should bring
        // back the conversation, not the browse panel.
        if (isMobilePanel() && activeResultState) {
          renderResults(activeResultState);
        } else {
          renderBrowsePanel();
        }
      } else if (activeResultState?.query === query) {
        renderResults(activeResultState);
      } else {
        const restored = pageQuery ? restoreSearchPageState(query) : null;
        if (restored) {
          activeSearchId = restored.searchId;
          renderResults(restored.state);
        } else {
          runQuery(query, { immediate: true });
        }
      }
      enterAsking();
    });

    // Typing mode belongs to the bar and its own controls: keyboard focus
    // moving from the input to Cancel, send, the pin or a suggestion must not
    // collapse the layer out from under it.
    const focusInAskControls = () => {
      const active = document.activeElement;
      return Boolean(
        active &&
          (active === cancelButton ||
            active === sendButton ||
            pinEl.contains(active) ||
            active.closest?.("[data-ask-layer]")),
      );
    };

    const settleFocus = () => {
      if (document.activeElement === input || focusInAskControls()) return;
      if (!inputFocused) return;
      inputFocused = false;
      askingDeferred = false;
      // Dismissing the keyboard over a search's own results commits it.
      if (
        !pinnedQuery &&
        currentView === "results" &&
        !resultsEl.hidden &&
        activeResultState?.query === input.value.trim()
      ) {
        pinQuery(activeResultState);
      }
      syncConversationBar();
      schedulePinTip();
    };

    // A short grace period, so a tap on a control inside the bar that hands
    // focus straight back doesn't collapse and re-expand the pin.
    const scheduleFocusSettle = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(settleFocus, 80);
    };
    input.addEventListener("blur", scheduleFocusSettle, { signal });
    field.addEventListener("focusout", scheduleFocusSettle, { signal });
    resultsEl.addEventListener("focusout", scheduleFocusSettle, { signal });

    // Leaves typing mode explicitly, wherever focus is: the input (touch) or
    // one of the typing controls (keyboard).
    const leaveAsking = () => {
      const active = document.activeElement;
      if (active === input || focusInAskControls()) active.blur();
      clearTimeout(blurTimer);
      settleFocus();
    };

    // Sends the bar's text as a follow-up about the pinned results. Results
    // are the payoff, so the keyboard goes away; the server can still pivot
    // to a fresh search via newSearch.query.
    const submitFollowUpDraft = () => {
      const message = input.value.trim();
      if (!message) {
        leaveAsking();
        return;
      }
      // One question at a time. Keep the text in the bar instead of
      // silently discarding it while the previous follow-up thinks.
      if (activeResultState.followUpPending) return;
      input.value = "";
      syncSendButton();
      leaveAsking();
      askFollowUp(activeResultState, message);
    };

    // Removing the pinned query is a full reset back to the browse panel, the
    // same as the old anchor chip's ×: runQuery("") kills the debounce timer,
    // aborts both in-flight controllers and bumps requestId so a late
    // semantic response can't repaint over the browse panel.
    const resetPinnedSearch = (source) => {
      track("conversation_reset", {
        query: activeResultState?.query || pinnedQuery,
        source,
      });
      clearSearchPageState();
      unpinQuery();
      input.value = "";
      runQuery("");
      input.focus();
    };

    // A search started for the shopper (a tapped suggestion, a cleared
    // filter, an assistant pivot). On a phone the keyboard stays down and the
    // results pin when they land; on desktop the caret stays in the bar.
    const startCommittedSearch = (query) => {
      input.value = query;
      if (isMobilePanel()) {
        runQuery(query, { immediate: true, commit: true });
        input.blur();
        return;
      }
      input.focus();
      input.setSelectionRange(query.length, query.length);
      runQuery(query, { immediate: true });
    };

    input.addEventListener("input", (event) => {
      // While a query is pinned the bar submits whole utterances; firing
      // per-keystroke searches mid-sentence would thrash the grid with
      // predictive noise while the shopper types a question. The pin's × is
      // the explicit exit. Only the takeover close's synthetic empty event
      // (isTrusted: false) must flow through: runQuery("") is the
      // cancel-everything reset it relies on.
      if (mobileConversationActive() && event.isTrusted) {
        pinEl.classList.remove("smart-search__pin--armed");
        // The first keystroke after an idle pin starts the follow-up.
        if (askingDeferred && input.value.trim()) startDeferredAsking();
        syncSendButton();
        return;
      }
      if (event.isTrusted) lastTypedAt = Date.now();
      runQuery(input.value.trim());
    });

    // Tapping the bar after an idle pin means "I'm asking now", as tapping it
    // with the keyboard down would.
    const startDeferredAsking = () => {
      if (!askingDeferred) return;
      askingDeferred = false;
      enterAsking();
    };
    input.addEventListener("click", startDeferredAsking, { signal });
    input.addEventListener(
      "compositionstart",
      () => {
        composing = true;
        clearTimeout(idlePinTimer);
      },
      { signal },
    );
    input.addEventListener(
      "compositionend",
      () => {
        composing = false;
        lastTypedAt = Date.now();
        const state = activeResultState;
        if (
          pinnableState(state) &&
          !pinnedQuery &&
          isMobilePanel() &&
          input.value.trim() === state.query
        ) {
          scheduleIdlePin(state);
        }
      },
      { signal },
    );

    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        hideResults();
        input.blur();
        collapseField();
        return;
      }
      // Right after an idle pin the shopper may only have paused, so
      // Backspace takes the query back out of the pin to keep editing it.
      if (
        event.key === "Backspace" &&
        !input.value &&
        askingDeferred &&
        mobileConversationActive()
      ) {
        event.preventDefault();
        const query = pinnedQuery.slice(0, -1);
        unpinQuery();
        input.value = query;
        lastTypedAt = Date.now();
        runQuery(query.trim());
        return;
      }
      // Backspace in an empty bar works like deleting a tag: the first press
      // highlights the pin, the second removes it.
      if (
        event.key === "Backspace" &&
        !input.value &&
        mobileConversationActive()
      ) {
        event.preventDefault();
        if (pinEl.classList.contains("smart-search__pin--armed")) {
          resetPinnedSearch("pin-backspace");
        } else {
          pinEl.classList.add("smart-search__pin--armed");
        }
        return;
      }
      if (event.key === "Enter") {
        if (mobileConversationActive()) {
          event.preventDefault();
          submitFollowUpDraft();
          return;
        }
        const query = input.value.trim();
        if (!query) return;
        if (
          isMobilePanel() &&
          currentView === "results" &&
          !resultsEl.hidden &&
          pinnableState(activeResultState) &&
          activeResultState.query === query
        ) {
          // Enter on the query whose results are already showing commits
          // them instead of searching again.
          event.preventDefault();
          pinQuery(activeResultState);
          input.blur();
          return;
        }
        addRecent(query);
        runQuery(query, { immediate: true, commit: true });
        // A submitted search hands the screen to its results.
        if (isMobilePanel()) input.blur();
      }
    });

    const resetResultState = (state) => {
      state.results = [...state.baseResults];
      state.activeProductIds = Array.isArray(state.baseActiveProductIds)
        ? [...state.baseActiveProductIds]
        : null;
      state.resultFilter = state.baseResultFilter
        ? {
            ...state.baseResultFilter,
            matchedProductIds: [
              ...(state.baseResultFilter.matchedProductIds || []),
            ],
          }
        : null;
      state.resultAction = state.baseResultAction || null;
      state.recommendedProductIds = [];
      state.recommendationPulse = false;
      state.animateResultTransition = false;
    };

    const applyProductRecommendations = (state, productIds) => {
      const visibleIds = new Set(state.results.map((product) => product.id));
      const recommendedProductIds = [
        ...new Set(Array.isArray(productIds) ? productIds : []),
      ]
        .filter((productId) => visibleIds.has(productId))
        .slice(0, 3);
      state.recommendedProductIds = recommendedProductIds;
      state.recommendationPulse = recommendedProductIds.length > 0;
      state.results = prioritizedProducts(state.results, recommendedProductIds);
      if (recommendedProductIds.length && state.relatedProductIds?.length) {
        const recommendedSet = new Set(recommendedProductIds);
        state.relatedProductIds = state.relatedProductIds.filter(
          (productId) => !recommendedSet.has(productId),
        );
      }
      return recommendedProductIds;
    };

    // Sends a question queued while the full results were still loading.
    // The placeholder bubble comes out first because askFollowUp adds the
    // question itself; this runs in the same task as the results render, so
    // the swap never paints. A search that ended without a context token
    // answers the question with the usual failure line instead.
    const flushQueuedFollowUp = (state) => {
      const queued = state?.queuedFollowUp;
      if (!queued) return;
      state.queuedFollowUp = null;
      state.followUpPending = false;
      if (state !== activeResultState) return;
      if (state.searchContextToken) {
        const last = state.conversation[state.conversation.length - 1];
        if (last?.role === "buyer" && last.content === queued.message) {
          state.conversation.pop();
        }
        askFollowUp(state, queued.message, { source: queued.source });
        return;
      }
      state.conversation.push({
        role: "assistant",
        content:
          "I couldn't answer that right now. The products above are still ready to browse.",
      });
      renderResults(state);
    };

    const askFollowUp = async (state, message, { source = "typed" } = {}) => {
      if (!message || !state || state.followUpPending) return;
      // Pinned over quick matches: the question shows as asked and goes out
      // the moment the full results bring their context token.
      if (!state.searchContextToken) {
        // The AI search failed after the query pinned: there's nothing to
        // ask, so what the shopper typed runs as a new search instead.
        if (!state.semanticPending) {
          startCommittedSearch(message);
          return;
        }
        if (isMobilePanel() && pinnedQuery !== state.query) pinQuery(state);
        state.queuedFollowUp = { message, source };
        state.conversation.push({ role: "buyer", content: message });
        state.followUpPending = true;
        renderResults(state);
        return;
      }
      if (isResultResetRequest(message)) {
        if (state.resultFilter?.source === "query") {
          const broaderQuery = String(state.productQuery || "").trim();
          track("filter_removed", {
            query: state.query,
            source: "conversation",
          });
          startCommittedSearch(broaderQuery);
          return;
        }
        const hadFilter =
          Boolean(state.resultFilter) || Array.isArray(state.activeProductIds);
        state.conversation.push({ role: "buyer", content: message });
        resetResultState(state);
        state.conversation.push({
          role: "assistant",
          content: hadFilter
            ? "All original results are back."
            : "You're already viewing all results.",
        });
        state.focusConversationInput = true;
        track("filter_removed", {
          query: message,
          source: "conversation",
        });
        renderResults(state);
        return;
      }
      if (!state.searchContextToken) return;
      track("follow_up_asked", { query: message, source });
      // Asking about results commits their search, and is exactly what the
      // pin tip teaches, so it never needs to show again.
      if (isMobilePanel() && pinnedQuery !== state.query) pinQuery(state);
      if (readTips().pinDone) hidePinTip();
      else dismissPinTip();
      offerAnswerTip(state);
      state.conversation.push({ role: "buyer", content: message });
      state.followUpPending = true;
      renderResults(state);
      followUpController?.abort();
      followUpController = new AbortController();

      try {
        const question = {
          contextToken: state.searchContextToken,
          message,
          history: state.conversation.slice(0, -1).slice(-6),
          activeProductIds: state.activeProductIds,
          activeResultAction: state.resultAction,
        };
        const response = platformAdapter?.followUp
          ? await platformAdapter.followUp(question, followUpController.signal)
          : await fetch(proxyUrl, {
              method: "POST",
              signal: followUpController.signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                kind: "search_follow_up",
                ...question,
                visitorId,
                sessionId,
                searchId: activeSearchId,
              }),
            });
        const data = await response.json().catch(() => ({}));
        const newSearchQuery =
          typeof data.newSearch?.query === "string"
            ? data.newSearch.query.trim().slice(0, 120)
            : "";
        if (response.ok && newSearchQuery) {
          state.followUpPending = false;
          track("follow_up_new_search", {
            query: newSearchQuery,
            source: "conversation",
          });
          addRecent(newSearchQuery);
          startCommittedSearch(newSearchQuery);
          return;
        }
        if (
          response.ok &&
          data.resultUpdate?.applied &&
          data.resultUpdate.reset
        ) {
          resetResultState(state);
        } else if (response.ok && data.resultUpdate?.applied) {
          const matchedProductIds = Array.isArray(
            data.resultUpdate.matchedProductIds,
          )
            ? data.resultUpdate.matchedProductIds
            : [];
          const filteredProducts = Array.isArray(data.resultUpdate.products)
            ? data.resultUpdate.products
            : [];
          state.activeProductIds = matchedProductIds;
          state.resultFilter = {
            label: data.resultUpdate.label || "Refined results",
            matchedProductIds,
            source: "conversation",
          };
          state.resultAction = data.resultUpdate.action || null;
          state.results = filteredProducts;
          state.animateResultTransition = true;
          track("follow_up_results_filtered", {
            query: message,
            resultCount: matchedProductIds.length,
            source: "conversation",
          });
        }
        const recommendedProductIds = applyProductRecommendations(
          state,
          response.ok ? data.referencedProductIds : [],
        );
        if (recommendedProductIds.length) {
          state.animateResultTransition = true;
        }
        const recommendationSet = new Set(recommendedProductIds);
        const presentation = data.presentation
          ? {
              ...data.presentation,
              recommendations: Array.isArray(data.presentation.recommendations)
                ? data.presentation.recommendations.filter((recommendation) =>
                    recommendationSet.has(recommendation.productId),
                  )
                : [],
            }
          : null;
        const reveal =
          response.ok && isMobilePanel() && refinementMotionAllowed();
        state.conversation.push({
          role: "assistant",
          content:
            response.ok && data.answer
              ? data.answer
              : data.error ||
                "I couldn't answer that right now. The products above are still ready to browse.",
          presentation,
          referencedProductIds: recommendedProductIds,
          sources: response.ok && Array.isArray(data.sources) ? data.sources : [],
          reveal: reveal ? "enter" : "shown",
        });
        // The picked cards pulse when the answer finishes typing, not before.
        state.answerRevealing = reveal;
      } catch (error) {
        if (error.name === "AbortError") return;
        state.conversation.push({
          role: "assistant",
          content:
            "I couldn't answer that right now. The products above are still ready to browse.",
        });
      } finally {
        state.followUpPending = false;
        state.focusConversationInput = true;
        if (state === activeResultState) renderResults(state);
      }
    };

    resultsEl.addEventListener("submit", async (event) => {
      const form = event.target.closest("[data-follow-up-form]");
      if (!form) return;
      event.preventDefault();
      const state = activeResultState;
      const message = new FormData(form).get("message")?.toString().trim();
      await askFollowUp(state, message);
    });

    const pendingAdds = new Set();
    const handleProductInteraction = async (event, queryOverride = "") => {
      const productTarget = event.target.closest("[data-track-product]");
      if (productTarget && !productTarget.matches("[data-variant-id]")) {
        track("product_clicked", {
          query: queryOverride || currentSearchQuery(),
          productId: productTarget.dataset.productId,
          productTitle: productTarget.dataset.productTitle,
          productUrl: productTarget.dataset.productUrl,
          position: Number(productTarget.dataset.productPosition),
        });
        flushAnalytics();
        return true;
      }

      const button = event.target.closest("[data-variant-id]");
      if (!button) return false;

      event.preventDefault();
      const variantId = button.dataset.variantId;
      // One add per variant at a time, whichever button started it: the
      // answer sheet's Add and the card's Add are the same product.
      if (pendingAdds.has(variantId)) return true;
      pendingAdds.add(variantId);
      const twins = Array.from(
        resultsEl.querySelectorAll("[data-variant-id]"),
      ).filter(
        (other) =>
          other !== button &&
          other.dataset.variantId === variantId &&
          !other.disabled,
      );
      twins.forEach((other) => {
        other.disabled = true;
      });
      const originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = addingLabel;

      try {
        const query = queryOverride || currentSearchQuery();
        // track() stamps the add with activeSearchId, which ties it back to
        // the search in the dashboard. A search restored from history may not
        // have one yet.
        activeSearchId = activeSearchId || randomId();
        const response = platformAdapter ? await platformAdapter.addToCart(variantId) : await fetch(`${routeRoot}cart/add.js`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: [
              {
                id: variantId,
                quantity: 1,
              },
            ],
            sections: "cart-drawer,cart-icon-bubble,cart-live-region-text",
            sections_url: `${window.location.pathname}${window.location.search}`,
          }),
        });
        const addedState = await response.json().catch(() => null);
        button.textContent = response.ok ? addedLabel : "Error";
        if (response.ok) {
          track("added_to_cart", {
            query,
            productId: button.dataset.productId,
            productTitle: button.dataset.productTitle,
            productUrl: button.dataset.productUrl,
            position: Number(button.dataset.productPosition),
            source: "smart-search-card",
          });
          renderNativeCart(addedState, button);
          await fetchCartCount({
            publish: true,
            addedProduct: addedState?.items?.[0] || addedState,
          });
        } else if (addedState?.description) {
          button.setAttribute("title", addedState.description);
        }
      } catch {
        button.textContent = "Error";
      } finally {
        pendingAdds.delete(variantId);
        twins.forEach((other) => {
          other.disabled = false;
        });
        setTimeout(() => {
          button.textContent = originalLabel;
          button.disabled = false;
        }, 1500);
      }
      return true;
    };

    // Sheet openness lives on the state so rerenders (resize, new answers)
    // preserve it; the DOM toggle here just avoids a full repaint per tap.
    const setAnswerSheet = (open) => {
      const sheet = resultsEl.querySelector("[data-answer-sheet]");
      if (!sheet) return;
      if (activeResultState) activeResultState.answerSheetOpen = open;
      sheet.hidden = !open;
      const trigger = resultsEl.querySelector("[data-answer-expand]");
      trigger?.setAttribute("aria-expanded", String(open));
      if (open) {
        sheet.querySelector(".smart-search__answer-sheet-body")?.focus();
      } else if (sheet.contains(document.activeElement)) {
        trigger?.focus();
      }
    };

    resultsEl.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        const sheet = resultsEl.querySelector("[data-answer-sheet]");
        if (sheet && !sheet.hidden) {
          event.stopPropagation();
          setAnswerSheet(false);
        }
      },
      { signal },
    );

    resultsEl.addEventListener("click", async (event) => {
      const recommendationTarget = event.target.closest(
        "[data-focus-product-id]",
      );
      if (recommendationTarget) {
        event.preventDefault();
        const productId = recommendationTarget.dataset.focusProductId;
        const card = Array.from(
          resultsEl.querySelectorAll("[data-product-card-id]"),
        ).find((candidate) => candidate.dataset.productCardId === productId);
        // Card filtered away since the answer was written: keep the sheet up
        // so the shopper doesn't lose the text they were reading.
        if (!card) return;
        // A pick tapped inside the mobile answer sheet should reveal the
        // card it points at, so the sheet gets out of the way first.
        setAnswerSheet(false);
        card.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "auto"
            : "smooth",
          block: "nearest",
          inline: "nearest",
        });
        card.focus({ preventScroll: true });
        spotlightCard(card);
        track("follow_up_recommendation_focused", {
          query: activeResultState?.query || input.value.trim(),
          productId,
          source: "assistant-answer",
        });
        return;
      }

      // Any tap on the answer, expandable or not, acknowledges the tip that
      // points at it.
      if (event.target.closest(".smart-search__answer-strip")) {
        dismissAnswerTip();
      }

      if (event.target.closest("[data-answer-expand]")) {
        setAnswerSheet(true);
        return;
      }

      if (event.target.closest("[data-answer-dismiss]")) {
        setAnswerSheet(false);
        return;
      }

      if (event.target.closest("[data-answer-tip-dismiss]")) {
        dismissAnswerTip();
        return;
      }

      // The dimmed strip under the typing layer: back to the results, with
      // any half-typed question kept in the bar.
      if (event.target.closest("[data-ask-dismiss]")) {
        leaveAsking();
        return;
      }

      const questionTarget = event.target.closest("[data-follow-up-question]");
      if (questionTarget) {
        const state = activeResultState;
        const question = questionTarget.dataset.followUpQuestion?.trim();
        if (!state || !question) return;
        track("follow_up_suggestion_clicked", {
          query: question,
          source: questionTarget.closest("[data-ask-layer]")
            ? "ask-layer-suggestion"
            : "deterministic-result-starter",
        });
        // Same as sending a typed question: the keyboard makes way for the
        // answer.
        if (isMobilePanel()) leaveAsking();
        await askFollowUp(state, question, { source: "starter" });
        return;
      }

      const clearResultFilter = event.target.closest(
        "[data-clear-result-filter]",
      );
      if (clearResultFilter && activeResultState) {
        const queryFilter = activeResultState.resultFilter?.source === "query";
        track("filter_removed", {
          query: activeResultState.query,
          source: "filter-chip",
        });
        if (queryFilter) {
          const broaderQuery = String(
            activeResultState.productQuery || "",
          ).trim();
          startCommittedSearch(broaderQuery);
        } else {
          resetResultState(activeResultState);
          renderResults(activeResultState);
        }
        return;
      }

      const fillTarget = event.target.closest("[data-fill-query]");
      if (fillTarget) {
        const query = fillTarget.dataset.fillQuery;
        track("suggestion_clicked", { query, source: currentView });
        addRecent(query);
        startCommittedSearch(query);
        return;
      }

      const resultsPageLink = event.target.closest("[data-track-results-page]");
      if (resultsPageLink) {
        persistSearchPageState(activeResultState, resultsPageLink.href);
        track("results_page_clicked", { query: currentSearchQuery() });
        flushAnalytics();
        return;
      }

      await handleProductInteraction(event);
    });

    // Taps inside the typing layer must not take focus from the bar: its
    // blank space is deliberately inert, so a near-miss on a suggestion keeps
    // the keyboard up, and its buttons act on click rather than on the blur
    // that would otherwise hide the layer before the click lands.
    resultsEl.addEventListener(
      "mousedown",
      (event) => {
        if (event.target.closest("[data-ask-layer]")) event.preventDefault();
      },
      { signal },
    );

    // Dragging the dimmed strip under the typing layer dismisses the
    // keyboard, the way native search screens do.
    resultsEl.addEventListener(
      "touchmove",
      (event) => {
        if (isAsking() && event.target.closest("[data-ask-dismiss]")) {
          leaveAsking();
        }
      },
      { passive: true, signal },
    );

    // The pin, send and Cancel controls live inside the bar, so pressing them
    // must not blur the input first.
    field.addEventListener(
      "mousedown",
      (event) => {
        if (
          event.target.closest(
            ".smart-search__pin, .smart-search__send, .smart-search__ask-cancel",
          )
        ) {
          event.preventDefault();
        }
      },
      { signal },
    );
    pinEl.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        if (event.target.closest("[data-pin-clear]")) {
          resetPinnedSearch("pin-clear");
          return;
        }
        input.focus();
        startDeferredAsking();
      },
      { signal },
    );
    sendButton.addEventListener(
      "click",
      () => {
        if (mobileConversationActive()) submitFollowUpDraft();
      },
      { signal },
    );
    // Leaves typing mode without asking: the half-typed question is dropped.
    cancelButton.addEventListener(
      "click",
      () => {
        input.value = "";
        syncSendButton();
        leaveAsking();
      },
      { signal },
    );

    // The keyboard opening or closing changes how much of the panel the
    // typing layer may cover.
    window.visualViewport?.addEventListener(
      "resize",
      () => {
        if (isAsking()) updateAskHeight();
        positionPinTip();
      },
      { signal },
    );

    window.addEventListener(
      "scroll",
      () => {
        positionField();
        if (!resultsEl.hidden) positionResults();
        positionPinTip();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "resize",
      () => {
        positionField();
        positionPinTip();
        if (resultsEl.hidden) return;
        positionResults();
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (!resultsEl.hidden) rerender?.();
        }, 150);
      },
      { signal },
    );
    window.addEventListener("pagehide", flushAnalytics, { signal });

    document.addEventListener(
      "click",
      (event) => {
        // A script's .click() (a theme slideshow advancing itself) is not
        // the shopper clicking away.
        if (event.isTrusted && !eventOriginatedInsideSearch(event)) {
          hideResults();
          collapseField();
        }
      },
      { signal },
    );

    window.addEventListener("load", syncTheme, { once: true, signal });
    document.addEventListener("shopify:section:select", syncTheme, { signal });
    document.addEventListener("shopify:block:select", syncTheme, { signal });

    positionField();

    if (isSearchResultsContinuation()) {
      const restored = restoreSearchPageState(currentSearchPageQuery());
      if (restored) {
        activeResultState = restored.state;
        activeSearchId = restored.searchId;
        input.value = restored.state.query;
      }
      syncNativeContinuationInput();
    }

    instances.set(root, () => {
      listeners.abort();
      clearTimeout(debounceTimer);
      clearTimeout(resizeTimer);
      clearTimeout(analyticsTimer);
      clearTimeout(blurTimer);
      clearTimeout(pinTipTimer);
      clearTimeout(idlePinTimer);
      clearTimeout(answerRevealTimer);
      abortSearches();
      flushAnalytics();
      field.remove();
      resultsEl.remove();
      pinTip?.remove();
    });
  }

  // Re-runs whenever the theme editor rebuilds a section. Blocks whose element
  // is gone are torn down first, so their portaled field and panel don't linger
  // in <body> holding the settings the merchant just changed.
  const boot = () => {
    instances.forEach((destroy, root) => {
      if (document.contains(root)) return;
      destroy();
      instances.delete(root);
    });
    document.querySelectorAll("[data-smart-search]").forEach((root) => {
      if (!instances.has(root)) initSearch(root);
    });
  };

  boot();
  document.addEventListener("shopify:section:load", boot);
  document.addEventListener("shopify:section:unload", boot);
})();

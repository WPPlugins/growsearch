(() => {
  const GLOBAL_NAME = "SmartSearchThemeSync";
  const ROOT_SELECTOR = "[data-smart-search]";
  const SMART_SEARCH_SELECTOR =
    "[data-smart-search], .smart-search__field--portaled, .smart-search__results--portaled";

  if (window[GLOBAL_NAME]) {
    window[GLOBAL_NAME].boot();
    return;
  }

  const COLOR_VARIABLES = {
    // A theme's own drawers and dialogs are the closest match for a panel that
    // floats over the page (Impact's page is grey, its drawers white).
    surface: [
      "--dialog-background",
      "--drawer-background",
      "--color-drawer-background",
      "--color-background",
      "--color-base-background-1",
      "--page-background",
      "--background-color",
    ],
    text: [
      "--color-foreground",
      "--color-base-text",
      "--text-color",
      "--color-text",
    ],
    accent: [
      // Horizon (2025+) publishes the primary button color under this name and
      // renders no element the PRIMARY_ACTION_SELECTORS can sample on most
      // pages, so without it the accent silently fell back to the merchant's
      // fallback color on every Horizon store.
      "--color-primary-button-background",
      "--color-button",
      "--button-background-primary",
      "--button-background",
      "--color-base-accent-1",
      "--color-accent",
      "--accent-color",
      "--color-primary",
      "--primary-color",
    ],
    accentText: [
      "--color-primary-button-text",
      "--color-button-text",
      "--color-base-solid-button-labels",
      "--button-text-color",
    ],
    border: [
      "--color-border",
      "--border-color",
      "--color-input-border",
      "--inputs-border-color",
      "--color-base-border",
    ],
  };

  const SEARCH_CONTROL_SELECTORS = [
    'form[action*="/search"] input:not([type="hidden"])',
    'input[type="search"]',
    '.search__input',
    '[role="search"] input:not([type="hidden"])',
    '.predictive-search input:not([type="hidden"])',
  ];

  const SEARCH_TRIGGER_SELECTORS = [
    'a[href*="/search"]',
    '[class*="search-drawer-button"]',
    '[class*="search-button"]',
    'button[aria-label*="search" i]',
    'a[aria-label*="search" i]',
  ];

  // The theme's ordinary form fields. A search input styled as a display
  // heading (Impact's drawer uses 32px bold) says nothing about how the
  // theme's controls look, so these stand in for it.
  const FORM_CONTROL_SELECTORS = [
    'input[type="email"]',
    'input[type="text"]:not([name="q"])',
    'input[type="tel"]',
    "textarea",
  ];

  // Larger than this, a search input is a display heading, not a control.
  const DISPLAY_TEXT_SIZE = 20;

  const RADIUS_VARIABLES = {
    control: [
      "--rounded-input",
      "--inputs-radius",
      "--input-border-radius",
      "--border-radius-input",
    ],
    button: [
      "--rounded-button",
      "--buttons-radius",
      "--button-border-radius",
      "--border-radius-button",
    ],
  };

  const PRIMARY_ACTION_SELECTORS = [
    ".btn--primary",
    ".button--primary",
    ".button-primary",
    ".btn-primary",
    '[class~="primary-button"]',
    'button[type="submit"]',
    'input[type="submit"]',
  ];

  const colorProbe = document.createElement("span");
  colorProbe.hidden = true;
  colorProbe.setAttribute("aria-hidden", "true");
  colorProbe.dataset.smartSearchThemeProbe = "";
  colorProbe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;color:transparent";
  (document.body || document.documentElement).appendChild(colorProbe);

  const transparent = (value) => {
    const normalized = String(value || "").replace(/\s/g, "").toLowerCase();
    return (
      !normalized ||
      normalized === "transparent" ||
      /^rgba\([^)]*,0(?:\.0+)?\)$/.test(normalized) ||
      normalized.endsWith("/0)")
    );
  };

  // Themes often store bare channels for use inside rgb(): "26, 26, 26"
  // (Dawn) or "26 26 26 / 0.12" (Impact).
  const normalizeColor = (value) => {
    const candidate = String(value || "").trim();
    if (!candidate) return "";
    return /^-?\d+(?:\.\d+)?%?(?:\s*,|\s+-?\d)/.test(candidate)
      ? `rgb(${candidate})`
      : candidate;
  };

  const resolveColor = (value) => {
    const candidate = normalizeColor(value);
    if (!candidate) return "";
    colorProbe.style.color = candidate;
    const resolved = getComputedStyle(colorProbe).color;
    return transparent(resolved) ? "" : resolved;
  };

  const isSmartSearchElement = (element) =>
    Boolean(element?.closest?.(SMART_SEARCH_SELECTOR) || element?.closest?.("#wpadminbar"));

  const elementVisible = (element) => {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  };

  // The highest-ranked candidate, the first one on a tie (in selector order,
  // then document order). Each candidate is ranked once. Returns the rank
  // too, so a later mutation can tell whether a new element could beat it.
  const rankedThemeElement = (selectors, score) => {
    let best = { element: undefined, rank: -Infinity, selectorIndex: -1 };
    selectors.forEach((selector, selectorIndex) => {
      document.querySelectorAll(selector).forEach((element) => {
        if (isSmartSearchElement(element)) return;
        const rank =
          (selectors.length - selectorIndex) * 10 +
          (elementVisible(element) ? 100 : 0) +
          (element.closest("header") ? 50 : 0) +
          (score?.(element) || 0);
        if (rank > best.rank) best = { element, rank, selectorIndex };
      });
    });
    return best;
  };

  const primaryActionScore = (element) =>
    transparent(getComputedStyle(element).backgroundColor) ? -80 : 20;
  // The most primaryActionScore can add.
  const PRIMARY_ACTION_MAX_SCORE = 20;

  const opaqueBackground = (start) => {
    let element = start;
    while (element) {
      const background = getComputedStyle(element).backgroundColor;
      if (!transparent(background)) return resolveColor(background);
      element = element.parentElement;
    }
    return "";
  };

  const valueFromVariables = (scopes, names) => {
    for (const scope of scopes) {
      if (!scope) continue;
      const style = getComputedStyle(scope);
      for (const name of names) {
        const resolved = resolveColor(style.getPropertyValue(name));
        if (resolved) return resolved;
      }
    }
    return "";
  };

  const radiusPixels = (value) => {
    const match = String(value || "").match(/^([\d.]+)px/);
    if (!match) return null;
    const radius = Math.min(40, Math.max(0, Number(match[1])));
    return Number.isFinite(radius) ? radius : null;
  };

  // A radius variable in px or rem, read from the first scope that sets it.
  const radiusFromVariables = (scopes, names) => {
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    for (const scope of scopes) {
      if (!scope) continue;
      const style = getComputedStyle(scope);
      for (const name of names) {
        const match = style.getPropertyValue(name).trim().match(/^([\d.]+)(px|rem)$/);
        if (!match) continue;
        const pixels = Number(match[1]) * (match[2] === "rem" ? rootSize : 1);
        if (Number.isFinite(pixels)) return Math.min(40, Math.max(0, pixels));
      }
    }
    return null;
  };

  const radiusToken = (value) =>
    Number.isFinite(value) ? `${Math.round(value)}px` : "";

  // A pill-shaped search field should not produce a pill-shaped results
  // panel. Related components share a radius family scaled to their size.
  const scaledRadius = (base, scale, minimum, maximum) => {
    if (!Number.isFinite(base)) return null;
    if (base <= 2) return base;
    return Math.min(maximum, Math.max(minimum, base * scale));
  };

  const pixelWidth = (value) => {
    const width = Number.parseFloat(value);
    if (!Number.isFinite(width)) return "";
    return `${Math.min(4, Math.max(0, width))}px`;
  };

  // Paints `color` over `base` (any CSS colours) and reads back the opaque
  // result, so translucent colours are judged as they actually render.
  const composite = (color, base = "#ffffff") => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return null;
      context.fillStyle = base;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      return `rgb(${red}, ${green}, ${blue})`;
    } catch {
      return null;
    }
  };

  // Relative luminance (WCAG) of an opaque `rgb()` colour.
  const luminance = (rgb) => {
    const channels = rgb?.match(/\d+/g)?.map(Number);
    if (!channels || channels.length < 3) return null;
    const channel = (value) => {
      const normalized = value / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    return (
      0.2126 * channel(channels[0]) +
      0.7152 * channel(channels[1]) +
      0.0722 * channel(channels[2])
    );
  };

  const READABLE_CONTRAST = 4.5;
  // The takeover's sale red (`--smart-search-sale` in smart-search-takeover.css).
  const SALE_RED = "#b42318";
  const SALE_RED_CHANNELS = "180, 35, 24";

  // Contrast of `text` on `fill`, with the fill painted over the panel
  // surface and the text over the fill, as the field renders them.
  // Infinity when a colour can't be measured, so it's never ruled out.
  const contrastOn = (text, fill, surface) => {
    const background = composite(fill, composite(surface) || "#ffffff");
    const a = luminance(composite(text, background || "#ffffff"));
    const b = luminance(background);
    if (a === null || b === null) return Infinity;
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };

  // Near-black or white, whichever reads better on the background.
  const contrastColor = (background) =>
    contrastOn("#111111", background, background) >=
    contrastOn("#ffffff", background, background)
      ? "#111111"
      : "#ffffff";

  // The first fill that is readable, else the most readable of them.
  const readableFill = (text, fills, surface) => {
    let best = null;
    let bestContrast = -1;
    for (const fill of fills.filter(Boolean)) {
      const contrast = contrastOn(text, fill, surface);
      if (contrast >= READABLE_CONTRAST) return fill;
      if (contrast > bestContrast) {
        best = fill;
        bestContrast = contrast;
      }
    }
    return best;
  };

  // The first text colour readable on the surface, else black or white,
  // whichever the surface needs.
  const readableText = (texts, surface) =>
    texts
      .filter(Boolean)
      .find((text) => contrastOn(text, surface, surface) >= READABLE_CONTRAST) ||
    contrastColor(surface);

  // The page behind the panel: the body's background painted over the
  // document's, not over white.
  const pageBacking = () =>
    [document.documentElement, document.body]
      .filter(Boolean)
      .reduce(
        (backing, element) =>
          composite(getComputedStyle(element).backgroundColor, backing) || backing,
        "#ffffff",
      );

  // Sale prices are red, but a fixed red is too dark on dark panels. Red is
  // blended toward the panel text (which reads on the surface) until it reads
  // on every surface a price sits on, else the price takes the text colour.
  // Framed cards sit on the surface; the other card styles on the results
  // area, which the merchant can give its own background.
  const saleTextFor = (root, text, surface) => {
    const results = root.dataset.smartSearchResultsId
      ? document.getElementById(root.dataset.smartSearchResultsId)
      : null;
    const resultsBackground = resolveColor(
      results?.style.getPropertyValue("--smart-search-takeover-results-background"),
    );
    const surfaces = [
      surface,
      resultsBackground && composite(resultsBackground, surface),
    ].filter(Boolean);
    return (
      [
        SALE_RED,
        composite(`rgba(${SALE_RED_CHANNELS}, 0.65)`, text),
        composite(`rgba(${SALE_RED_CHANNELS}, 0.4)`, text),
      ]
        .filter(Boolean)
        .find((color) =>
          surfaces.every(
            (background) =>
              contrastOn(color, background, background) >= READABLE_CONTRAST,
          ),
        ) || text
    );
  };

  const themeScope = (element) =>
    element?.closest?.(
      '[class*="color-scheme"], [data-color-scheme], header, .header, section',
    );

  const resolveTheme = (root) => {
    const searchControlRanked = rankedThemeElement(SEARCH_CONTROL_SELECTORS);
    const searchTriggerRanked = rankedThemeElement(SEARCH_TRIGGER_SELECTORS);
    const primaryActionRanked = rankedThemeElement(
      PRIMARY_ACTION_SELECTORS,
      primaryActionScore,
    );
    const searchControl = searchControlRanked.element;
    const searchTrigger = searchTriggerRanked.element;
    const primaryAction = primaryActionRanked.element;

    const scopes = [
      themeScope(searchTrigger),
      themeScope(searchControl),
      themeScope(primaryAction),
      document.querySelector("header"),
      document.body,
      document.documentElement,
    ].filter(Boolean);

    const searchControlStyle = searchControl ? getComputedStyle(searchControl) : null;
    const searchIsControl =
      searchControlStyle && parseFloat(searchControlStyle.fontSize) <= DISPLAY_TEXT_SIZE;
    const formControlRanked = searchIsControl
      ? null
      : rankedThemeElement(FORM_CONTROL_SELECTORS);
    const formControl = formControlRanked?.element ?? null;
    // Shape, size and borders come from a control-sized field: the search
    // input when it is one, else the theme's ordinary form fields.
    const searchStyle = searchIsControl
      ? searchControlStyle
      : formControl
        ? getComputedStyle(formControl)
        : null;
    const actionStyle = primaryAction ? getComputedStyle(primaryAction) : null;
    const bodyStyle = getComputedStyle(document.body || document.documentElement);
    const fallbackSurface = resolveColor(root.dataset.surfaceColor) || "#ffffff";
    const fallbackText = resolveColor(root.dataset.textColor) || "#1a1a1a";
    const fallbackAccent = resolveColor(root.dataset.accentColor) || "#000000";

    const surface =
      valueFromVariables(scopes, COLOR_VARIABLES.surface) ||
      opaqueBackground(themeScope(searchTrigger)) ||
      opaqueBackground(document.body) ||
      fallbackSurface;
    // Readability is judged on the surface as it renders: a translucent
    // drawer colour is painted over the page, and the page is the body's
    // background painted over the document's, not over white.
    const renderedSurface = composite(surface, pageBacking()) || surface;
    // The surface can come from a drawer variable while the text comes from
    // the header's search input, so the text must be readable on it: a dark
    // drawer under a white header takes white text, as the drawer does.
    const text = readableText(
      [
        resolveColor(searchControlStyle?.color),
        valueFromVariables(scopes, COLOR_VARIABLES.text),
        resolveColor(bodyStyle.color),
        fallbackText,
      ],
      renderedSurface,
    );
    const actionBackground = resolveColor(actionStyle?.backgroundColor);
    const salesmanRoot = document.getElementById("digital-salesman-root");
    const salesmanAccent = salesmanRoot
      ? resolveColor(
          getComputedStyle(salesmanRoot).getPropertyValue("--bubble-color"),
        )
      : "";
    const themeAccent =
      actionBackground ||
      valueFromVariables(scopes, COLOR_VARIABLES.accent) ||
      salesmanAccent ||
      fallbackAccent;
    // Storefront uses a pale button fill. WooCommerce also uses this
    // colour as link text, where it needs contrast against the panel.
    const accent = root.dataset.platform === "woocommerce"
      ? readableText([themeAccent, text], renderedSurface)
      : themeAccent;
    const accentText = accent !== themeAccent
      ? contrastColor(accent)
      : (actionBackground && resolveColor(actionStyle?.color)) ||
        valueFromVariables(scopes, COLOR_VARIABLES.accentText) ||
        contrastColor(accent);

    // The fill can come from a different field than the text colour (a
    // newsletter input when the search input is display-sized), so a fill
    // the text can't be read on loses to one it can. If none is readable,
    // the most readable wins: a theme whose own search text is low contrast
    // keeps its own field rather than a worse tint.
    const inputBackground = readableFill(
      text,
      [
        resolveColor(searchStyle?.backgroundColor),
        valueFromVariables(scopes, ["--color-input-background", "--input-background"]),
        `color-mix(in srgb, ${text} 5%, ${surface})`,
      ],
      renderedSurface,
    );
    // A floating field sits over arbitrary page content. Paint the sampled
    // tint over the same opaque surface used for the contrast calculation.
    const fieldFill = root.matches("[data-smart-search-takeover]")
      ? composite(inputBackground || renderedSurface, renderedSurface) || renderedSurface
      : inputBackground;
    const saleText = saleTextFor(root, text, renderedSurface);
    const border =
      valueFromVariables(scopes, COLOR_VARIABLES.border) ||
      `color-mix(in srgb, ${text} 14%, ${surface})`;
    const searchRadius =
      radiusPixels(searchStyle?.borderRadius) ??
      radiusFromVariables(scopes, RADIUS_VARIABLES.control);
    const actionRadius =
      radiusPixels(actionStyle?.borderRadius) ??
      radiusFromVariables(scopes, RADIUS_VARIABLES.button);
    const controlRadiusValue = searchRadius ?? actionRadius ?? 12;
    const buttonRadiusValue = actionRadius ?? controlRadiusValue;
    const controlRadius = radiusToken(controlRadiusValue);
    const panelRadius = radiusToken(
      scaledRadius(controlRadiusValue, 0.58, 8, 22),
    );
    const cardRadius = radiusToken(
      scaledRadius(controlRadiusValue, 0.46, 6, 16),
    );
    const buttonRadius = radiusToken(buttonRadiusValue);
    // One corner for the whole takeover panel (its Corners setting set to
    // Match my theme). Buttons are the theme's clearest statement of shape,
    // so they lead; then its fields.
    const corner = radiusToken(actionRadius ?? searchRadius ?? 10);
    // Suggestion chips are small buttons, so they follow the theme's buttons.
    const pillRadius = radiusToken(buttonRadiusValue);
    const borderWidth = pixelWidth(searchStyle?.borderTopWidth) || "1px";
    // The panel reads as body copy, so it takes the body font even where the
    // theme sets its search input in the heading font.
    const fontFamily = bodyStyle.fontFamily || searchStyle?.fontFamily || "inherit";
    const inputTextSize = searchStyle?.fontSize || bodyStyle.fontSize || "16px";

    return {
      surface,
      text,
      saleText,
      accent,
      accentText,
      inputBackground: fieldFill,
      border,
      controlRadius,
      panelRadius,
      cardRadius,
      buttonRadius,
      pillRadius,
      corner,
      borderWidth,
      fontFamily,
      inputTextSize,
      // How each source won, so the sync can tell which later mutations
      // could change the pick. Form fields only count for a display-sized
      // search input.
      ranked: {
        searchControl: searchControlRanked,
        searchTrigger: searchTriggerRanked,
        primaryAction: primaryActionRanked,
        ...(formControlRanked ? { formControl: formControlRanked } : {}),
      },
      sources: {
        searchControl,
        formControl,
        searchTrigger,
        primaryAction,
      },
    };
  };

  const tokenTargets = (root) => {
    const targets = new Set([root]);
    root
      .querySelectorAll(".smart-search__field, .smart-search__results")
      .forEach((element) => targets.add(element));

    [root.dataset.smartSearchFieldId, root.dataset.smartSearchResultsId]
      .filter(Boolean)
      .map((id) => document.getElementById(id))
      .filter(Boolean)
      .forEach((element) => targets.add(element));

    if (document.querySelectorAll(ROOT_SELECTOR).length === 1) {
      document
        .querySelectorAll(
          ".smart-search__field--portaled, .smart-search__results--portaled",
        )
        .forEach((element) => targets.add(element));
    }
    return targets;
  };

  const applyTheme = (root) => {
    if (!root) return null;
    // With theme sync off the panel uses the merchant's colours as set, so
    // only the sale price colour is derived, from those colours.
    if (root.dataset.themeSync === "false") {
      const surface =
        composite(resolveColor(root.dataset.surfaceColor) || "#ffffff", pageBacking()) ||
        "#ffffff";
      const saleText = saleTextFor(
        root,
        resolveColor(root.dataset.textColor) || "#1a1a1a",
        surface,
      );
      tokenTargets(root).forEach((target) =>
        target.style.setProperty("--smart-search-sale-text", saleText),
      );
      return null;
    }
    const theme = resolveTheme(root);
    const tokens = {
      "--smart-search-bg": theme.surface,
      "--smart-search-text": theme.text,
      "--smart-search-sale-text": theme.saleText,
      "--smart-search-accent": theme.accent,
      "--smart-search-accent-text": theme.accentText,
      "--smart-search-secondary": theme.inputBackground,
      "--smart-search-border": theme.border,
      "--smart-search-control-bg": theme.inputBackground,
      "--smart-search-control-border": theme.border,
      // Auto-derived shape, distinct from --smart-search-field-radius /
      // --smart-search-panel-radius, which the block's own "Search box &
      // results panel" settings write to. Keeping them separate means an
      // explicit merchant choice (read by the CSS var() fallback chain) can't
      // be stomped by this script re-running on a later theme-editor mutation
      // — whichever wrote last used to just win, which made "Custom corner
      // radius" silently do nothing whenever theme matching was on.
      "--smart-search-control-radius-auto": theme.controlRadius,
      "--smart-search-panel-radius-auto": theme.panelRadius,
      "--smart-search-card-radius-auto": theme.cardRadius,
      "--smart-search-button-radius-auto": theme.buttonRadius,
      "--smart-search-pill-radius-auto": theme.pillRadius,
      "--smart-search-control-border-width": theme.borderWidth,
      "--smart-search-input-text-size": theme.inputTextSize,
    };
    // A takeover set to a fixed corner style carries it inline from Liquid.
    if (root.dataset.cornerStyle === "theme") {
      tokens["--smart-search-corner"] = theme.corner;
    }

    tokenTargets(root).forEach((target) => {
      Object.entries(tokens).forEach(([name, value]) => {
        if (value) target.style.setProperty(name, value);
      });
      if (theme.fontFamily) target.style.fontFamily = theme.fontFamily;
      target.dataset.smartSearchThemeSynced = "";
    });
    return theme;
  };

  // When to re-sync
  //
  // Resolving the theme reads computed styles across the page, and every
  // resolveColor forces a style recalc and layout. It used to run after any
  // mutation anywhere in the document, so Shopify's preloads.js appending a
  // prefetch <link> every half second, or another app's chat widget
  // appending a message, each forced a full re-sync and made the whole
  // storefront stutter on slow machines.
  //
  // Now only what the resolution actually reads schedules one:
  //   - class, style and colour-scheme attributes on <html> and <body>;
  //   - stylesheets (<link rel=stylesheet>, <style>) being added, removed,
  //     switched on or off, rewritten, or finishing loading;
  //   - the elements the last sync read from (search input, search trigger,
  //     primary button, form field, first <header>) and their ancestors:
  //     a class or scheme change, an inline colour, font, border or display
  //     change, or removal;
  //   - an element appearing, or being restyled by class, that could
  //     outrank the one the last sync picked for its role;
  //   - Digital Salesman's root appearing or changing (its --bubble-color is
  //     an accent fallback);
  //   - the visitor switching between light and dark mode.
  // These wait for idle time, so a burst re-syncs once. A new Growsearch
  // block, or its field and panel moved to <body>, is themed straight away
  // as before. Everything else is dropped without reading any style.
  const IDLE_TIMEOUT = 200;
  const FALLBACK_DELAY = 50;
  const SALESMAN_ROOT_ID = "digital-salesman-root";
  const SCHEME_ATTRIBUTES = ["class", "data-color-scheme", "data-scheme", "data-theme"];
  const PAGE_ATTRIBUTES = [...SCHEME_ATTRIBUTES, "style"];
  const STYLESHEET_ATTRIBUTES = ["rel", "media", "href", "disabled"];
  const STYLESHEET_LINK_SELECTOR = 'link[rel~="stylesheet" i]';
  const STYLESHEET_SELECTOR = `${STYLESHEET_LINK_SELECTOR}, style`;
  const OWN_NODE_SELECTOR = `${ROOT_SELECTOR}, .smart-search__field, .smart-search__results`;
  const DOCUMENT_POSITION_PRECEDING = 2;

  // Inline declarations the resolution can read on a sampled element or one
  // of its scopes: the theme variables it looks up, and the computed colour,
  // background, border, font and visibility of the element itself. A sticky
  // header's transform or a carousel's offset doesn't count.
  const READ_VARIABLES = new Set([
    ...Object.values(COLOR_VARIABLES).flat(),
    ...Object.values(RADIUS_VARIABLES).flat(),
    "--color-input-background",
    "--input-background",
  ]);
  const READ_PROPERTY = /^(color|background|border|font|display|visibility)/;

  // The roles a sync picks an element for, and how it ranks candidates.
  const SOURCE_ROLES = [
    { key: "searchControl", selectors: SEARCH_CONTROL_SELECTORS, maxScore: 0 },
    { key: "searchTrigger", selectors: SEARCH_TRIGGER_SELECTORS, maxScore: 0 },
    { key: "primaryAction", selectors: PRIMARY_ACTION_SELECTORS, maxScore: PRIMARY_ACTION_MAX_SCORE },
    { key: "formControl", selectors: FORM_CONTROL_SELECTORS, maxScore: 0 },
  ].map((role) => ({ ...role, selectorText: role.selectors.join(", ") }));

  // What the last sync read, so a mutation can be judged without styles.
  let readElements = [];
  let readScopes = new Set();
  let readHeader = null;
  let watchedRoles = [];

  const rememberReads = (themes) => {
    const theme = themes.find(Boolean);
    readHeader = document.querySelector("header");
    const elements = new Set(readHeader ? [readHeader] : []);
    watchedRoles = [];
    // Every root reads the same page elements; only the fallbacks differ.
    if (theme) {
      SOURCE_ROLES.forEach((role) => {
        const ranked = theme.ranked[role.key];
        if (!ranked) return;
        if (ranked.element) elements.add(ranked.element);
        watchedRoles.push({ ...role, best: ranked });
      });
    }
    readElements = [...elements];
    // Each read element and its ancestors up to <body>, whose classes and
    // inline variables it inherits. <html> and <body> are watched apart.
    readScopes = new Set();
    readElements.forEach((element) => {
      for (
        let scope = element;
        scope && scope !== document.body && scope !== document.documentElement;
        scope = scope.parentElement
      ) {
        readScopes.add(scope);
      }
    });
  };

  let microtaskQueued = false;
  let idleQueued = false;
  let idleHandle = null;

  const cancelIdleSync = () => {
    if (!idleQueued) return;
    idleQueued = false;
    if (idleHandle.idle) window.cancelIdleCallback?.(idleHandle.id);
    else clearTimeout(idleHandle.id);
  };

  const sync = () => {
    microtaskQueued = false;
    cancelIdleSync();
    rememberReads(Array.from(document.querySelectorAll(ROOT_SELECTOR), (root) => applyTheme(root)));
  };

  // Explicit requests (first run, page load, theme editor events, a new
  // Growsearch block) sync in a microtask, as they always have.
  const boot = () => {
    if (microtaskQueued) return;
    microtaskQueued = true;
    queueMicrotask(() => {
      if (microtaskQueued) sync();
    });
  };

  // A possible theme change syncs once the page is idle; every change before
  // then shares that one sync.
  const scheduleIdleSync = () => {
    if (idleQueued || microtaskQueued) return;
    idleQueued = true;
    const run = () => {
      idleQueued = false;
      sync();
    };
    idleHandle =
      typeof window.requestIdleCallback === "function"
        ? { idle: true, id: window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT }) }
        : { idle: false, id: setTimeout(run, FALLBACK_DELAY) };
  };

  const isElement = (node) => node?.nodeType === 1;
  const relTokens = (value) => String(value || "").toLowerCase().split(/\s+/);

  const isStylesheet = (node) =>
    isElement(node) &&
    (node.localName === "style" ||
      (node.localName === "link" && relTokens(node.getAttribute("rel")).includes("stylesheet")));

  const containsStylesheet = (node) =>
    isStylesheet(node) || Boolean(node.querySelector?.(STYLESHEET_SELECTOR));

  // A stylesheet link applies only once its file loads, so it syncs again
  // then.
  const listenedLinks = new WeakSet();
  const syncWhenLoaded = (node) => {
    const links =
      node.localName === "link" ? [node] : Array.from(node.querySelectorAll?.("link") || []);
    links.forEach((link) => {
      if (!isStylesheet(link) || listenedLinks.has(link)) return;
      listenedLinks.add(link);
      link.addEventListener("load", scheduleIdleSync);
    });
  };

  const touchesReadElement = (node) =>
    readElements.some((element) => node === element || node.contains(element));

  // Whether `candidate` could take `role` from the element the last sync
  // picked. Its best possible rank assumes it is visible and scores as high
  // as the role allows; on a tie it wins only if it comes first in the
  // order the sync walks candidates.
  const couldOutrank = (candidate, role) => {
    const { best } = role;
    if (candidate === best.element || isSmartSearchElement(candidate)) return false;
    const selectorIndex = role.selectors.findIndex((selector) => candidate.matches(selector));
    if (selectorIndex < 0) return false;
    const bestPossible =
      (role.selectors.length - selectorIndex) * 10 +
      100 +
      (candidate.closest("header") ? 50 : 0) +
      role.maxScore;
    if (bestPossible !== best.rank) return bestPossible > best.rank;
    if (selectorIndex !== best.selectorIndex) return selectorIndex < best.selectorIndex;
    return Boolean(
      best.element.compareDocumentPosition(candidate) & DOCUMENT_POSITION_PRECEDING,
    );
  };

  // Whether `node` or anything inside it could change which element a role
  // is read from.
  const holdsContender = (node) =>
    watchedRoles.some((role) => {
      if (node.matches(role.selectorText) && couldOutrank(node, role)) return true;
      return Array.from(node.querySelectorAll(role.selectorText)).some((candidate) =>
        couldOutrank(candidate, role),
      );
    });

  const holdsHeader = (node) =>
    node.localName === "header" || Boolean(node.querySelector("header"));

  const holdsSalesmanRoot = (node) =>
    node.id === SALESMAN_ROOT_ID || Boolean(node.querySelector(`#${SALESMAN_ROOT_ID}`));

  const declarations = (styleText) => {
    const map = new Map();
    String(styleText || "")
      .split(";")
      .forEach((declaration) => {
        const colon = declaration.indexOf(":");
        if (colon < 0) return;
        const name = declaration.slice(0, colon).trim();
        if (name) map.set(name.startsWith("--") ? name : name.toLowerCase(), declaration.slice(colon + 1).trim());
      });
    return map;
  };

  // Whether an inline style change touched a declaration the resolution
  // reads.
  const readStyleChanged = (oldValue, value) => {
    const before = declarations(oldValue);
    const after = declarations(value);
    return [...new Set([...before.keys(), ...after.keys()])].some(
      (name) =>
        before.get(name) !== after.get(name) &&
        (READ_VARIABLES.has(name) || READ_PROPERTY.test(name)),
    );
  };

  const pageObserver = new MutationObserver((records) => {
    if (records.some(pageRecordMatters)) scheduleIdleSync();
  });

  const watchPageElements = () => {
    [document.documentElement, document.body].forEach((element) => {
      if (!element) return;
      pageObserver.observe(element, {
        attributes: true,
        attributeFilter: PAGE_ATTRIBUTES,
        attributeOldValue: true,
      });
    });
    const salesmanRoot = document.getElementById(SALESMAN_ROOT_ID);
    if (salesmanRoot) {
      pageObserver.observe(salesmanRoot, {
        attributes: true,
        attributeFilter: ["class", "style"],
        attributeOldValue: true,
      });
    }
  };

  const bubbleColor = (styleText) => declarations(styleText).get("--bubble-color") || "";

  function pageRecordMatters({ target, attributeName, oldValue }) {
    const value = target.getAttribute(attributeName);
    if (value === oldValue) return false;
    // Digital Salesman's root is only read for its bubble colour, so its
    // inline position and size can change freely.
    if (target.id === SALESMAN_ROOT_ID && attributeName === "style") {
      return bubbleColor(value) !== bubbleColor(oldValue);
    }
    return true;
  }

  const classifyAdded = (node) => {
    if (!isElement(node)) return null;
    if (node.matches(OWN_NODE_SELECTOR) || node.querySelector(ROOT_SELECTOR)) return "now";
    let result = null;
    if (node.localName === "body" || holdsSalesmanRoot(node)) {
      watchPageElements();
      result = "idle";
    }
    if (containsStylesheet(node)) {
      syncWhenLoaded(node);
      result = "idle";
    }
    return result || (holdsContender(node) ? "idle" : null);
  };

  const classifyRemoved = (node) =>
    isElement(node) &&
    (containsStylesheet(node) || holdsSalesmanRoot(node) || touchesReadElement(node))
      ? "idle"
      : null;

  const classifyAttribute = ({ target, attributeName, oldValue }) => {
    // <html> and <body> are the page observer's.
    if (target === document.documentElement || target === document.body) return null;
    const value = target.getAttribute(attributeName);
    if (value === oldValue) return null;
    if (target.localName === "link" || target.localName === "style") {
      if (!STYLESHEET_ATTRIBUTES.includes(attributeName)) return null;
      const wasStylesheet =
        attributeName === "rel" && relTokens(oldValue).includes("stylesheet");
      if (!isStylesheet(target) && !wasStylesheet) return null;
      syncWhenLoaded(target);
      return "idle";
    }
    if (!SCHEME_ATTRIBUTES.includes(attributeName)) return null;
    // A class can also show or hide candidates inside the element.
    return readScopes.has(target) || holdsContender(target) ? "idle" : null;
  };

  // "now" outranks "idle", which outranks nothing.
  const stronger = (current, next) => (next === "now" || !current ? next || current : current);

  const classifyRecord = (record) => {
    // Inline styles change constantly (animations, sticky headers, our own
    // tokens and colour probe), so they are checked first and cheaply: only
    // a sampled element or one of its scopes counts.
    if (record.attributeName === "style") {
      return readScopes.has(record.target) &&
        readStyleChanged(record.oldValue, record.target.getAttribute("style"))
        ? "idle"
        : null;
    }
    // Growsearch's own panel re-rendering is never a theme change.
    if (isSmartSearchElement(record.target)) return null;
    const { target } = record;
    if (record.type === "attributes") return classifyAttribute(record);
    // A <style> whose CSS text was replaced.
    if (target.localName === "style") return "idle";
    let result = null;
    record.addedNodes.forEach((node) => {
      result = stronger(result, classifyAdded(node));
    });
    if (!result) {
      record.removedNodes.forEach((node) => {
        result = result || classifyRemoved(node);
      });
    }
    // The first <header> is a colour scope of its own, so a header added
    // ahead of it, or replacing it, counts.
    if (
      !result &&
      [...record.addedNodes].some((node) => isElement(node) && holdsHeader(node)) &&
      document.querySelector("header") !== readHeader
    ) {
      result = "idle";
    }
    return result;
  };

  const treeObserver = new MutationObserver((records) => {
    let result = null;
    records.forEach((record) => {
      result = stronger(result, classifyRecord(record));
    });
    if (result === "now") boot();
    else if (result === "idle") scheduleIdleSync();
  });
  treeObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [...PAGE_ATTRIBUTES, ...STYLESHEET_ATTRIBUTES],
    attributeOldValue: true,
  });
  watchPageElements();
  // Stylesheets already on the page can still be loading.
  document.querySelectorAll(STYLESHEET_LINK_SELECTOR).forEach(syncWhenLoaded);

  try {
    const darkMode = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (darkMode?.addEventListener) darkMode.addEventListener("change", scheduleIdleSync);
    // Safari before 14 only has the deprecated addListener.
    else darkMode?.addListener?.(scheduleIdleSync);
  } catch {
    // No matchMedia.
  }

  window[GLOBAL_NAME] = {
    apply: applyTheme,
    boot,
    resolve: resolveTheme,
  };

  boot();
  window.addEventListener("load", boot, { once: true });
  window.addEventListener("pageshow", boot);
  document.addEventListener("shopify:section:load", boot);
  document.addEventListener("shopify:section:select", boot);
  document.addEventListener("shopify:block:select", boot);
})();

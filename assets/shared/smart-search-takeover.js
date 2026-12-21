(function () {
  const instanceControllers = new Map();
  const SEARCH_WORD = /(?:^|[^a-z])search/i;
  const HEADER_SCOPE = "header, [role='banner'], .shopify-section-group-header-group";
  // Mobile/PWA tab bars are store chrome wherever a theme renders them,
  // including a section added to a page template.
  const MOBILE_CHROME_SCOPE = [
    ".mobile-sticky-bar",
    "[class*='bottom-nav']",
    "[class*='handheld-footer-bar']",
    "[class*='bottom_nav']",
    "[class*='tab-bar']",
    "[class*='tabbar']",
  ].join(", ");
  const SEARCH_CONTROL_SCOPE = [
    HEADER_SCOPE,
    "nav",
    "[role='navigation']",
    MOBILE_CHROME_SCOPE,
  ].join(", ");
  // The store's own chrome, even when a theme renders it inside <main>.
  const STORE_CHROME_SCOPE = "[role='banner'], .shopify-section-group-header-group";
  // Shopify wraps every section of the page's template in an element whose
  // id starts with shopify-section-template--, whatever the theme's markup,
  // so page content is still found on themes without a <main> landmark.
  // Header, footer, and drawer sections come from section groups instead.
  const TEMPLATE_SECTION_SCOPE = "[id^='shopify-section-template--']";
  const PAGE_CONTENT_SCOPE = `main, [role='main'], ${TEMPLATE_SECTION_SCOPE}`;
  // Merchants or their developers can mark any element to leave alone.
  const IGNORE_ATTRIBUTE_SELECTOR = "[data-growsearch-ignore], #wpadminbar";
  // Theme search components that may hold a query field without a form
  // pointing at the search page.
  const THEME_SEARCH_COMPONENT = [
    "predictive-search",
    "predictive-search-component",
    "search-drawer",
    "search-modal",
    "header-search",
    "main-search",
    "[data-predictive-search]",
    ".predictive-search",
  ].join(", ");
  const CONTROL_SELECTOR = "a, button, summary, input, [role='button']";
  const SEARCH_SUBMIT_SELECTOR = [
    "button:not([type])",
    "button[type='submit']",
    "input[type='submit']",
    "input[type='image']",
  ].join(", ");
  const RESULT_STATE_CONTROL_SELECTOR = [
    "[name^='filter.']",
    "[name='sort_by']",
    "[name='page']",
    "[name='grid']",
    "[name='view']",
  ].join(", ");

  function safeClosest(target, selector) {
    if (!(target instanceof Element) || !selector) return null;
    try {
      return target.closest(selector);
    } catch {
      return null;
    }
  }

  function eventOccurredInside(event, element) {
    if (!element) return false;
    const path = event.composedPath?.() || [];
    return path.includes(element) ||
      (event.target instanceof Node && element.contains(event.target));
  }

  function sameSearchPath(value, searchUrl) {
    if (!value) return false;
    try {
      const candidate = new URL(value, window.location.href);
      const expected = new URL(searchUrl || "/search", window.location.href);
      return candidate.origin === expected.origin && candidate.pathname.replace(/\/$/, "") === expected.pathname.replace(/\/$/, "");
    } catch {
      return false;
    }
  }

  function isSearchLandingDestination(value, searchUrl, parameter) {
    if (!sameSearchPath(value, searchUrl)) return false;
    try {
      const candidate = new URL(value, window.location.href);
      if (parameter) {
        // Never intercept the home link or links to an existing results set.
        return candidate.searchParams.has(parameter) && [...candidate.searchParams].every(
          ([name, term]) => (name === parameter && !term.trim()) ||
            (name === "post_type" && term === "product"),
        );
      }
      return [...candidate.searchParams].every(
        ([name, parameterValue]) => name === "q" && !parameterValue.trim(),
      );
    } catch {
      return false;
    }
  }

  function searchHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("aria-controls"),
      element.getAttribute("title"),
      element.getAttribute("data-toggle-panel"),
      element.getAttribute("data-target"),
      element.getAttribute("on:click"),
      element.hasAttribute("data-search-toggle") ? "search" : "",
      element.getAttribute("name"),
      element.id,
      element.getAttribute("class"),
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/([a-z])Search/g, "$1 Search");
  }

  // closest() that continues from a shadow root to its host, so a control
  // inside a custom element still sees the page landmarks around it.
  function composedClosest(element, selector) {
    let node = element;
    while (node instanceof Element) {
      const match = safeClosest(node, selector);
      if (match) return match;
      const host = node.getRootNode?.()?.host;
      node = host instanceof Element ? host : null;
    }
    return null;
  }

  function outsideStoreChrome(element) {
    return !composedClosest(element, STORE_CHROME_SCOPE);
  }

  // Page content is everything inside <main> or a template section except
  // the store's chrome.
  function inPageContent(element) {
    return Boolean(composedClosest(element, PAGE_CONTENT_SCOPE)) && outsideStoreChrome(element);
  }

  // Where the browser submits a form: a missing or blank action submits to
  // the current page, as a search results page's own form often does, and a
  // relative one resolves against the document's base URL. Read from the
  // attribute: a field named "action" shadows form.action.
  function effectiveFormAction(form) {
    const action = form.getAttribute("action")?.trim();
    if (!action) return window.location.href;
    try {
      return new URL(action, document.baseURI).href;
    } catch {
      return action;
    }
  }

  // A query field is the store's search when it lives in the store's chrome
  // or a theme search component, or submits to the search page. A search
  // box inside the page itself that doesn't post to search, such as a
  // lab-report or store-locator lookup, filters that page and stays native.
  // A <header> or <nav> inside one of the page's template sections (a
  // section hero, like the lab-report lookup's) belongs to the page; one
  // rendered directly in <main> is the theme's, and mobile tab bars are the
  // store's wherever they render. Buttons and links are not narrowed this
  // way: only query fields are.
  function isStoreSearchInput(input, searchUrl) {
    if (!inPageContent(input)) return true;
    if (composedClosest(input, MOBILE_CHROME_SCOPE)) return true;
    if (
      composedClosest(input, SEARCH_CONTROL_SCOPE) &&
      !composedClosest(input, TEMPLATE_SECTION_SCOPE)
    ) {
      return true;
    }
    if (input.form && sameSearchPath(effectiveFormAction(input.form), searchUrl)) return true;
    return Boolean(composedClosest(input, THEME_SEARCH_COMPONENT));
  }

  // Opted out with the attribute or the block's ignore selector. An invalid
  // selector is ignored itself rather than breaking detection.
  function isIgnored(element, root) {
    return Boolean(
      composedClosest(element, IGNORE_ATTRIBUTE_SELECTOR) ||
        composedClosest(element, root?.dataset.nativeIgnoreSelector?.trim()),
    );
  }

  // WordPress search posts to the home URL. A matching path alone
  // cannot distinguish it from a currency picker or a page-local filter.
  function isQueryField(control, root) {
    if (!control.matches("input") || !["text", "search"].includes(control.type)) return false;
    const parameter = root.dataset.searchQueryParameter;
    if (parameter) {
      const type = control.form?.querySelector("input[name='post_type']")?.value;
      if (type && type !== "product" && type !== "any") return false;
      return control.name === parameter || (!control.name && control.type === "search");
    }
    return control.name === "q" || control.type === "search";
  }

  // Includes fields associated with form="…" from outside the form.
  function searchQueryInputs(form, root) {
    if (!(form instanceof HTMLFormElement)) return [];
    return [...form.elements].filter((control) => isQueryField(control, root));
  }

  function searchQueryInput(form, root) {
    const inputs = searchQueryInputs(form, root);
    return inputs.find((input) => input === document.activeElement) || inputs[0] || null;
  }

  // The form a control submits: its own form owner (which honours form="…"),
  // else the form it sits in.
  function owningForm(element) {
    if (!(element instanceof Element)) return null;
    return element.form instanceof HTMLFormElement ? element.form : element.closest("form");
  }

  // Opting out a form's query field opts out the whole form: Enter in the
  // field submits through the form's button, which isn't marked itself.
  // Any of its query fields counts: themes often pair a desktop and a mobile
  // field in one form.
  function isFormIgnored(form, root) {
    return isIgnored(form, root) ||
      searchQueryInputs(form, root).some((input) => isIgnored(input, root));
  }

  function formHasResultStateControls(form) {
    return Boolean(form?.querySelector(RESULT_STATE_CONTROL_SELECTOR));
  }

  function isSearchFormTrigger(control, form, root) {
    const queryInput = searchQueryInput(form, root);
    if (!queryInput) return false;
    if (control === queryInput) return true;
    if (!control.matches(SEARCH_SUBMIT_SELECTOR)) return false;

    // A mixed search-results form can contain query, facet, sorting, and view
    // controls together. Only a submitter with explicit search intent may be
    // captured from those forms. Dedicated search forms may use an unlabeled
    // icon submit button, so they remain compatible.
    return SEARCH_WORD.test(searchHint(control)) || !formHasResultStateControls(form);
  }

  function isSearchFormSubmission(form, submitter, root) {
    const queryInput = searchQueryInput(form, root);
    if (!queryInput) return false;
    if (submitter instanceof Element) {
      return isSearchFormTrigger(submitter, form, root);
    }

    // Enter in the query field is search intent. Enter in a price/facet input
    // must remain native, even when the surrounding form resolves to /search.
    return document.activeElement === queryInput || !formHasResultStateControls(form);
  }

  function nativeTriggerFrom(event, root) {
    const path = (event.composedPath?.() || [event.target]).filter(
      (node) => node instanceof Element,
    );
    if (!path.length) return null;
    // An opt-out wins over automatic detection and the trigger selector,
    // including an opt-out on the query field of the form a control submits.
    if (
      path.some((element) => {
        if (isIgnored(element, root)) return true;
        const form = owningForm(element);
        return Boolean(form) && isFormIgnored(form, root);
      })
    ) {
      return null;
    }
    if (
      path.some((element) =>
        element.matches(
          "[data-smart-search-takeover], .smart-search__field--takeover, .smart-search__results--portaled",
        ),
      )
    ) {
      return null;
    }

    const customSelector = root.dataset.nativeTriggerSelector?.trim();
    for (const element of path) {
      const customTrigger = element.closest("[data-growsearch-trigger], a[href='#growsearch']") ||
        safeClosest(element, customSelector);
      if (customTrigger) return customTrigger;
    }

    const controls = [
      ...new Set(
        path
          .map((element) =>
            element.matches(CONTROL_SELECTOR)
              ? element
              : element.closest(CONTROL_SELECTOR),
          )
          .filter(Boolean),
      ),
    ];
    for (const control of controls) {
      // Explicit search destinations and forms are safe to capture regardless
      // of where a theme places them. This covers mobile/PWA bottom tab bars,
      // drawers, and sticky navigation that live outside the page header.
      // A page's own lookup box (lab reports, store locator) is not one.
      if (isQueryField(control, root)) {
        if (isStoreSearchInput(control, root.dataset.searchUrl)) return control;
        continue;
      }
      if (isSearchLandingDestination(control.getAttribute("href"), root.dataset.searchUrl, root.dataset.searchQueryParameter)) {
        return control;
      }

      const form = owningForm(control);
      if (
        form &&
        sameSearchPath(effectiveFormAction(form), root.dataset.searchUrl) &&
        isSearchFormTrigger(control, form, root)
      ) {
        return control;
      }

      if (form && control.matches(SEARCH_SUBMIT_SELECTOR) && !searchQueryInput(form, root)) continue;

      // Keep real navigation, result links and unrelated fields native.
      // Some mobile bars label only the parent list item or the link text.
      const href = control.getAttribute("href");
      if (href && !href.startsWith("#") && !(href.endsWith("/#") && sameSearchPath(href, root.dataset.searchUrl))) continue;
      if (control.matches("input, [type='reset']")) continue;
      if (
        control.closest(MOBILE_CHROME_SCOPE) &&
        (control.parentElement?.matches("li.search") || /^search$/i.test(control.textContent.trim()))
      ) return control;

      // Fuzzy accessible-name/class matching remains scoped to navigation so
      // ordinary content containing the word "search" is never hijacked.
      if (
        composedClosest(control, SEARCH_CONTROL_SCOPE) &&
        !/(?:close|dismiss|clear|reset)/i.test(searchHint(control)) &&
        SEARCH_WORD.test(searchHint(control))
      ) {
        return control;
      }
    }
    return null;
  }

  // Decorate only controls recognized by the same resolver used for takeover.
  // Keep the original icon in place so theme teardown can restore it exactly.
  function brandNativeTriggers(root) {
    const decorated = new Map();
    let frame = null;
    const refresh = () => {
      frame = null;
      decorated.forEach((mark, original) => {
        // A control can stop qualifying while it stays on the page, for
        // example when its form's query field is swapped for an opted-out one.
        const control = original.closest(CONTROL_SELECTOR);
        if (
          !original.isConnected ||
          !mark.isConnected ||
          !control ||
          nativeTriggerFrom({ target: control }, root) !== control
        ) {
          original.removeAttribute("data-smart-search-original-icon");
          mark.remove();
          decorated.delete(original);
        }
      });
      document.querySelectorAll(CONTROL_SELECTOR).forEach((control) => {
        if (control.matches("input") || control.closest("[data-smart-search]")) return;
        const trigger = nativeTriggerFrom({ target: control }, root);
        if (trigger !== control) return;
        const icons = [...control.querySelectorAll("svg:not([data-smart-search-brand-icon])")];
        const searchIcons = icons.filter((icon) => SEARCH_WORD.test(searchHint(icon)));
        const original = searchIcons.length === 1 ? searchIcons[0] : icons.length === 1 ? icons[0] : null;
        // Do not guess which icon to replace in compound controls, or erase
        // accessible names supplied by an SVG title.
        if (!original || original.querySelector("title") || decorated.has(original)) return;
        const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        mark.setAttribute("viewBox", "0 0 48 48");
        mark.setAttribute("aria-hidden", "true");
        mark.setAttribute("focusable", "false");
        mark.setAttribute("data-smart-search-brand-icon", "");
        // Monochrome adaptation of the Growsearch detective-hat magnifier.
        mark.innerHTML = '<g class="smart-search-brand-lens" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M11 23a13 13 0 1 0 25-3"/><path d="m32 34 10 10"/></g><g class="smart-search-brand-hat" fill="currentColor"><path d="m12 17 2-10c.5-3 4-4 7-2l3 2 5-4c3-2 6-1 7 3l2 10c-9 0-18 2-26 5z"/><path d="M5 20c9 0 24-6 36-5 3 0 3 3 0 4-12 2-25 7-34 5-3-1-4-3-2-4z"/></g>';
        original.setAttribute("data-smart-search-original-icon", "");
        original.after(mark);
        decorated.set(original, mark);
      });
    };
    const observer = new MutationObserver(() => {
      if (frame === null) frame = requestAnimationFrame(refresh);
    });
    refresh();
    // Opt-out attributes added in place change which controls qualify too.
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-growsearch-ignore"],
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      decorated.forEach((mark, original) => {
        original.removeAttribute("data-smart-search-original-icon");
        mark.remove();
      });
      decorated.clear();
    };
  }

  function formSearchQuery(form, root) {
    const queryInput = searchQueryInput(form, root);
    return queryInput?.value?.trim() || "";
  }

  function takeoverTop(trigger) {
    const margin = window.innerWidth <= 520 ? 12 : 20;
    const maxTop = Math.max(margin, Math.round(window.innerHeight * 0.26));
    const scope = trigger instanceof Element ? trigger.closest(HEADER_SCOPE) : null;
    const scopeRect = scope?.getBoundingClientRect();
    const triggerRect = trigger instanceof Element ? trigger.getBoundingClientRect() : null;
    const preferred = scopeRect?.bottom > 0
      ? scopeRect.bottom + 12
      : triggerRect?.bottom > 0
        ? triggerRect.bottom + 12
        : margin;
    return Math.max(margin, Math.min(preferred, maxTop));
  }

  function controlledSurfaceIds(trigger) {
    if (!(trigger instanceof Element)) return [];
    const ids = new Set();
    const ariaControls = trigger.getAttribute("aria-controls")?.trim();
    if (ariaControls) {
      ariaControls.split(/\s+/).filter(Boolean).forEach((id) => ids.add(id));
    }

    // Shopify's Horizon themes use declarative event attributes such as
    // on:click="#search-modal/showDialog" instead of aria-controls.
    const declarativeTarget = trigger.getAttribute("on:click") || "";
    const targetId = declarativeTarget.match(/#([^/\s]+)/)?.[1];
    if (targetId) ids.add(targetId);
    return [...ids];
  }

  function closeSearchSurface(surface) {
    if (!(surface instanceof Element) || surface.closest("[data-smart-search]")) {
      return;
    }
    if (surface instanceof HTMLDialogElement && surface.open) surface.close();
    if (surface.matches("details[open], [open]:not(dialog)")) {
      surface.removeAttribute("open");
    }
    surface.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
    surface.querySelectorAll("details[open]").forEach((details) => {
      details.removeAttribute("open");
    });
  }

  function closeNativeSearchSurface(trigger) {
    controlledSurfaceIds(trigger).forEach((controlledId) => {
      closeSearchSurface(document.getElementById(controlledId));
    });

    document.querySelectorAll("details[open]").forEach((details) => {
      const owner = details.closest(
        "[id*='search' i], [class*='search' i], search-modal, search-drawer",
      );
      if (owner && !owner.closest("[data-smart-search]")) {
        details.removeAttribute("open");
      }
    });
    document.querySelectorAll("dialog[open]").forEach((dialog) => {
      const owner = dialog.closest(
        "[id*='search' i], [class*='search' i], search-modal, search-drawer",
      );
      if (owner && !owner.closest("[data-smart-search]")) dialog.close();
    });
  }

  function focusableElements(field, results) {
    const selector = "a[href], button:not([disabled]), input:not([disabled])";
    return [
      ...field.querySelectorAll(selector),
      ...results.querySelectorAll(selector),
    ].filter(
      (element) =>
        !element.hidden &&
        element.tabIndex >= 0 &&
        !element.closest("[inert]") &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== "hidden",
    );
  }

  function suppressInlineInstances() {
    const takeoverEnabled = Boolean(document.querySelector("[data-smart-search-takeover]"));
    if (!takeoverEnabled) {
      document.documentElement.classList.remove(
        "smart-search-takeover-enabled",
        "smart-search-takeover-open",
      );
      document.querySelectorAll("[data-smart-search-inline-suppressed]").forEach((root) => {
        root.removeAttribute("data-smart-search-inline-suppressed");
      });
      document.querySelectorAll(
        ".smart-search__field--portaled:not(.smart-search__field--takeover)",
      ).forEach((field) => {
        field.hidden = false;
      });
      document.querySelectorAll(
        ".smart-search__results--portaled:not(.smart-search__results--takeover)",
      ).forEach((results) => {
        results.hidden = true;
      });
      return;
    }

    document.documentElement.classList.add("smart-search-takeover-enabled");
    document.querySelectorAll("[data-smart-search]:not([data-smart-search-takeover])").forEach((root) => {
      root.setAttribute("data-smart-search-inline-suppressed", "");
    });
    document.querySelectorAll(
      ".smart-search__field--portaled:not(.smart-search__field--takeover), " +
        ".smart-search__results--portaled:not(.smart-search__results--takeover)",
    ).forEach((node) => {
      node.hidden = true;
    });
  }

  // Desktop placements are drawn on Growsearch's own surface (see
  // syncSheet). Phones always use the overlay's full-screen layout.
  const PHONE_QUERY = window.matchMedia("(max-width: 700px)");
  const SHEET_PLACEMENTS = new Set(["right", "left", "fullscreen"]);
  const REDUCED_MOTION_QUERY = window.matchMedia("(prefers-reduced-motion: reduce)");

  function bindTakeover(root) {
    if (instanceControllers.has(root)) return true;

    const field = document.getElementById(root.dataset.smartSearchFieldId);
    const results = document.getElementById(root.dataset.smartSearchResultsId);
    const input = field?.querySelector("[data-smart-search-input]");
    const closeButton = field?.querySelector("[data-smart-search-takeover-close]");
    const backdrop = root.querySelector("[data-smart-search-takeover-backdrop]");

    // The core search runtime portals these nodes before takeover attaches. If
    // it didn't initialize, native theme search remains untouched.
    if (!field?.classList.contains("smart-search__field--portaled") || !results || !input || !closeButton || !backdrop) {
      return false;
    }

    // A transformed ancestor becomes the containing block for fixed-position
    // descendants. Keeping the backdrop inside the centered takeover root
    // therefore limited outside-click dismissal to the width of the search
    // bar. Portal it to <body> so it reliably covers the full viewport.
    document.body.appendChild(backdrop);

    // Drawer and full-screen placements draw their own surface behind the
    // field and panel, so it's there before the first results arrive and
    // stays when the panel is empty. Clicks on it count as inside.
    let panelSlide = null;
    const sheet = document.createElement("div");
    sheet.className = "smart-search__takeover-sheet";
    sheet.dataset.smartSearchSheetFor = results.id;
    sheet.hidden = true;
    document.body.appendChild(sheet);

    const listeners = new AbortController();
    const { signal } = listeners;
    // A drawer slide caught mid-way by a resize into the phone layout would
    // leave the panel displaced from the overlay's field.
    PHONE_QUERY.addEventListener(
      "change",
      () => {
        if (PHONE_QUERY.matches) panelSlide?.cancel();
      },
      { signal },
    );
    let returnFocus = null;
    let isOpen = false;
    let viewportFrame = null;
    const nativeSurfaceObserver = new MutationObserver(() => {
      if (isOpen) closeNativeSearchSurface(returnFocus);
    });

    const syncMobileViewport = ({ notifyCore = false } = {}) => {
      const viewport = window.visualViewport;
      const values = {
        "--smart-search-mobile-viewport-left": `${viewport?.offsetLeft || 0}px`,
        "--smart-search-mobile-viewport-top": `${viewport?.offsetTop || 0}px`,
        "--smart-search-mobile-viewport-width": `${viewport?.width || window.innerWidth}px`,
        "--smart-search-mobile-viewport-height": `${viewport?.height || window.innerHeight}px`,
      };
      [root, field, results].forEach((element) => {
        Object.entries(values).forEach(([name, value]) => {
          element.style.setProperty(name, value);
        });
      });
      if (notifyCore && isOpen) window.dispatchEvent(new Event("resize"));
    };

    const scheduleMobileViewportSync = ({ notifyCore = false } = {}) => {
      cancelAnimationFrame(viewportFrame);
      viewportFrame = requestAnimationFrame(() => {
        syncMobileViewport({ notifyCore });
      });
    };

    syncMobileViewport();
    window.visualViewport?.addEventListener(
      "resize",
      () => scheduleMobileViewportSync({ notifyCore: true }),
      { signal },
    );
    window.visualViewport?.addEventListener(
      "scroll",
      () => scheduleMobileViewportSync(),
      { signal },
    );
    window.addEventListener(
      "orientationchange",
      () => scheduleMobileViewportSync({ notifyCore: true }),
      { signal },
    );

    const close = ({ restoreFocus = true } = {}) => {
      if (!isOpen) return;
      isOpen = false;

      // An empty input event cancels active model/vector requests through the
      // core runtime before the overlay disappears, and unpins a phone
      // search. It's sent even when the input is already empty: a pinned
      // search empties the input but must still reset, or reopening search
      // would drop the shopper straight back into the old conversation.
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));

      input.setAttribute("aria-expanded", "false");
      input.blur();
      results.hidden = true;
      field.hidden = true;
      field.classList.remove("smart-search__field--expanded");
      backdrop.hidden = true;
      clearSheet();
      root.removeAttribute("data-smart-search-takeover-open");
      document.documentElement.classList.remove("smart-search-takeover-open");
      nativeSurfaceObserver.disconnect();

      if (restoreFocus && returnFocus instanceof HTMLElement && returnFocus.isConnected) {
        returnFocus.focus({ preventScroll: true });
      }
      returnFocus = null;
    };

    // Drops every trace of a drawer or full-screen placement, so the next
    // open starts clean, whatever its placement.
    function clearSheet() {
      sheet.hidden = true;
      [field, results, backdrop, sheet].forEach((element) => {
        delete element.dataset.smartSearchPlacement;
        element.style.removeProperty("--smart-search-sheet-width");
      });
      results.style.removeProperty("--smart-search-sheet-top");
      sheet.style.removeProperty("--smart-search-sheet-background");
    }

    // Placement is read on every open: the theme editor changes it live.
    // The surface takes the panel's width and colour. The core places the
    // panel below the field (positionSheetResults).
    const syncSheet = () => {
      clearSheet();
      const placement = SHEET_PLACEMENTS.has(root.dataset.placement)
        ? root.dataset.placement
        : null;
      if (!placement) return;
      [field, results, backdrop, sheet].forEach((element) => {
        element.dataset.smartSearchPlacement = placement;
      });
      sheet.hidden = false;
      // A drawer's panel slides in with the drawer's own CSS slide. It runs
      // on the document timeline from this frame, so it stays in step even
      // though the panel is revealed a frame or two later, and a panel
      // revealed after the drawer has landed simply appears in place.
      panelSlide?.cancel();
      panelSlide = null;
      if (
        placement !== "fullscreen" &&
        !REDUCED_MOTION_QUERY.matches &&
        !PHONE_QUERY.matches
      ) {
        panelSlide = results.animate(
          [
            { transform: `translateX(${placement === "right" ? "100%" : "-100%"})` },
            { transform: "translateX(0)" },
          ],
          { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
      }
      const computed = getComputedStyle(results);
      const width =
        parseFloat(computed.getPropertyValue("--smart-search-takeover-results-width")) || 720;
      [field, results, sheet].forEach((element) => {
        element.style.setProperty("--smart-search-sheet-width", `${width}px`);
      });
      // The panel itself is transparent over the sheet, so read the colour
      // it would have had.
      const background =
        computed.getPropertyValue("--smart-search-takeover-results-background").trim() ||
        computed.getPropertyValue("--smart-search-bg").trim();
      if (background) sheet.style.setProperty("--smart-search-sheet-background", background);
    };

    const open = (trigger, query = "") => {
      if (!field.isConnected || !input.isConnected) return false;
      syncMobileViewport();
      returnFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
      root.style.setProperty("--smart-search-takeover-top", `${takeoverTop(trigger)}px`);
      root.setAttribute("data-smart-search-takeover-open", "");
      backdrop.hidden = false;
      field.hidden = false;
      syncSheet();
      document.documentElement.classList.add("smart-search-takeover-open");
      isOpen = true;
      closeNativeSearchSurface(trigger);
      nativeSurfaceObserver.observe(document.documentElement, {
        attributes: true,
        subtree: true,
        attributeFilter: ["open", "aria-hidden"],
      });

      window.dispatchEvent(new Event("resize"));
      requestAnimationFrame(() => {
        // A theme handler that ran earlier in the same event may schedule its
        // dialog for the next frame. Keep the native top layer closed before
        // focusing the AI field.
        closeNativeSearchSurface(trigger);
        input.focus({ preventScroll: true });
        if (!query) return;
        input.value = query;
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      return true;
    };

    const activationTriggerFrom = (event) => {
      const trigger = nativeTriggerFrom(event, root);
      const isNonPrimaryPointerDown =
        event.type === "pointerdown" &&
        typeof PointerEvent !== "undefined" &&
        event instanceof PointerEvent &&
        event.isPrimary === false;
      if (
        !trigger ||
        isNonPrimaryPointerDown ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return null;
      }
      return trigger;
    };

    const suppressNativePointerPrelude = (event) => {
      const trigger = activationTriggerFrom(event);
      if (!trigger) return;

      // Suppress pointer-driven theme handlers without rendering the takeover
      // yet. Rendering here would put the backdrop beneath the same in-flight
      // pointer, causing its eventual click to look like an outside dismissal.
      closeNativeSearchSurface(trigger);
      event.stopImmediatePropagation();
    };

    const interceptNativeTrigger = (event) => {
      const trigger = activationTriggerFrom(event);
      if (!trigger) return;
      const form = owningForm(trigger);
      const query = form && trigger.matches(SEARCH_SUBMIT_SELECTOR) ? formSearchQuery(form, root) : "";
      if (!open(trigger, query)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    // Window capture runs before document-level theme delegation. Pointer and
    // mouse prelude events suppress early theme handlers without cancelling
    // browser activation; click opens AI Search after the gesture has finished.
    window.addEventListener("pointerdown", suppressNativePointerPrelude, {
      capture: true,
      signal,
    });
    window.addEventListener("mousedown", suppressNativePointerPrelude, {
      capture: true,
      signal,
    });
    window.addEventListener("click", interceptNativeTrigger, {
      capture: true,
      signal,
    });

    document.addEventListener(
      "click",
      (event) => {
        const clickedClose = safeClosest(
          event.target,
          "[data-smart-search-takeover-close]",
        );
        const clickedOutside =
          isOpen &&
          !eventOccurredInside(event, field) &&
          !eventOccurredInside(event, results) &&
          !eventOccurredInside(event, sheet);

        // Do not depend on the backdrop being the event target. Some Shopify
        // themes place their hero in a separate high stacking context, which
        // lets the theme receive the click even while the backdrop is visible.
        // The delegated capture listener can still close the complete takeover
        // whenever that click occurred outside both interactive regions.
        if (clickedClose) {
          event.preventDefault();
          event.stopImmediatePropagation();
          close();
          return;
        }

        // Only a person dismisses search. Themes and apps call .click() on
        // their own controls (drinkultraseven.com's slideshow presses its
        // "next" button every 5 seconds), and those clicks land outside too.
        if (clickedOutside && event.isTrusted) {
          // Close first, but do not consume the click. Header/navigation links
          // that sit above the backdrop must still perform their native action
          // instead of requiring a second click after dismissal.
          close({ restoreFocus: false });
          return;
        }

      },
      { capture: true, signal },
    );

    document.addEventListener(
      "submit",
      (event) => {
        if (root.dataset.interceptSearchForms === "false") return;
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || field.contains(form) || results.contains(form)) return;
        if (!sameSearchPath(effectiveFormAction(form), root.dataset.searchUrl)) return;
        if (isFormIgnored(form, root) || isIgnored(event.submitter, root)) return;
        if (!isSearchFormSubmission(form, event.submitter, root)) return;
        if (!open(event.submitter || form, formSearchQuery(form, root))) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true, signal },
    );

    document.addEventListener(
      "keydown",
      (event) => {
        if (!isOpen) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          close();
          return;
        }
        if (event.key !== "Tab") return;

        const focusable = focusableElements(field, results);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      },
      { capture: true, signal },
    );

    document.addEventListener(
      "smart-search:open",
      (event) => open(event.detail?.trigger || document.activeElement, event.detail?.query || ""),
      { signal },
    );

    root.setAttribute("data-smart-search-takeover-ready", "");
    // Missing values keep branding enabled for existing embed installations.
    const restoreNativeIcons = root.dataset.showBrandIcon === "false"
      ? () => {}
      : brandNativeTriggers(root);
    instanceControllers.set(root, () => {
      close({ restoreFocus: false });
      cancelAnimationFrame(viewportFrame);
      listeners.abort();
      restoreNativeIcons();
      root.removeAttribute("data-smart-search-takeover-ready");
      backdrop.remove();
      panelSlide?.cancel();
      sheet.remove();
    });
    return true;
  }

  let retryTimer = null;
  let retryCount = 0;
  const boot = ({ resetRetries = false } = {}) => {
    if (resetRetries) retryCount = 0;
    suppressInlineInstances();
    instanceControllers.forEach((destroy, root) => {
      if (document.contains(root)) return;
      destroy();
      instanceControllers.delete(root);
    });

    const pending = Array.from(document.querySelectorAll("[data-smart-search-takeover]"))
      .some((root) => !bindTakeover(root));
    clearTimeout(retryTimer);
    if (pending && retryCount < 40) {
      retryCount += 1;
      retryTimer = setTimeout(boot, 50);
    }
  };

  window.SmartSearchTakeover = { boot };
  boot();
  document.addEventListener("shopify:section:load", () => boot({ resetRetries: true }));
  document.addEventListener("shopify:section:unload", () => boot({ resetRetries: true }));

  if (window.Shopify?.designMode) {
    new MutationObserver(() => suppressInlineInstances()).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
})();

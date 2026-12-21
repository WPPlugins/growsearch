(function () {
  window.GrowsearchPlatforms = window.GrowsearchPlatforms || {};
  window.GrowsearchPlatforms.woocommerce = (root) => {
    const pending = new Map();
    let cartRequest;
    let cartUntil = 0;
    const readCart = async () => {
      // Old cached markup has only the REST endpoint.
      if (!root.dataset.cartEndpoint) return request("cart");
      const response = await fetch(root.dataset.cartEndpoint, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Cart unavailable");
      const cart = await response.json();
      if (!Number.isInteger(cart.item_count) || cart.item_count < 0)
        throw new Error("Invalid cart count");
      return cart;
    };
    const request = async (mode, query = "", signal, sku = "") => {
      const url = new URL(root.dataset.interfaceEndpoint);
      url.searchParams.set("mode", mode);
      if (query) url.searchParams.set("query", query);
      if (sku && sku !== query) url.searchParams.set("sku", sku);
      const response = await fetch(url, { signal, credentials: "same-origin" });
      if (!response.ok) throw new Error("Store search is unavailable.");
      return response.json();
    };
    const native = (query, signal, original = query) => {
      // Word search removes punctuation, but WooCommerce needs the exact SKU.
      const sku = original.trim();
      const key = JSON.stringify([query, sku]);
      const previous = pending.get(key);
      if (previous && !previous.signal?.aborted) return previous.promise;
      const words = query || (/\P{ASCII}/u.test(sku) ? sku : "");
      const result = request(
        words ? "native" : "browse",
        words,
        signal,
        words ? sku : "",
      ).then((data) => data.products || data.recommended || []);
      pending.set(key, { promise: result, signal });
      result
        .finally(() => {
          if (pending.get(key)?.promise === result) pending.delete(key);
        })
        .catch(() => {});
      return result;
    };
    return {
      cartUrl: root.dataset.cartUrl,
      questions:
        root.dataset.aiEnabled === "true" &&
        root.dataset.questionsEnabled === "true",
      analytics:
        root.dataset.eventsEndpoint &&
        !window.navigator?.globalPrivacyControl &&
        window.navigator?.doNotTrack !== "1"
          ? (events) => {
              const safe = events.map(
                ({
                  eventType,
                  sessionId,
                  searchId,
                  deviceType,
                  resultCount,
                  productId,
                  latencyMs,
                  query,
                }) => ({
                  eventType,
                  sessionId,
                  searchId,
                  deviceType,
                  resultCount,
                  productId,
                  latencyMs,
                  query: ["search_results", "search_error"].includes(eventType)
                    ? query?.slice(0, 160)
                    : undefined,
                }),
              );
              return fetch(root.dataset.eventsEndpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "same-origin",
                keepalive: true,
                body: JSON.stringify({ events: safe }),
              });
            }
          : null,
      priceLabel: (label) =>
        label.replace(/\$(?=\d)/g, () => root.dataset.currencySymbol || "$"),
      browse: () => request("browse"),
      search: native,
      async refine(query, { signal, nativeQuery }) {
        const products = await native(nativeQuery, signal, query);
        if (root.dataset.aiEnabled === "true") {
          const data = await request("ai", query, signal);
          if (data.available && data.products?.length)
            return {
              results: data.products,
              understood: { mode: "semantic" },
              searchContextToken: data.contextToken,
              assistantIntro: data.contextToken
                ? "I can compare these products or narrow them down by price, availability or discounts."
                : null,
              suggestedQuestions: data.contextToken ? data.questions : [],
              assistantUnavailable: !data.contextToken,
              assistantUnavailableMessage: data.contextToken
                ? null
                : "Explore these matches or try another search.",
            };
        }
        return {
          results: products,
          understood: { mode: "predictive" },
          notice: products.length
            ? null
            : "No matching products. Try another search.",
          assistantUnavailable: true,
          assistantUnavailableMessage:
            root.dataset.aiEnabled === "true"
              ? "Showing store matches. You can keep browsing."
              : "AI assistance is not connected. You can still browse and add matching products.",
        };
      },
      followUp(question, signal) {
        return fetch(root.dataset.followUpEndpoint, {
          method: "POST",
          signal,
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...question,
            history: question.history.map(({ role, content }) => ({
              role,
              content,
            })),
          }),
        });
      },
      resultsUrl(query) {
        const url = new URL(root.dataset.searchUrl);
        url.searchParams.set("s", query);
        url.searchParams.set("post_type", "product");
        return url.href;
      },
      async cart({ publish = false } = {}) {
        // A result render can happen several times during one keystroke.
        if (publish || !cartRequest || Date.now() >= cartUntil) {
          cartUntil = Date.now() + 5000;
          cartRequest = readCart();
        }
        // A pre-add read may finish after the forced refresh. Always
        // resolve with the latest session count, including on a re-render.
        let current;
        let data;
        do {
          current = cartRequest;
          data = await current;
        } while (current !== cartRequest);
        return { ok: true, json: async () => data };
      },
      async addToCart(id) {
        const response = await fetch(root.dataset.addToCartEndpoint, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ product_id: id, quantity: "1" }),
        });
        const data = await response.json();
        if (!response.ok || data.error)
          return {
            ok: false,
            json: async () => ({
              description: "Choose product options on its product page.",
            }),
          };
        cartUntil = 0;
        if (window.jQuery)
          window
            .jQuery(document.body)
            .trigger("added_to_cart", [data.fragments, data.cart_hash]);
        else
          document.body.dispatchEvent(
            new CustomEvent("wc-blocks_added_to_cart", { bubbles: true }),
          );
        return { ok: true, json: async () => data };
      },
      publishCart(cart) {
        document
          .querySelectorAll(
            "[data-growsearch-cart-count], [data-northline-cart-count]",
          )
          .forEach((element) => {
            element.textContent = cart.item_count;
          });
        if (window.jQuery)
          window.jQuery(document.body).trigger("wc_fragment_refresh");
      },
    };
  };
})();

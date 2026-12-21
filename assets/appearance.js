(() => {
  const panel = document.querySelector("[data-gs-design]");
  if (!panel) return;
  panel.querySelectorAll("img[data-growsearch-placeholder]").forEach((image) => {
    const placeholder = image.dataset.growsearchPlaceholder;
    const usePlaceholder = () => {
      if (!placeholder || image.dataset.growsearchPlaceholderFallback) return;
      image.dataset.growsearchPlaceholderFallback = "true";
      if (image.src !== placeholder) image.src = placeholder;
    };
    image.addEventListener("error", usePlaceholder, { once: true });
    // The admin script is deferred, so an image may already have failed before
    // this listener is installed. The marker also prevents a failed placeholder
    // from recursively replacing itself.
    if (image.complete && image.naturalWidth === 0) usePlaceholder();
  });
  const preview = panel.querySelector(".gs-preview");
  const fields = new Map();
  for (const row of panel.querySelectorAll("[data-key]")) {
    const input = row.querySelector("[id]");
    fields.set(row.dataset.key, input);
    const picker = row.querySelector("[type=color]");
    if (picker) {
      picker.oninput = () => {
        input.value = picker.value;
      };
      row.querySelector("[data-clear]").onclick = () => {
        input.value = row.dataset.default;
        render();
      };
    }
  }
  const render = () => {
    const values = {};
    for (const [key, input] of fields) {
      const row = input.closest("[data-key]");
      values[key] = input.type === "checkbox" ? input.checked : input.value;
      if (input.type === "range")
        row.querySelector("output").value = input.value + " px";
      const picker = row.querySelector("[type=color]");
      if (picker)
        picker.value =
          input.validity.valid && input.value ? input.value : "#ffffff";
      if (key.endsWith("_radius"))
        row.hidden =
          fields.get(key.replace("_radius", "_shape")).value !== "custom";
      if (["search_text_size", "search_bar_border_width"].includes(key))
        row.hidden = fields.get("automatic_style").checked;
    }
    for (const el of preview.querySelectorAll("[data-copy]"))
      el.textContent = values[el.dataset.copy];
    panel.querySelector("[data-layout]").textContent =
      fields.get("placement").selectedOptions[0].text;
    preview.dataset.placement = values.placement;
    preview.dataset.cards = values.card_style;
    const radius = { theme: 12, square: 0, soft: 4, rounded: 10, pill: 999 }[
      values.corner_style
    ];
    const set = (key, value) => preview.style.setProperty("--gs-" + key, value);
    set("radius", radius + "px");
    set("ink", values.text_color);
    set("paper", values.results_area_background || values.surface_color);
    set("input", values.search_bar_background || values.surface_color);
    set("border", values.search_bar_border_color || "#d8d6df");
    set(
      "border-size",
      (values.automatic_style ? 1 : values.search_bar_border_width) + "px",
    );
    set(
      "font",
      (values.automatic_style ? 15 : values.search_text_size) * 0.85 + "px",
    );
    set("height", values.search_bar_height * 0.85 + "px");
    set(
      "width",
      Math.min(
        100,
        (100 * values.search_bar_width) / values.results_area_width,
      ) + "%",
    );
    set("button", values.button_color || values.accent_color);
    set("label", values.button_text_color || "#fff");
    set("disabled", values.sold_out_button_color || "#efedf2");
    set("muted", values.sold_out_text_color || "#696573");
    set("chip", values.pill_color || "#f3f2f6");
    set("chip-text", values.pill_text_color || values.text_color);
    set("chip-size", values.pill_text_size + "px");
    set("pad", values.pill_padding + "px");
  };
  panel.addEventListener("input", render);
  panel.querySelector("[data-defaults]").onclick = () => {
    for (const input of fields.values()) {
      const value = input.closest("[data-key]").dataset.default;
      if (input.type === "checkbox") input.checked = value === "1";
      else input.value = value;
    }
    render();
  };
  render();
})();

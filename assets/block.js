/* global wp */
(function () {
  const el = wp.element.createElement;
  const __ = wp.i18n.__;
  wp.blocks.registerBlockType("growsearch/search", {
    title: __("Growsearch", "growsearch"),
    category: "widgets",
    icon: "search",
    supports: { html: false },
    attributes: { fullPanel: { type: "boolean", default: false } },
    edit: function ({ attributes, setAttributes }) {
      return el(
        "div",
        wp.blockEditor.useBlockProps(),
        el("strong", null, __("Growsearch", "growsearch")),
        el(wp.components.ToggleControl, {
          label: __("Use the full search panel", "growsearch"),
          checked: attributes.fullPanel,
          onChange: (fullPanel) => setAttributes({ fullPanel }),
        }),
        el(
          "p",
          null,
          __(
            "Product search appears here on your store. Connect AI search under WooCommerce → Growsearch.",
            "growsearch",
          ),
        ),
      );
    },
    save: function () {
      return null;
    },
  });
})();

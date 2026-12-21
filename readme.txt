=== Growsearch by Growmerce – AI Search for WooCommerce ===
Contributors: growmerce
Tags: woocommerce, product search, search analytics, ai search, semantic search
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 7.4
Requires Plugins: woocommerce
Stable tag: 1.2.2
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

WooCommerce product search with built-in analytics. See what shoppers search for, which searches come up empty and what ends up in the cart.

== Description ==

Growsearch adds **product search and analytics** to WooCommerce. See what shoppers want, what they can’t find and which products they add to their carts.

* **Spot missed demand.** Compare popular searches with terms that return no results. If “raincoat” comes up empty, try adding it to your waterproof jacket listings.
* **Follow shopper journeys.** Trace each search through product clicks and cart additions in the search panel.
* **Make shopping faster.** Shoppers can search by name or SKU, check prices and add simple products directly from the results.

Search and analytics are free. With [optional paid AI search](https://www.growmerce.ai/growsearch/woocommerce), shoppers can describe what they need and ask follow-up questions about the results.

== Installation ==

1. Activate WooCommerce and Growsearch on each site. Network activation is not supported.
2. Add the Growsearch block or use `[growsearch]`. Choose the full panel in the block settings or use `[growsearch_storefront]` for cart buttons and optional AI questions.
3. To track full panel activity, review consent requirements and enable Search analytics under WooCommerce → Growsearch → Settings.

== Screenshots ==

1. Search by product name and add an item to the cart with free local search.
2. Review weekly searches, product clicks, cart adds and searches with no results. Sample data.
3. Describe what you need on mobile with AI search.
4. Compare top searches with terms that returned no products in Shopper demand. Sample data.
5. Ask a follow-up question about the products in the results.

== Frequently Asked Questions ==

= How do I see what shoppers search for? =

Enable analytics for the full search panel under WooCommerce → Growsearch → Settings. Open Overview for daily activity, Shopper demand for search terms and product engagement, or Journeys to follow individual sessions. Analytics are off by default. Reports cover up to 30 days and stay on your site.

= Can I use my theme’s search box? =

Yes. Turn on theme integration in WooCommerce → Growsearch → Settings. You can also link a button to `#growsearch` or add custom CSS selectors. Adjust colors, labels and layout under Appearance.

= How do I enable AI search? =

[Subscribe to Growsearch](https://www.growmerce.ai/woocommerce) and copy the service URL and store key into WooCommerce → Growsearch → Settings. Review data sharing and select Connect Growsearch to sync your public catalog. Check progress under Product index. For follow-up questions, enable Ask AI and use the full panel.

Local search keeps working if you disconnect, the service is unavailable or you use up your monthly allowance. Background sync requires Action Scheduler or WP-Cron with site traffic.

= Which external services does Growsearch use? =

Free search runs on your site. Activating the plugin sends nothing to Growsearch. Before connecting AI search, update your privacy notice to cover these services.

* **Growsearch** receives your store URL and syncs public product IDs, names, descriptions, links, image URLs, prices, currency, categories, tags, attributes, stock status, ratings and review counts. It processes shopper queries for AI search and may retain catalog records and monthly usage totals. [Terms](https://www.growmerce.ai/terms#woocommerce) · [Privacy](https://www.growmerce.ai/privacy#woocommerce)
* **OpenRouter** processes product text and featured images for search embeddings. With Ask AI enabled, Growsearch and OpenRouter process each question, up to six recent messages and relevant public product details to answer it. [Terms](https://openrouter.ai/terms) · [Privacy](https://openrouter.ai/privacy)
* **Pinecone** stores product vectors for matching searches to your catalog. [Terms](https://www.pinecone.io/legal/terms-of-service/) · [Privacy](https://www.pinecone.io/legal/privacy/)

The plugin does not send customer accounts, orders, billing records, cart contents, shopper IP addresses, cookies or browser identifiers to Growsearch. The integration does not save a search transcript. Provider terms govern operational logs.

= What stays on my site? =

The full panel uses browser storage for recent searches, tips and session state. WordPress keeps the connection key private. Growsearch stores only its SHA-256 hash. Local caches hold product IDs for one minute and a rotating keyed hash of the network address for up to one minute to limit requests.

Optional analytics are off by default. Configure consent before enabling them. WordPress stores search terms, timestamps, hashed tab and search IDs, device class, product IDs, latency, result counts and interaction types for 30 days. Follow-up messages are excluded. Cleanup requires WP-Cron. Disable analytics or delete activity in Settings.

= How do I manage or cancel my subscription? =

Each AI search or question counts toward your monthly allowance, including provider failures. Usage resets on the first of the month at 00:00 UTC. [Manage your account](https://www.growmerce.ai/woocommerce) to replace a key or stop renewal. You can also cancel automatic payments in PayPal. To change plans, stop renewal and wait for the paid term to end.

**Disconnecting, deactivating or deleting the plugin does not cancel billing.** Disconnecting stops service requests and removes the key. Deleting the plugin clears local activity, settings, scheduled jobs and caches. Contact your Growsearch operator to revoke the connection and erase remote catalog data.

== Changelog ==

= 1.2.2 =
* Choose compact or full-panel search in the block editor.
* Cache repeat analytics views and confirm settings saves with a one-time notice.
* Remove automatic storefront credit links and improve admin output escaping and analytics queries.

= 1.2.1 =
* Fix singular compact-search result copy and use the WooCommerce placeholder when storefront or admin-preview thumbnails fail.

= 1.2.0 =
* Customize storefront placement, colors, sizes, cards, labels and suggestions under WooCommerce > Growsearch > Appearance.

= 1.1.1 =
* Improved theme search detection, mobile navigation and builder support. Use a #growsearch link or configure custom selectors under Settings.

= 1.1.0 =
* Add store-local analytics, demand and journey reports, catalog status and assistant controls.

= 1.0.2 =
* Display sale prices and variation ranges once in plain-text search results.

= 1.0.1 =
* Keep exact SKU punctuation in the full search panel.
* Improve contrast with pale theme buttons and show the full answer alongside recommendations.

= 1.0.0 =
* Optional follow-up questions and live WooCommerce result filtering.
* SKU search, variable price ranges and direct subscription status.
* Merchant controls for usage, indexing failures and cloud access.

= 0.2.0 =
* Shared Growsearch product cards, prompt chips, search panel, and assistant layout.
* Optional theme search takeover and WooCommerce cart actions.
* AI follow-up answers remain unavailable.

= 0.1.0 =
* First direct-install beta for WooCommerce.

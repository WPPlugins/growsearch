<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }
if ( ! current_user_can( 'manage_woocommerce' ) ) { return; }
// Keep report and template locals scoped even when loaded by another admin screen.
( static function () {
$tabs = array( 'overview' => 'Overview', 'searches' => 'Searches', 'demand' => 'Shopper demand', 'journeys' => 'Journeys', 'index' => 'Product index', 'appearance' => 'Appearance', 'settings' => 'Settings' );
// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Allowlisted navigation only.
$tab = sanitize_key( wp_unslash( $_GET['tab'] ?? 'overview' ) );
if ( ! isset( $tabs[ $tab ] ) ) { $tab = 'overview'; }
// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only report range restricted to 1, 7 or 30 days.
$days = absint( $_GET['days'] ?? 7 );
if ( ! in_array( $days, array( 1, 7, 30 ), true ) ) { $days = 7; }
// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Bounded read-only report pagination.
$page = max( 1, min( 10000, absint( $_GET['paged'] ?? 1 ) ) );
// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only choice between two result views.
$filter = 'empty' === sanitize_key( wp_unslash( $_GET['filter'] ?? '' ) ) ? 'empty' : '';
$link = static function ( $view, $args = array() ) use ( $days ) {
	return add_query_arg( array_merge( array( 'page' => 'growsearch', 'tab' => $view, 'days' => $days ), $args ), admin_url( 'admin.php' ) );
};
$start_form = static function () {
	echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '"><input type="hidden" name="action" value="growsearch_settings">';
	wp_nonce_field( 'growsearch_settings', '_wpnonce', true, true );
};
$number = static function ( $n ) { return number_format_i18n( (int) $n ); };
$time = static function ( $date ) { return wp_date( 'M j, H:i', strtotime( $date . ' UTC' ), new DateTimeZone( 'UTC' ) ); };
$settings = self::settings();
$connected = self::connected();
$ai = $connected && $settings['ai_enabled'];
$index = get_option( 'growsearch_index_status', array() );
$sync = get_option( 'growsearch_sync', array() );
$demo = apply_filters( 'growsearch_is_demo_snapshot', false, $settings['url'] );
$tracking = (bool) get_option( 'growsearch_analytics' );
$takeover = (bool) get_option( 'growsearch_storefront_takeover' );
$notice_key = 'growsearch_notice_' . get_current_user_id();
$notice = get_transient( $notice_key );
delete_transient( $notice_key );
$analytics_tab = ! in_array( $tab, array( 'index', 'appearance', 'settings' ), true );
$report = $analytics_tab ? Growsearch_Analytics::report( $days, $page, $filter ) : array();
$counts = $report['counts'] ?? array();
$total = (int) ( $counts['searches'] ?? 0 );
$actions = $report['actions'] ?? array();
$labels = array( 'search_results' => 'Searched', 'added_to_cart' => 'Added to cart', 'product_clicked' => 'Opened product', 'follow_up_asked' => 'Asked AI', 'follow_up_results_filtered' => 'Filtered results', 'filter_removed' => 'Removed a filter', 'results_page_clicked' => 'Viewed all results', 'search_error' => 'Search error' );
$blocked = ! empty( $index['expired'] ) || ( $index && empty( $index['ai_available'] ) ) || ( ! empty( $index['limit'] ) && $index['used'] >= $index['limit'] );
$state = ! $ai ? 'Native search' : ( $blocked ? 'AI unavailable' : ( $settings['questions'] ? 'AI search + questions' : 'AI search enabled' ) );
?>
<div class="wrap gs-admin">
<header class="gs-header">
<h1><svg width="34" height="34" viewBox="0 0 48 48" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" d="M11 23a13 13 0 1 0 25-3M32 34l10 10"/><path fill="currentColor" d="m12 17 2-10c.5-3 4-4 7-2l3 2 5-4c3-2 6-1 7 3l2 10c-9 0-18 2-26 5zM5 20c9 0 24-6 36-5 3 0 3 3 0 4-12 2-25 7-34 5-3-1-4-3-2-4z"/></svg>Growsearch</h1>
<span class="gs-pill <?php echo $ai && ! $blocked ? 'gs-live' : ''; ?>"><?php echo esc_html( $state ); ?></span>
<a class="gs-btn gs-primary" href="<?php echo esc_url( home_url( '/' ) ); ?>" target="_blank" rel="noopener">Test storefront ↗</a>
</header>
<nav class="gs-tabs" aria-label="Growsearch"><?php foreach ( $tabs as $id => $label ) : ?>
<a href="<?php echo esc_url( $link( $id ) ); ?>" <?php if ( $tab === $id ) { echo 'aria-current="page"'; } ?>><?php echo esc_html( $label ); ?></a>
<?php endforeach; ?></nav>
<?php if ( is_string( $notice ) && '' !== $notice ) : ?><p class="gs-alert" role="alert"><?php echo esc_html( $notice ); ?></p>
<?php elseif ( ! empty( $notice['saved'] ) ) : ?><p class="gs-alert" role="status">Changes saved.</p><?php endif; ?>
<div class="gs-row gs-toolbar"><h2><?php echo esc_html( $tabs[ $tab ] ); ?></h2>
<?php if ( $analytics_tab ) : ?>
<div class="gs-range"><?php foreach ( array( 1 => 'Today', 7 => '7 days', 30 => '30 days' ) as $duration => $text ) : ?><a <?php if ( $days === $duration ) { echo 'aria-current="true"'; } ?> href="<?php echo esc_url( $link( $tab, array( 'days' => $duration, 'filter' => $filter ) ) ); ?>"><?php echo esc_html( $text ); ?></a><?php endforeach; ?></div>
<?php else : ?><span><?php echo esc_html( get_bloginfo( 'name' ) ); ?></span><?php endif; ?></div>
<?php if ( $analytics_tab && ! $tracking ) : ?><p class="gs-alert">Analytics is off. <a href="<?php echo esc_url( $link( 'settings' ) ); ?>">Review privacy and enable analytics</a></p><?php endif; ?>
<?php if ( 'overview' === $tab ) : ?>
<?php if ( ! $takeover || ! $connected || $blocked ) : ?><p class="gs-alert"><?php echo ! $connected ? 'Connect AI search to let shoppers ask questions and refine matches.' : ( $blocked ? 'AI needs attention. Native results remain available.' : 'Theme search integration is off.' ); ?> <a href="<?php echo esc_url( $link( $blocked ? 'index' : 'settings' ) ); ?>">Review setup →</a></p><?php endif; ?>
<div class="gs-kpis">
<?php foreach ( array(
	array( 'Searches', $total, 'searches', 'Completed searches' ),
	array( 'Product clicks', $actions['product_clicked']->total ?? 0, 'demand', 'From search results' ),
	array( 'Adds to cart', $actions['added_to_cart']->total ?? 0, 'journeys', 'From the search panel' ),
	array( 'No results', $counts['misses'] ?? 0, 'searches', $total ? number_format_i18n( 100 * $counts['misses'] / $total, 1 ) . '% of searches' : 'No searches yet' ),
) as $metric ) : ?>
<a class="gs-card" href="<?php echo esc_url( $link( $metric[2], 'No results' === $metric[0] ? array( 'filter' => 'empty' ) : array() ) ); ?>"><span><?php echo esc_html( $metric[0] ); ?> ↗</span><b><?php echo esc_html( $number( $metric[1] ) ); ?></b><small><?php echo esc_html( $metric[3] ); ?></small></a>
<?php endforeach; ?>
</div>
<div class="gs-grid"><section class="gs-card">
<div class="gs-row"><h3>Search activity</h3><small><?php echo 1 === $days ? 'Today' : 'Daily'; ?> · UTC</small></div>
<?php if ( $total ) :
	$peak = max( 1, max( array_column( $report['series'], 'total' ) ) );
	?>
<div class="gs-plot"><?php for ( $i = $days - 1; $i >= 0; $i-- ) :
	$stamp = time() - $i * DAY_IN_SECONDS;
	$point = $report['series'][ gmdate( 'Y-m-d', $stamp ) ] ?? null;
	$value = (int) ( $point->total ?? 0 );
	$misses = (int) ( $point->misses ?? 0 );
	$description = gmdate( 'M j', $stamp ) . " · $value searches · $misses without results";
	?>
<div class="gs-bar" role="img" aria-label="<?php echo esc_attr( $description ); ?>" title="<?php echo esc_attr( $description ); ?>">
<?php if ( $days <= 7 && $value ) : ?><strong><?php echo esc_html( $number( $value ) ); ?></strong><?php endif; ?>
<i style="height:<?php echo (float) ( 85 * $value / $peak ); ?>%"><u style="height:<?php echo (float) ( 100 * $misses / max( 1, $value ) ); ?>%"></u></i>
<small><?php if ( $days <= 7 || 0 === $i % 7 ) { echo esc_html( gmdate( 'M j', $stamp ) ); } ?></small></div>
<?php endfor; ?></div><div class="gs-legend"><span>With results</span><span>No results</span></div>
<?php else : ?><p class="gs-empty">No searches in this period. Try a product search in the full storefront panel.</p><?php endif; ?>
</section>
<section class="gs-card"><h3>Shopping assistant</h3>
<?php foreach ( array( 'follow_up_asked' => 'Questions asked', 'follow_up_results_filtered' => 'Filters applied', 'results_page_clicked' => 'See all results', 'search_error' => 'Search errors' ) as $event => $label ) : ?>
<div class="gs-line"><span><?php echo esc_html( $label ); ?></span><b><?php echo esc_html( $number( $actions[ $event ]->total ?? 0 ) ); ?></b></div>
<?php endforeach; ?>
<a href="<?php echo esc_url( $link( 'journeys' ) ); ?>">Explore journeys →</a></section></div>
<?php endif; ?>
<?php if ( in_array( $tab, array( 'overview', 'demand' ), true ) ) : ?>
<div class="gs-grid"><section class="gs-card"><div class="gs-row"><h3>Top searches</h3><a href="<?php echo esc_url( $link( 'searches' ) ); ?>">View searches →</a></div>
<?php $terms = array_slice( $report['terms'] ?? array(), 0, 'overview' === $tab ? 6 : 30 ); ?>
<?php if ( ! $terms ) : ?><p>Search terms will appear here.</p><?php endif; ?>
<?php foreach ( $terms as $term ) : ?><div class="gs-line gs-rank"><i style="width:<?php echo (float) ( 100 * $term->total / max( 1, $terms[0]->total ) ); ?>%"></i><span><?php echo esc_html( $term->term ); ?></span><b><?php echo esc_html( $number( $term->total ) ); ?></b></div><?php endforeach; ?>
</section><section class="gs-card"><h3>Unmet demand</h3>
<?php if ( empty( $report['gaps'] ) ) : ?><p>No searches without results in this period.</p><?php endif; ?>
<?php foreach ( array_slice( $report['gaps'] ?? array(), 0, 'overview' === $tab ? 6 : 20 ) as $gap ) : ?><div class="gs-line"><span><?php echo esc_html( $gap->term ); ?></span><b><?php echo esc_html( $number( $gap->total ) ); ?></b></div><?php endforeach; ?>
</section></div>
<?php endif; ?>
<?php if ( 'demand' === $tab ) : ?>
<section class="gs-card"><h3>Product engagement</h3><p>Top products by cart adds and clicks in the search panel.</p>
<table><thead><tr><th>Product</th><th>Clicks</th><th>Cart adds</th></tr></thead><tbody>
<?php foreach ( $report['products'] ?? array() as $product ) : ?>
<tr><td><?php echo esc_html( 'product' === get_post_type( $product->product_id ) ? get_the_title( $product->product_id ) : 'Unavailable product' ); ?></td><td><?php echo esc_html( $number( $product->clicks ) ); ?></td><td><?php echo esc_html( $number( $product->adds ) ); ?></td></tr>
<?php endforeach; ?></tbody></table>
<?php if ( empty( $report['products'] ) ) : ?><p>No product interactions yet.</p><?php endif; ?>
</section>
<?php elseif ( 'searches' === $tab ) : ?>
<section class="gs-card"><div class="gs-row"><h3><?php echo $filter ? 'No results' : 'Recent searches'; ?></h3><a href="<?php echo esc_url( $link( 'searches', array( 'filter' => $filter ? '' : 'empty' ) ) ); ?>"><?php echo $filter ? 'All searches' : 'Only no results'; ?></a></div>
<div class="gs-scroll"><table><thead><tr><th>Search term</th><th>Matches</th><th>Response</th><th>Device</th><th>Time · UTC</th></tr></thead><tbody>
<?php foreach ( array_slice( $report['latest'] ?? array(), 0, 25 ) as $row ) : ?>
<tr><td><strong><?php echo esc_html( $row->term ); ?></strong></td><td><?php echo esc_html( $number( $row->results ) ); ?></td><td><?php echo esc_html( $number( $row->latency ) ); ?> ms</td><td><?php echo esc_html( ucfirst( $row->device ) ); ?></td><td><?php echo esc_html( $time( $row->created_at ) ); ?></td></tr>
<?php endforeach; ?></tbody></table></div>
<?php if ( empty( $report['latest'] ) ) : ?><p>No searches in this view.</p><?php endif; ?>
<div class="gs-row"><?php foreach ( array( -1 => '← Previous', 1 => 'Next →' ) as $delta => $text ) :
	if ( ( $delta < 0 && 1 === $page ) || ( $delta > 0 && count( $report['latest'] ?? array() ) <= 25 ) ) { continue; } ?>
<a href="<?php echo esc_url( $link( 'searches', array( 'filter' => $filter, 'paged' => $page + $delta ) ) ); ?>"><?php echo esc_html( $text ); ?></a>
<?php endforeach; ?></div></section>
<?php elseif ( 'journeys' === $tab ) : ?>
<section class="gs-card"><h3>Recent shopping sessions</h3><p>Up to 25 sessions and 500 recent events. Times in UTC. Conversation text stays out of reports.</p>
<?php if ( empty( $report['paths'] ) ) : ?><p>No journeys recorded in this period.</p><?php endif; ?>
<?php foreach ( $report['paths'] ?? array() as $key => $rows ) : ?>
<details <?php if ( $key === array_key_first( $report['paths'] ) ) { echo 'open'; } ?>><summary><?php echo esc_html( ucfirst( $rows[0]->device ) ); ?> · <?php echo esc_html( $time( $rows[0]->created_at ) ); ?> · <?php echo esc_html( $number( count( $rows ) ) ); ?> events</summary>
<ol class="gs-timeline"><?php foreach ( array_reverse( $rows ) as $row ) : ?>
<li><small><?php echo esc_html( substr( $row->created_at, 11 ) ); ?></small> <b><?php echo esc_html( $labels[ $row->event_type ] ?? '' ); ?></b>
<?php if ( $row->term ) { echo ' “' . esc_html( $row->term ) . '”'; } ?>
<?php if ( in_array( $row->event_type, array( 'search_results', 'follow_up_results_filtered' ), true ) ) { echo ' · ' . esc_html( $number( $row->results ) ) . ' matches'; } ?>
<?php if ( $row->product_id && 'product' === get_post_type( $row->product_id ) ) { echo ' · ' . esc_html( get_the_title( $row->product_id ) ); } ?></li>
<?php endforeach; ?></ol></details>
<?php endforeach; ?></section>
<?php endif; ?>
<?php if ( 'index' === $tab || 'overview' === $tab ) : ?>
<section class="gs-card">
<div class="gs-row"><h3><?php echo $demo ? 'Demo catalog' : 'Catalog health'; ?></h3><?php if ( 'overview' === $tab ) : ?><a href="<?php echo esc_url( $link( 'index' ) ); ?>">Product index →</a><?php endif; ?></div>
<div class="gs-stats">
<span><b><?php echo esc_html( $number( wp_count_posts( 'product' )->publish ) ); ?></b>Published</span>
<span><b><?php echo esc_html( $index ? $number( max( 0, $index['total'] - $index['pending'] ) ) : '—' ); ?></b>Indexed</span>
<span><b><?php echo esc_html( $index ? $number( $index['pending'] ) : '—' ); ?></b>Pending</span>
<span><b><?php echo esc_html( $index ? $number( $index['failed'] ) : '—' ); ?></b>Failed</span>
</div>
<?php if ( ! empty( $index['limit'] ) ) : ?>
<div class="gs-row"><strong><?php echo $demo ? 'AI requests since service start' : 'AI requests · ' . esc_html( $index['period'] ) . ' UTC'; ?></strong><span><?php echo esc_html( $number( $index['used'] ) . ' of ' . $number( $index['limit'] ) . ' used' ); ?></span></div>
<progress aria-label="AI requests" max="<?php echo absint( $index['limit'] ); ?>" value="<?php echo absint( $index['used'] ); ?>"></progress>
<?php endif; ?>
<?php if ( ! $connected ) : ?><p>Native search reads the live WooCommerce catalog. <a href="<?php echo esc_url( $link( 'settings' ) ); ?>">Connect AI search</a> to index products.</p>
<?php elseif ( 'index' === $tab ) : ?>
<?php if ( $demo ) : ?><p>This private store uses a local copy of the cosmetics index. Search cards show current WooCommerce prices and stock. Rebuild the snapshot to include new products.</p>
<?php else : ?><p>Sync status · <?php echo esc_html( $sync['status'] ?? 'Not started' ); ?> · <?php echo esc_html( $number( $sync['sent'] ?? 0 ) ); ?> products sent</p><?php endif; ?>
<?php foreach ( array_filter( array( $sync['error'] ?? '', get_option( 'growsearch_catalog_error' ), ! empty( $index['expired'] ) ? 'Cloud access has ended.' : '', $blocked ? 'Check service configuration and usage. Native search is available.' : '', ! empty( $index['failed'] ) ? 'Some products failed to index. Retry the catalog sync.' : '' ) ) as $problem ) : ?><p class="gs-alert"><?php echo esc_html( $problem ); ?></p><?php endforeach; ?>
<?php if ( ! empty( $index['ends'] ) ) : ?><p>Access through <?php echo esc_html( gmdate( 'M j, Y H:i', strtotime( $index['ends'] ) ) ); ?> UTC</p><?php endif; ?>
<?php $start_form(); ?>
<button class="gs-btn gs-primary" name="growsearch_command" value="status">Refresh status and usage</button>
<?php if ( ! $demo ) : ?><button class="gs-btn" name="growsearch_command" value="sync">Sync catalog</button><?php endif; ?>
</form>
<?php endif; ?>
<?php if ( ! empty( $index['checked_at'] ) ) : ?><small>Last checked <?php echo esc_html( gmdate( 'M j, H:i', strtotime( $index['checked_at'] ) ) ); ?> UTC</small><?php endif; ?>
</section>
<?php elseif ( 'appearance' === $tab ) : ?>
<?php require GROWSEARCH_PATH . 'includes/appearance.php'; ?>
<?php elseif ( 'settings' === $tab ) : ?>
<div class="gs-grid">
<div>
<section class="gs-card"><h3>Storefront appearance</h3>
<p>Choose where search opens and customize the search bar, results, product cards, buttons and suggested searches.</p>
<a class="gs-btn" href="<?php echo esc_url( $link( 'appearance' ) ); ?>">Customize appearance →</a></section>
<section class="gs-card"><h3>Storefront search</h3>
<?php $start_form(); ?>
<label class="gs-switch"><input type="checkbox" name="growsearch_storefront_takeover" value="1" <?php checked( $takeover ); ?>>Open Growsearch from the theme’s search controls</label>
<p>To add search to a menu or page builder, link a button to <code>#growsearch</code> with this option enabled.</p>
<details><summary>Custom theme controls</summary>
<p>Optional CSS selectors for controls the theme handles differently. Leave blank for automatic detection.</p>
<label for="growsearch-trigger">Additional search buttons</label>
<input id="growsearch-trigger" type="text" name="growsearch_trigger_selector" placeholder=".catalog-button" value="<?php echo esc_attr( get_option( 'growsearch_trigger_selector', '' ) ); ?>">
<label for="growsearch-ignore">Search boxes to leave alone</label>
<input id="growsearch-ignore" type="text" name="growsearch_ignore_selector" placeholder=".store-locator" value="<?php echo esc_attr( get_option( 'growsearch_ignore_selector', '' ) ); ?>">
<p>You can also add <code>data-growsearch-trigger</code> to a button or <code>data-growsearch-ignore</code> to a form. Exclusions take priority.</p>
</details>
<button class="gs-btn" name="growsearch_command" value="display">Save storefront display</button></form>
<details><summary>Shortcodes</summary><p>With theme integration off, use <code>[growsearch_storefront]</code> for the full panel. Use <code>[growsearch]</code> for compact search.</p></details>
</section>
<section class="gs-card"><h3>AI search and filters</h3>
<?php if ( $connected ) : ?>
<?php $start_form(); ?>
<label class="gs-switch"><input type="checkbox" name="growsearch_ai_enabled" value="1" <?php checked( $settings['ai_enabled'] ); ?>>Refine matches with AI search</label>
<p>Match intent and handle misspellings. Native results remain available when AI is offline.</p>
<label class="gs-switch"><input type="checkbox" name="growsearch_questions" value="1" <?php checked( $settings['questions'] ); ?>>Ask AI and refine results in conversation</label>
<p>Requires AI search. Shoppers can compare products or narrow matches by price, stock and discounts. Questions, up to six recent messages and public product details are sent to the service and OpenRouter. Each uncached search or follow-up uses one request.</p>
<button class="gs-btn gs-primary" name="growsearch_command" value="save">Save settings</button></form>
<?php else : ?><p>Connect Growsearch to unlock semantic search and follow-up questions.</p><?php endif; ?>
</section>
</div><div>
<section class="gs-card"><h3><?php echo $connected ? 'Service connection' : 'Connect AI search'; ?></h3>
<?php if ( ! $demo ) : ?><p><a href="https://www.growmerce.ai/woocommerce" target="_blank" rel="noopener noreferrer">Manage subscription and key ↗</a></p><?php endif; ?>
<?php if ( $connected ) : ?>
<p><?php echo $demo ? 'Private demo · Local product index · Live OpenRouter responses' : esc_html( $settings['url'] ); ?></p>
<a href="<?php echo esc_url( $link( 'index' ) ); ?>">View catalog and usage →</a>
<details><summary>Disconnect service</summary><p>Stops AI requests and clears the connection key. Any PayPal subscription must be cancelled separately. Contact Growsearch for remote data removal.</p>
<?php $start_form(); ?><button class="gs-btn" name="growsearch_command" value="disconnect">Disconnect service</button></form></details>
<?php else : ?>
<p>Use the credentials issued for <strong><?php echo esc_html( untrailingslashit( home_url() ) ); ?></strong>.</p>
<?php $start_form(); ?>
<label for="growsearch-url">Service URL</label><input id="growsearch-url" name="growsearch_url" type="url" placeholder="https://" required>
<label for="growsearch-key">Connection key</label><input id="growsearch-key" name="growsearch_key" type="password" autocomplete="new-password" required>
<label class="gs-switch"><input type="checkbox" name="growsearch_consent" value="1" required>Connect this store and enable AI search</label>
<p>Growsearch receives public product details, image URLs and shopper queries. OpenRouter processes product content and queries. Pinecone stores the index. Customer and order records stay in WooCommerce.</p>
<button class="gs-btn gs-primary" name="growsearch_command" value="connect">Connect Growsearch</button></form>
<?php endif; ?></section>
<section class="gs-card"><h3>Search analytics</h3>
<?php $start_form(); ?>
<label class="gs-switch"><input type="checkbox" name="growsearch_analytics" value="1" <?php checked( $tracking ); ?>>Record search panel activity on this store</label>
<p>Save search terms, device class, anonymous tab sessions, clicks, filters and cart adds for 30 days. Questions and answers stay out of reports. Enable only after configuring any consent your store requires.</p>
<button class="gs-btn" name="growsearch_command" value="analytics">Save analytics</button></form>
<details><summary>Delete activity</summary><?php $start_form(); ?><label class="gs-switch"><input type="checkbox" name="confirm_clear" required value="1">Permanently remove all local Growsearch activity</label><button class="gs-btn" name="growsearch_command" value="clear">Delete activity</button></form></details>
</section></div></div>
<?php endif; ?>
<?php if ( $analytics_tab ) : ?><small>Full panel activity · UTC · Up to 30 days of local data</small><?php endif; ?>
</div>
<?php
} )();

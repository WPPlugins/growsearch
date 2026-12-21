<?php
if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

// Cleanup is local and performs no unexpected external requests on uninstall.
function growsearch_uninstall_site() {
	foreach ( array( 'growsearch_sync_page', 'growsearch_product_sync', 'growsearch_daily_sync' ) as $hook ) {
		wp_unschedule_hook( $hook );
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( $hook, null, 'growsearch' );
		}
	}
	foreach ( array( 'growsearch_settings', 'growsearch_sync', 'growsearch_sync_lock', 'growsearch_catalog_error', 'growsearch_index_status', 'growsearch_storefront_takeover', 'growsearch_appearance', 'growsearch_trigger_selector', 'growsearch_ignore_selector' ) as $option ) {
		delete_option( $option );
	}
	global $wpdb;
	wp_clear_scheduled_hook( 'growsearch_cleanup_events' );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.SchemaChange -- Remove only this site's plugin-owned table on uninstall.
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'growsearch_events' ) );
	wp_cache_delete( 'report', 'growsearch' );
	wp_cache_delete( 'last_changed', 'growsearch' );
	delete_transient( 'growsearch_events_pruned' );
	delete_option( 'growsearch_analytics' );
	delete_option( 'growsearch_events_version' );
	// Only this plugin's short-lived search cache and notices are removed.
	foreach ( array( '_transient_growsearch_', '_transient_timeout_growsearch_' ) as $prefix ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- One-time uninstall of dynamic, prefix-scoped transient keys. WordPress has no bulk transient API.
		$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE option_name LIKE %s', $wpdb->options, $wpdb->esc_like( $prefix ) . '%' ) );
	}
}

if ( is_multisite() ) {
	// Network activation is deliberately unsupported in this beta. Still clean
	// up sites where a merchant activated the plugin individually.
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $growsearch_blog_id ) {
		switch_to_blog( $growsearch_blog_id );
		growsearch_uninstall_site();
		restore_current_blog();
	}
} else {
	growsearch_uninstall_site();
}

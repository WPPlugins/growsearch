<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

/** First-party, opt-in events for the full panel. No customer or order joins. */
class Growsearch_Analytics {
	const TYPES = array( 'search_results', 'product_clicked', 'added_to_cart', 'follow_up_asked', 'follow_up_results_filtered', 'filter_removed', 'results_page_clicked', 'search_error' );

	public static function init() {
		add_action( 'rest_api_init', static function () {
			register_rest_route( 'growsearch/v1', '/events', array(
				'methods' => WP_REST_Server::CREATABLE,
				'permission_callback' => array( __CLASS__, 'allowed' ),
				'callback' => array( __CLASS__, 'record' ),
			) );
		} );
		add_action( 'growsearch_cleanup_events', array( __CLASS__, 'cleanup' ) );
		if ( get_option( 'growsearch_analytics' ) && ! get_option( 'growsearch_events_version' ) ) {
			self::install();
		}
	}

	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$table = $wpdb->prefix . 'growsearch_events';
		dbDelta( "CREATE TABLE $table (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			created_at datetime NOT NULL,
			journey char(32) NOT NULL,
			search_id char(32) NOT NULL,
			event_type varchar(40) NOT NULL,
			term varchar(160) NOT NULL,
			device varchar(10) NOT NULL,
			results int unsigned NOT NULL DEFAULT 0,
			product_id bigint(20) unsigned NOT NULL DEFAULT 0,
			latency int unsigned NOT NULL DEFAULT 0,
			PRIMARY KEY  (id),
			KEY occurred (created_at),
			KEY search_id (search_id),
			KEY journey (journey)
		) " . $wpdb->get_charset_collate() . ';' );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Verify the actual custom table immediately after dbDelta.
		if ( $table !== $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) ) { return false; }
		update_option( 'growsearch_events_version', 1 );
		if ( ! wp_next_scheduled( 'growsearch_cleanup_events' ) ) {
			wp_schedule_event( time() + DAY_IN_SECONDS, 'daily', 'growsearch_cleanup_events' );
		}
		return true;
	}

	public static function cleanup( $all = false ) {
		global $wpdb;
		$until = $all ? time() + 1 : time() - 30 * DAY_IN_SECONDS;
		if ( get_option( 'growsearch_events_version' ) ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Range deletion on our own events table, with report invalidation below.
			$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE created_at < %s', $wpdb->prefix . 'growsearch_events', gmdate( 'Y-m-d H:i:s', $until ) ) );
			wp_cache_delete( 'report', 'growsearch' );
			wp_cache_set_last_changed( 'growsearch' );
		}
	}

	public static function enabled() {
		return get_option( 'growsearch_analytics' ) && get_option( 'growsearch_events_version' )
			&& apply_filters( 'growsearch_allow_analytics', true );
	}

	public static function allowed( $request ) {
		if ( ! self::enabled() || ! $request->is_json_content_type() || strlen( $request->get_body() ) > 24000 ) { return false; }
		$origin = $request->get_header( 'origin' );
		$home = wp_parse_url( home_url() );
		$expected = $home['scheme'] . '://' . $home['host'] . ( isset( $home['port'] ) ? ':' . $home['port'] : '' );
		if ( $origin && $expected !== $origin ) { return false; }
		// Anonymous storefront events are untrusted. Bound writes per address
		// and keep only a rotating hash in the one-minute throttle.
		$bucket = 'growsearch_events_' . wp_hash( floor( time() / 60 ) . '|' . sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ?? '' ) ) );
		$count = (int) get_transient( $bucket );
		if ( $count >= 60 ) { return new WP_Error( 'busy', 'Too many events.', array( 'status' => 429 ) ); }
		set_transient( $bucket, $count + 1, 60 );
		return true;
	}

	public static function record( $request ) {
		global $wpdb;
		$events = $request->get_json_params()['events'] ?? null;
		if ( ! is_array( $events ) || count( $events ) > 20 ) {
			return new WP_Error( 'invalid', 'Invalid event batch.', array( 'status' => 400 ) );
		}
		$accepted = 0;
		foreach ( $events as $event ) {
			$type = $event['eventType'] ?? '';
			if ( ! in_array( $type, self::TYPES, true ) ) { continue; }
			$session = $event['sessionId'] ?? null;
			$search = $event['searchId'] ?? null;
			if ( ! is_string( $session ) || ! is_string( $search ) || ! preg_match( '/^[a-z0-9-]{8,64}$/i', $session ) || ! preg_match( '/^[a-z0-9-]{8,64}$/i', $search ) ) { continue; }
			$term = '';
			if ( in_array( $type, array( 'search_results', 'search_error' ), true ) ) {
				$term = sanitize_text_field( $event['query'] ?? '' );
				if ( ! $term ) { continue; }
				// Do not save obvious email addresses, phone numbers or links.
				if ( preg_match( '/@|https?:|(?:\d[\s()+.-]*){7}/i', $term ) ) { $term = '[redacted]'; }
			}
			$device = $event['deviceType'] ?? '';
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- WordPress has no object API for the plugin's local event records.
			$accepted += (int) $wpdb->insert( $wpdb->prefix . 'growsearch_events', array(
				'created_at' => current_time( 'mysql', true ),
				'journey'    => substr( wp_hash( 'session|' . $session ), 0, 32 ),
				'search_id'  => substr( wp_hash( $session . '|' . $search ), 0, 32 ),
				'event_type' => $type,
				'term'       => wp_html_excerpt( $term, 160, '' ),
				'device'     => in_array( $device, array( 'desktop', 'tablet', 'mobile' ), true ) ? $device : 'unknown',
				'results'    => min( 1000000, absint( $event['resultCount'] ?? 0 ) ),
				'product_id' => absint( $event['productId'] ?? 0 ),
				'latency'    => min( 120000, absint( $event['latencyMs'] ?? 0 ) ),
			) );
		}
		if ( $accepted ) {
			wp_cache_set_last_changed( 'growsearch' );
		}
		return new WP_REST_Response( array( 'accepted' => $accepted ) );
	}

	// Aggregate on the store. A quick match and its semantic refinement are
	// one search. The latest delivered count replaces the provisional count.
	public static function report( $days, $page, $filter ) {
		global $wpdb;
		if ( ! get_option( 'growsearch_events_version' ) ) { return array(); }
		if ( defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON && ! get_transient( 'growsearch_events_pruned' ) ) {
			self::cleanup();
			set_transient( 'growsearch_events_pruned', 1, DAY_IN_SECONDS );
		}
		$table = $wpdb->prefix . 'growsearch_events';
		$since = gmdate( 'Y-m-d 00:00:00', time() - ( $days - 1 ) * DAY_IN_SECONDS );
		// Bound storage to one report per site. Include the event generation so a
		// concurrent write or deletion cannot make an older snapshot current again.
		$view = array( $since, $page, $filter, wp_cache_get_last_changed( 'growsearch' ) );
		$cached = wp_cache_get( 'report', 'growsearch' );
		if ( is_array( $cached ) && $cached['view'] === $view ) {
			return $cached['data'];
		}
		// Deduplicate provisional and final results by keeping the last event per search.
		// Prepare complete statements so no query interpolates a pre-escaped SQL fragment.
		$data = array();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['counts'] = $wpdb->get_row( $wpdb->prepare(
			"SELECT COUNT(*) searches, COALESCE(SUM(results=0),0) misses, AVG(latency) latency FROM %i
			WHERE id IN (SELECT MAX(id) FROM %i WHERE created_at >= %s AND event_type='search_results' GROUP BY search_id)",
			$table, $table, $since
		), ARRAY_A );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['actions'] = $wpdb->get_results( $wpdb->prepare(
			'SELECT event_type, COUNT(*) total, COUNT(DISTINCT search_id) affected FROM %i WHERE created_at >= %s GROUP BY event_type',
			$table, $since
		), OBJECT_K );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['series'] = $wpdb->get_results( $wpdb->prepare(
			"SELECT DATE(created_at) day, COUNT(*) total, SUM(results=0) misses FROM %i
			WHERE id IN (SELECT MAX(id) FROM %i WHERE created_at >= %s AND event_type='search_results' GROUP BY search_id)
			GROUP BY DATE(created_at) ORDER BY day",
			$table, $table, $since
		), OBJECT_K );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['terms'] = $wpdb->get_results( $wpdb->prepare(
			"SELECT LOWER(term) term, COUNT(*) total, SUM(results=0) misses, AVG(results) matches FROM %i
			WHERE id IN (SELECT MAX(id) FROM %i WHERE created_at >= %s AND event_type='search_results' GROUP BY search_id)
			GROUP BY LOWER(term) ORDER BY total DESC, term LIMIT 30",
			$table, $table, $since
		) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['gaps'] = $wpdb->get_results( $wpdb->prepare(
			"SELECT LOWER(term) term, COUNT(*) total FROM %i
			WHERE id IN (SELECT MAX(id) FROM %i WHERE created_at >= %s AND event_type='search_results' GROUP BY search_id)
			AND results=0 GROUP BY LOWER(term) ORDER BY total DESC, term LIMIT 20",
			$table, $table, $since
		) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['products'] = $wpdb->get_results( $wpdb->prepare(
			"SELECT product_id, SUM(event_type='product_clicked') clicks, SUM(event_type='added_to_cart') adds FROM %i
			WHERE created_at >= %s AND product_id>0 AND event_type IN ('product_clicked','added_to_cart')
			GROUP BY product_id ORDER BY adds DESC, clicks DESC LIMIT 10",
			$table, $since
		) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$data['latest'] = $wpdb->get_results( $wpdb->prepare(
			"SELECT * FROM %i WHERE id IN (SELECT MAX(id) FROM %i WHERE created_at >= %s AND event_type='search_results' GROUP BY search_id)
			AND ( %d = 0 OR results=0 ) ORDER BY id DESC LIMIT 26 OFFSET %d",
			$table, $table, $since, (int) ( 'empty' === $filter ), ( $page - 1 ) * 25
		) );
		$data['paths'] = array();
		// Limit the report to the latest 25 journeys before applying the event cap.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Custom event table, cached as part of the complete report.
		$rows = $wpdb->get_results( $wpdb->prepare(
			'SELECT events.* FROM %i AS events
			INNER JOIN (SELECT journey FROM %i WHERE created_at >= %s GROUP BY journey ORDER BY MAX(id) DESC LIMIT 25)
			AS recent ON recent.journey = events.journey
			WHERE events.created_at >= %s ORDER BY events.id DESC LIMIT 500',
			$table, $table, $since, $since
		) );
		if ( $rows ) {
			$seen = array();
			foreach ( $rows as $row ) {
				if ( 'search_results' === $row->event_type ) {
					if ( isset( $seen[ $row->search_id ] ) ) { continue; }
					$seen[ $row->search_id ] = true;
				}
				$data['paths'][ $row->journey ][] = $row;
			}
		}
		if ( ! $wpdb->last_error && isset( $data['counts']['searches'] ) ) {
			wp_cache_set( 'report', array( 'view' => $view, 'data' => $data ), 'growsearch', MINUTE_IN_SECONDS );
		}
		return $data;
	}
}

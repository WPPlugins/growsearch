<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Growsearch_Catalog {
	const GROUP = 'growsearch';
	const BATCH_SIZE = 50;
	const MAX_RETRIES = 6;

	public static function init() {
		add_action( 'init', array( __CLASS__, 'schedule_daily' ), 20 );
		add_action( 'growsearch_sync_page', array( __CLASS__, 'sync_page' ), 10, 3 );
		add_action( 'growsearch_product_sync', array( __CLASS__, 'sync_product' ), 10, 2 );
		add_action( 'growsearch_daily_sync', array( __CLASS__, 'daily_sync' ) );
		foreach ( array( 'woocommerce_new_product', 'woocommerce_update_product', 'woocommerce_delete_product', 'woocommerce_trash_product', 'woocommerce_product_set_stock', 'woocommerce_variation_set_stock', 'woocommerce_product_set_stock_status', 'woocommerce_variation_set_stock_status', 'woocommerce_new_product_variation', 'woocommerce_update_product_variation', 'woocommerce_delete_product_variation', 'woocommerce_trash_product_variation' ) as $hook ) {
			add_action( $hook, array( __CLASS__, 'product_changed' ) );
		}
		add_action( 'before_delete_post', array( __CLASS__, 'post_deleted' ) );
		add_action( 'transition_post_status', array( __CLASS__, 'post_status_changed' ), 10, 3 );
	}

	public static function schedule( $hook, $args = array(), $delay = 1 ) {
		if ( function_exists( 'as_schedule_single_action' ) && did_action( 'init' ) ) {
			return as_schedule_single_action( time() + $delay, $hook, $args, self::GROUP );
		}
		return wp_schedule_single_event( time() + $delay, $hook, $args );
	}

	public static function schedule_daily() {
		if ( ! Growsearch_Plugin::connected() ) {
			return;
		}
		$state = get_option( 'growsearch_sync', array() );
		if ( 'paused' === ( $state['status'] ?? '' ) ) {
			self::start_sync();
		}
		if ( function_exists( 'as_has_scheduled_action' ) ) {
			if ( ! as_has_scheduled_action( 'growsearch_daily_sync', array(), self::GROUP ) ) {
				as_schedule_recurring_action( time() + DAY_IN_SECONDS, DAY_IN_SECONDS, 'growsearch_daily_sync', array(), self::GROUP );
			}
		} elseif ( ! wp_next_scheduled( 'growsearch_daily_sync' ) ) {
			wp_schedule_event( time() + DAY_IN_SECONDS, 'daily', 'growsearch_daily_sync' );
		}
	}

	public static function unschedule() {
		foreach ( array( 'growsearch_sync_page', 'growsearch_product_sync', 'growsearch_daily_sync' ) as $hook ) {
			if ( function_exists( 'as_unschedule_all_actions' ) ) {
				as_unschedule_all_actions( $hook, null, self::GROUP );
			}
			wp_unschedule_hook( $hook );
		}
		delete_option( 'growsearch_sync_lock' );
		$state = get_option( 'growsearch_sync', array() );
		if ( in_array( $state['status'] ?? '', array( 'queued', 'syncing' ), true ) ) {
			$state['status'] = 'paused';
			update_option( 'growsearch_sync', $state, false );
		}
	}

	public static function daily_sync() {
		$state = get_option( 'growsearch_sync', array() );
		if ( ! in_array( $state['status'] ?? '', array( 'queued', 'syncing' ), true ) ) {
			self::start_sync();
		}
	}

	public static function start_sync() {
		if ( ! Growsearch_Plugin::connected() ) {
			return;
		}
		$state = array( 'run_id' => wp_generate_uuid4(), 'remote_id' => '', 'cursor' => 0, 'sent' => 0, 'status' => 'queued', 'error' => '' );
		update_option( 'growsearch_sync', $state, false );
		delete_option( 'growsearch_catalog_error' );
		self::schedule( 'growsearch_sync_page', array( $state['run_id'], 0, 0 ) );
	}

	public static function product_changed( $product ) {
		if ( ! Growsearch_Plugin::connected() ) {
			return;
		}
		$product = is_object( $product ) ? $product : wc_get_product( $product );
		$id = $product ? ( $product->get_parent_id() ?: $product->get_id() ) : 0;
		if ( $id ) {
			self::schedule( 'growsearch_product_sync', array( $id, 0 ) );
		}
	}

	public static function post_deleted( $id ) {
		if ( ! Growsearch_Plugin::connected() ) {
			return;
		}
		$post = get_post( $id );
		if ( $post && in_array( $post->post_type, array( 'product', 'product_variation' ), true ) ) {
			self::schedule( 'growsearch_product_sync', array( 'product_variation' === $post->post_type ? $post->post_parent : $id, 0 ) );
		}
	}

	public static function post_status_changed( $new, $old, $post ) {
		if ( $new !== $old && in_array( $post->post_type, array( 'product', 'product_variation' ), true ) ) {
			self::product_changed( $post->ID );
		}
	}

	public static function searchable( $product ) {
		if ( ! $product || 'publish' !== $product->get_status() || $product->get_parent_id()
			|| '' !== (string) get_post_field( 'post_password', $product->get_id() )
			|| ! in_array( $product->get_catalog_visibility(), array( 'visible', 'search' ), true ) ) {
			return false;
		}
		// Woo's is_visible() uses the global is_search() context. Background
		// jobs and REST calls are not search pages, so it hides search-only
		// products there. Apply search visibility explicitly and retain the
		// standard extension filter without allowing it to expose private posts.
		if ( 'yes' === get_option( 'woocommerce_hide_out_of_stock_items' ) && ! $product->is_in_stock() ) {
			return false;
		}
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Existing WooCommerce filter used by product visibility extensions.
		return (bool) apply_filters( 'woocommerce_product_is_visible', true, $product->get_id() );
	}

	public static function document( $id ) {
		$product = wc_get_product( $id );
		// A job reads current state when it runs, rather than embedding an old
		// hook payload. This timestamp is the observation time, including deletes.
		$updated = ( new DateTimeImmutable( 'now', new DateTimeZone( 'UTC' ) ) )->format( 'Y-m-d\TH:i:s.u\Z' );
		if ( ! self::searchable( $product ) ) {
			return array( 'id' => (string) $id, 'deleted' => true, 'updatedAt' => $updated );
		}
		$min = $product->is_type( 'variable' ) ? $product->get_variation_price( 'min' ) : $product->get_price();
		$max = $product->is_type( 'variable' ) ? $product->get_variation_price( 'max' ) : $product->get_price();
		$options = array();
		foreach ( $product->get_attributes() as $attribute ) {
			if ( ! $attribute->get_visible() && ! $attribute->get_variation() ) { continue; }
			$values = $attribute->is_taxonomy() ? wc_get_product_terms( $id, $attribute->get_name(), array( 'fields' => 'names' ) ) : $attribute->get_options();
			$options[] = array( 'name' => wp_html_excerpt( wc_attribute_label( $attribute->get_name() ), 100, '' ), 'values' => is_wp_error( $values ) ? array() : self::terms( $values ) );
			if ( count( $options ) >= 30 ) {
				break;
			}
		}
		$categories = wp_get_post_terms( $id, 'product_cat', array( 'fields' => 'names' ) );
		$tags = wp_get_post_terms( $id, 'product_tag', array( 'fields' => 'names' ) );
		$image_url = wp_get_attachment_image_url( $product->get_image_id(), 'full' );
		return array(
			'id' => (string) $id, 'title' => wp_html_excerpt( $product->get_name(), 300, '' ), 'url' => get_permalink( $id ),
			'imageUrl' => $image_url && 'https' === wp_parse_url( $image_url, PHP_URL_SCHEME ) ? $image_url : '',
			'description' => wp_html_excerpt( $product->get_short_description() . ' ' . $product->get_description(), 6000, '' ),
			'productType' => $product->get_type(), 'categories' => is_wp_error( $categories ) ? array() : self::terms( $categories ),
			'tags' => is_wp_error( $tags ) ? array() : self::terms( $tags ), 'options' => $options,
			'minPrice' => (float) $min, 'maxPrice' => (float) $max, 'currency' => get_woocommerce_currency(),
			'available' => $product->is_in_stock(), 'rating' => (float) $product->get_average_rating(),
			'ratingCount' => $product->get_rating_count(), 'updatedAt' => $updated,
		);
	}

	private static function terms( $values ) {
		return array_map( static function ( $value ) {
			return wp_html_excerpt( (string) $value, 100, '' );
		}, array_slice( array_values( $values ), 0, 100 ) );
	}

	public static function send_products( $products, $sync_id = '' ) {
		$payload = array( 'products' => $products );
		if ( $sync_id ) {
			$payload['syncId'] = $sync_id;
		}
		// Leave room for the protocol envelope below the service's 2 MiB cap.
		if ( strlen( wp_json_encode( $payload ) ) > 1800000 ) {
			if ( count( $products ) < 2 ) {
				return new WP_Error( 'growsearch_document_size', __( 'A product is too large to sync. Reduce its attributes and try again.', 'growsearch' ) );
			}
			foreach ( array_chunk( $products, (int) ceil( count( $products ) / 2 ) ) as $batch ) {
				$result = self::send_products( $batch, $sync_id );
				if ( is_wp_error( $result ) ) {
					return $result;
				}
			}
			return array( 'accepted' => count( $products ) );
		}
		return Growsearch_Plugin::request( 'products', $payload );
	}

	public static function sync_product( $id, $attempt = 0 ) {
		if ( ! Growsearch_Plugin::connected() || ! $id ) {
			return;
		}
		$result = self::send_products( array( self::document( absint( $id ) ) ) );
		if ( is_wp_error( $result ) ) {
			update_option( 'growsearch_catalog_error', $result->get_error_message(), false );
			if ( $attempt < self::MAX_RETRIES ) {
				self::schedule( 'growsearch_product_sync', array( $id, $attempt + 1 ), min( HOUR_IN_SECONDS, 30 * pow( 2, $attempt ) ) );
			}
		}
	}

	public static function page_ids( $cursor ) {
		global $wpdb;
		$after_id = static function ( $where, $query ) use ( $wpdb, $cursor ) {
			return $query->get( 'growsearch_catalog_page' ) ? $where . $wpdb->prepare( " AND {$wpdb->posts}.ID > %d", $cursor ) : $where;
		};
		add_filter( 'posts_where', $after_id, 10, 2 );
		try {
			$query = new WP_Query( array(
				'post_type' => 'product', 'post_status' => 'publish', 'fields' => 'ids',
				'posts_per_page' => self::BATCH_SIZE, 'orderby' => 'ID', 'order' => 'ASC',
				'no_found_rows' => true, 'growsearch_catalog_page' => true,
			) );
			return $query->posts;
		} finally {
			remove_filter( 'posts_where', $after_id, 10 );
		}
	}

	public static function sync_page( $run_id, $cursor, $attempt = 0 ) {
		$state = get_option( 'growsearch_sync', array() );
		if ( ! Growsearch_Plugin::connected() || $run_id !== ( $state['run_id'] ?? '' ) || (int) $cursor !== (int) ( $state['cursor'] ?? 0 ) || 'complete' === ( $state['status'] ?? '' ) ) {
			return;
		}
		// The option's unique key provides an atomic lock across PHP workers.
		$lock = get_option( 'growsearch_sync_lock' );
		if ( $lock && $lock < time() - 120 ) {
			delete_option( 'growsearch_sync_lock' );
		}
		$lock = time();
		if ( ! add_option( 'growsearch_sync_lock', $lock, '', false ) ) {
			self::schedule( 'growsearch_sync_page', array( $run_id, $cursor, $attempt ), 15 );
			return;
		}
		try {
			if ( empty( $state['remote_id'] ) ) {
				$result = Growsearch_Plugin::request( 'sync-start' );
				if ( is_wp_error( $result ) ) {
					self::sync_failed( $state, $attempt, $result );
					return;
				}
				$state['remote_id'] = $result['syncId'] ?? '';
				if ( ! $state['remote_id'] ) {
					self::sync_failed( $state, $attempt, new WP_Error( 'growsearch_sync', __( 'Invalid catalog sync response.', 'growsearch' ) ) );
					return;
				}
				$state['status'] = 'syncing';
				self::save_state( $state );
			}
			$ids = self::page_ids( $cursor );
			if ( $ids ) {
				$result = self::send_products( array_map( array( __CLASS__, 'document' ), $ids ), $state['remote_id'] );
				if ( is_wp_error( $result ) ) {
					self::sync_failed( $state, $attempt, $result );
					return;
				}
				$state['sent'] += count( $ids );
				$state['cursor'] = (int) end( $ids );
				self::save_state( $state );
				self::schedule( 'growsearch_sync_page', array( $run_id, $state['cursor'], 0 ) );
			} else {
				$result = Growsearch_Plugin::request( 'sync-complete', array( 'syncId' => $state['remote_id'] ) );
				if ( is_wp_error( $result ) ) {
					self::sync_failed( $state, $attempt, $result );
					return;
				}
				$state['status'] = 'complete';
				$state['completed_at'] = gmdate( 'c' );
				$state['error'] = '';
				self::save_state( $state );
			}
		} finally {
			if ( get_option( 'growsearch_sync_lock' ) === $lock ) {
				delete_option( 'growsearch_sync_lock' );
			}
		}
	}

	private static function save_state( $state ) {
		$current = get_option( 'growsearch_sync', array() );
		if ( ( $current['run_id'] ?? '' ) === $state['run_id'] ) {
			update_option( 'growsearch_sync', $state, false );
		}
	}

	private static function sync_failed( $state, $attempt, $error ) {
		$state['error'] = $error->get_error_message();
		if ( $attempt >= self::MAX_RETRIES ) {
			$state['status'] = 'failed';
		} else {
			self::schedule( 'growsearch_sync_page', array( $state['run_id'], $state['cursor'], $attempt + 1 ), min( HOUR_IN_SECONDS, 30 * pow( 2, $attempt ) ) );
		}
		self::save_state( $state );
	}
}

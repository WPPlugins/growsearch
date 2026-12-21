<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Growsearch_Storefront {
	public static function init() {
		add_shortcode( 'growsearch', array( __CLASS__, 'render' ) );
		add_action( 'init', array( __CLASS__, 'register' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function register() {
		wp_register_script( 'growsearch-storefront', plugins_url( 'assets/search.js', GROWSEARCH_FILE ), array(), GROWSEARCH_VERSION, true );
		wp_register_style( 'growsearch-storefront', plugins_url( 'assets/search.css', GROWSEARCH_FILE ), array(), GROWSEARCH_VERSION );
		register_block_type( GROWSEARCH_PATH, array(
			'render_callback' => static function ( $attributes ) {
				return ! empty( $attributes['fullPanel'] ) ? Growsearch_Interface::render() : self::render();
			},
		) );
	}

	public static function render() {
		wp_enqueue_script( 'growsearch-storefront' );
		wp_enqueue_style( 'growsearch-storefront' );
		$id = wp_unique_id( 'growsearch-' );
		ob_start();
		?>
		<section class="growsearch" data-growsearch-ignore data-growsearch data-endpoint="<?php echo esc_url( rest_url( 'growsearch/v1/search' ) ); ?>" data-ai="<?php echo Growsearch_Plugin::connected() && Growsearch_Plugin::settings()['ai_enabled'] ? 'true' : 'false'; ?>"
			data-searching="<?php esc_attr_e( 'Searching products…', 'growsearch' ); ?>" data-count="<?php
			/* translators: %d: Number of matching products. */
			esc_attr_e( '%d products found', 'growsearch' ); ?>" data-count-singular="<?php
			/* translators: %d: Number of matching products. */
			esc_attr_e( '%d product found', 'growsearch' ); ?>" data-growsearch-placeholder="<?php echo esc_url( wc_placeholder_img_src() ); ?>" data-empty="<?php esc_attr_e( 'No products found. Try another search.', 'growsearch' ); ?>" data-error="<?php esc_attr_e( 'Live search is unavailable. Press Enter to search the store.', 'growsearch' ); ?>">
			<form class="growsearch__form" role="search" method="get" action="<?php echo esc_url( home_url( '/' ) ); ?>">
				<label for="<?php echo esc_attr( $id ); ?>"><?php esc_html_e( 'Search products', 'growsearch' ); ?></label>
				<div class="growsearch__input-row">
					<input id="<?php echo esc_attr( $id ); ?>" type="search" name="s" autocomplete="off" maxlength="300" placeholder="<?php esc_attr_e( 'What are you looking for?', 'growsearch' ); ?>" aria-controls="<?php echo esc_attr( $id ); ?>-results">
					<input type="hidden" name="post_type" value="product">
					<button type="submit"><?php esc_html_e( 'Search', 'growsearch' ); ?></button>
				</div>
			</form>
			<p class="growsearch__status" role="status" aria-live="polite" aria-atomic="true"></p>
			<ul class="growsearch__results" id="<?php echo esc_attr( $id ); ?>-results"></ul>
		</section>
		<?php
		return ob_get_clean();
	}

	public static function routes() {
		register_rest_route( 'growsearch/v1', '/search', array(
			'methods' => WP_REST_Server::READABLE, 'callback' => array( __CLASS__, 'search' ), 'permission_callback' => '__return_true',
			'args' => array(
				'query' => array( 'required' => true, 'type' => 'string', 'sanitize_callback' => 'sanitize_text_field', 'validate_callback' => static function ( $value ) {
					return is_string( $value ) && strlen( $value ) >= 2 && strlen( $value ) <= 300;
				} ),
				'mode' => array( 'type' => 'string', 'enum' => array( 'native', 'ai' ), 'default' => 'native' ),
			),
		) );
	}

	public static function search( $request ) {
		$query = trim( $request->get_param( 'query' ) );
		if ( strlen( $query ) < 2 ) {
			return new WP_Error( 'growsearch_query', __( 'Enter at least two characters.', 'growsearch' ), array( 'status' => 400 ) );
		}
		$settings = Growsearch_Plugin::settings();
		$ai = Growsearch_Plugin::connected() && $settings['ai_enabled'];
		if ( 'ai' === $request->get_param( 'mode' ) ) {
			if ( ! $ai ) {
				return self::response( array( 'available' => false, 'products' => array() ) );
			}
			// Never displace a direct product-code lookup with a semantic guess.
			if ( wc_get_product_id_by_sku( $query ) ) {
				return self::response( array( 'available' => false, 'products' => array() ) );
			}
			// Cache IDs only. Visibility and localized prices are always hydrated
			// from the current WooCommerce product before returning a result.
			$cache_key = 'growsearch_ai_' . hash( 'sha256', $settings['key'] . '\n' . $query );
			$cached = get_transient( $cache_key );
			if ( ! isset( $cached['ids'] ) ) {
				$result = Growsearch_Plugin::request( 'search', array( 'query' => $query ) );
				if ( is_wp_error( $result ) || empty( $result['available'] ) || ! isset( $result['productIds'] ) || ! is_array( $result['productIds'] ) ) {
					return self::response( array( 'available' => false, 'products' => array() ) );
				}
				$ids = array_slice( array_map( 'absint', $result['productIds'] ), 0, 12 );
				$cached = array( 'ids' => $ids, 'questions' => ! empty( $result['followUpAvailable'] ) );
				set_transient( $cache_key, $cached, MINUTE_IN_SECONDS );
			}
			return self::response( array( 'available' => true, 'products' => self::products( $cached['ids'] ), 'questions' => $cached['questions'] ) );
		}
		$visibility = wc_get_product_visibility_term_ids();
		$excluded = array( $visibility['exclude-from-search'] );
		if ( 'yes' === get_option( 'woocommerce_hide_out_of_stock_items' ) ) {
			$excluded[] = $visibility['outofstock'];
		}
		$search = new WP_Query( array(
			'post_type' => 'product', 'post_status' => 'publish', 'has_password' => false,
			's' => $query, 'fields' => 'ids', 'posts_per_page' => 24, 'no_found_rows' => true,
			'tax_query' => array( array( 'taxonomy' => 'product_visibility', 'field' => 'term_taxonomy_id', 'terms' => $excluded, 'operator' => 'NOT IN' ) ),
		) );
		$ids = $search->posts;
		$sku = $request->get_param( 'sku' );
		$sku_id = wc_get_product_id_by_sku( is_string( $sku ) && '' !== $sku ? $sku : $query );
		if ( $sku_id ) {
			$sku_product = wc_get_product( $sku_id );
			if ( $sku_product && 'publish' === $sku_product->get_status() ) {
				array_unshift( $ids, $sku_product->get_parent_id() ?: $sku_id );
			}
		}
		return self::response( array( 'available' => true, 'aiEnabled' => $ai, 'products' => array_slice( self::products( array_unique( $ids ) ), 0, 12 ) ) );
	}

	private static function response( $data ) {
		$response = new WP_REST_Response( $data );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	public static function price_text( $html ) {
		// WooCommerce appends an accessible duplicate after each visual price.
		// In plain text the original amounts are already read by screen readers.
		$html = preg_replace( '#<span class="screen-reader-text">[^<]*</span>#', '', $html );
		return html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES, 'UTF-8' );
	}

	public static function products( $ids ) {
		$results = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( absint( $id ) );
			if ( ! Growsearch_Catalog::searchable( $product ) ) {
				continue;
			}
			$results[] = array(
				'id' => (string) $product->get_id(), 'title' => html_entity_decode( $product->get_name(), ENT_QUOTES, 'UTF-8' ),
				'url' => get_permalink( $product->get_id() ),
				'imageUrl' => wp_get_attachment_image_url( $product->get_image_id(), 'woocommerce_thumbnail' ) ?: '',
				'price' => self::price_text( $product->get_price_html() ),
			);
		}
		return $results;
	}
}

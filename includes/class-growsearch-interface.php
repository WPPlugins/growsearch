<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

/** WooCommerce data and markup for the shared Growsearch storefront. */
class Growsearch_Interface {
	public static function init() {
		add_shortcode( 'growsearch_storefront', array( __CLASS__, 'render' ) );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'register' ) );
		add_action( 'wp_footer', static function () {
			if ( get_option( 'growsearch_storefront_takeover', false ) ) {
				self::output( array( 'takeover' => true ) );
			}
		}, 5 );
		// Cookie-authenticated WordPress REST requests without a REST nonce
		// become anonymous. WC AJAX keeps the same shopper session as add_to_cart,
		// including for signed-in shoppers and on cached storefront pages.
		add_action( 'wc_ajax_growsearch_cart', static function () {
			nocache_headers();
			wp_send_json( array( 'item_count' => WC()->cart->get_cart_contents_count() ) );
		} );
		add_action( 'rest_api_init', static function () {
			register_rest_route( 'growsearch/v1', '/interface', array(
				'methods' => WP_REST_Server::READABLE, 'callback' => array( __CLASS__, 'request' ), 'permission_callback' => '__return_true',
				'args' => array(
					'mode' => array( 'type' => 'string', 'enum' => array( 'browse', 'native', 'ai', 'cart' ), 'default' => 'browse' ),
					'sku' => array( 'type' => 'string', 'sanitize_callback' => 'sanitize_text_field', 'validate_callback' => static function ( $value ) { return is_string( $value ) && strlen( $value ) <= 300; } ),
					'query' => array( 'type' => 'string', 'sanitize_callback' => 'sanitize_text_field', 'validate_callback' => static function ( $value ) { return is_string( $value ) && strlen( $value ) <= 300; } ),
				),
			) );
		} );
	}

	public static function register() {
		$base = plugins_url( 'assets/shared/', GROWSEARCH_FILE );
		foreach ( array( 'smart-search', 'smart-search-conversation', 'smart-search-takeover', 'smart-search-theme-sync' ) as $name ) {
			wp_register_style( 'growsearch-' . $name, $base . $name . '.css', array(), GROWSEARCH_VERSION );
		}
		wp_register_script( 'growsearch-woocommerce-adapter', plugins_url( 'assets/woocommerce-adapter.js', GROWSEARCH_FILE ), array(), GROWSEARCH_VERSION, true );
		wp_register_script( 'growsearch-shared-core', $base . 'smart-search.js', array( 'growsearch-woocommerce-adapter' ), GROWSEARCH_VERSION, true );
		wp_register_script( 'growsearch-woocommerce-image-fallback', plugins_url( 'assets/woocommerce-image-fallback.js', GROWSEARCH_FILE ), array( 'growsearch-shared-core' ), GROWSEARCH_VERSION, true );
		wp_register_script( 'growsearch-theme-sync', $base . 'smart-search-theme-sync.js', array( 'growsearch-shared-core' ), GROWSEARCH_VERSION, true );
		wp_register_script( 'growsearch-takeover', $base . 'smart-search-takeover.js', array( 'growsearch-shared-core', 'growsearch-theme-sync' ), GROWSEARCH_VERSION, true );
		// Footer takeover must enqueue styles before WordPress prints the head.
		if ( get_option( 'growsearch_storefront_takeover', false ) ) { self::enqueue( true ); }
		elseif ( is_singular() && has_shortcode( get_post()->post_content ?? '', 'growsearch_storefront' ) ) { self::enqueue( false ); }
	}

	private static function enqueue( $takeover ) {
		foreach ( array( 'smart-search', 'smart-search-conversation', 'smart-search-theme-sync' ) as $name ) { wp_enqueue_style( 'growsearch-' . $name ); }
		wp_enqueue_script( 'growsearch-theme-sync' );
		wp_enqueue_script( 'growsearch-woocommerce-image-fallback' );
		if ( $takeover ) { wp_enqueue_style( 'growsearch-smart-search-takeover' ); wp_enqueue_script( 'growsearch-takeover' ); }
	}

	public static function render( $attributes = array() ) {
		ob_start();
		self::output( $attributes );
		return ob_get_clean();
	}

	private static function output( $attributes ) {
		$takeover = ! empty( $attributes['takeover'] );
		self::enqueue( $takeover );
		$appearance = Growsearch_Appearance::settings();
		$styles = $takeover ? Growsearch_Appearance::styles( $appearance ) : array();
		$id = wp_unique_id( 'growsearch-interface-' );
		$settings = Growsearch_Plugin::settings();
		?>
		<div id="<?php echo esc_attr( $id ); ?>" class="smart-search<?php echo $takeover ? ' smart-search--takeover' : ''; ?>" data-smart-search
			<?php if ( $takeover ) : ?>data-smart-search-takeover style="<?php echo esc_attr( $styles['root'] ); ?>" data-smart-search-field-id="<?php echo esc_attr( $id ); ?>-field" data-smart-search-results-id="<?php echo esc_attr( $id ); ?>-results" data-native-trigger-selector="<?php echo esc_attr( get_option( 'growsearch_trigger_selector', '' ) ); ?>" data-native-ignore-selector="<?php echo esc_attr( get_option( 'growsearch_ignore_selector', '' ) ); ?>"<?php endif; ?>
			<?php if ( Growsearch_Analytics::enabled() ) : ?>data-events-endpoint="<?php echo esc_url( rest_url( 'growsearch/v1/events' ) ); ?>"<?php endif; ?>
			data-questions-enabled="<?php echo Growsearch_Plugin::connected() && $settings['ai_enabled'] && $settings['questions'] ? 'true' : 'false'; ?>"
			data-platform="woocommerce" data-cart-endpoint="<?php echo esc_url( WC_AJAX::get_endpoint( 'growsearch_cart' ) ); ?>" data-cart-url="<?php echo esc_url( wc_get_cart_url() ); ?>" data-currency-symbol="<?php echo esc_attr( html_entity_decode( get_woocommerce_currency_symbol(), ENT_QUOTES, 'UTF-8' ) ); ?>" data-follow-up-endpoint="<?php echo esc_url( rest_url( 'growsearch/v1/follow-up' ) ); ?>" data-search-query-parameter="s" data-interface-endpoint="<?php echo esc_url( rest_url( 'growsearch/v1/interface' ) ); ?>" data-add-to-cart-endpoint="<?php echo esc_url( WC_AJAX::get_endpoint( 'add_to_cart' ) ); ?>"
			data-proxy-url="<?php echo esc_url( rest_url( 'growsearch/v1/interface' ) ); ?>" data-search-url="<?php echo esc_url( home_url( '/' ) ); ?>" data-currency="<?php echo esc_attr( get_woocommerce_currency() ); ?>"
			data-ai-enabled="<?php echo Growsearch_Plugin::connected() && $settings['ai_enabled'] ? 'true' : 'false'; ?>"
			<?php Growsearch_Appearance::attributes( $appearance, $takeover ); ?>>
			<?php if ( $takeover ) : ?><div class="smart-search__takeover-backdrop" data-smart-search-takeover-backdrop hidden></div><?php endif; ?>
			<div id="<?php echo esc_attr( $id ); ?>-field" class="smart-search__field<?php echo $takeover ? ' smart-search__field--takeover' : ''; ?>" <?php if ( $takeover ) : ?>style="<?php echo esc_attr( $styles['field'] ); ?>" role="dialog" aria-modal="true" aria-label="Search products" aria-owns="<?php echo esc_attr( $id ); ?>-results" hidden<?php endif; ?>>
				<span class="smart-search__icon smart-search__icon--ai" aria-hidden="true">✦</span>
				<input type="text" role="searchbox" class="smart-search__input" placeholder="<?php echo esc_attr( $appearance['placeholder'] ); ?>" autocomplete="off" enterkeyhint="search" maxlength="300" aria-label="<?php echo esc_attr( $appearance['placeholder'] ); ?>" aria-expanded="false" aria-controls="<?php echo esc_attr( $id ); ?>-results" data-smart-search-input>
				<?php if ( $takeover ) : ?><button type="button" class="smart-search__takeover-close" aria-label="<?php esc_attr_e( 'Close search', 'growsearch' ); ?>" data-smart-search-takeover-close><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"></path></svg></button><?php endif; ?>
			</div>
			<div id="<?php echo esc_attr( $id ); ?>-results" class="smart-search__results<?php echo $takeover ? ' smart-search__results--takeover' : ''; ?>" data-smart-search-results data-growsearch-placeholder="<?php echo esc_url( wc_placeholder_img_src() ); ?>" <?php if ( $takeover ) : ?>style="<?php echo esc_attr( $styles['panel'] ); ?>" data-card-style="<?php echo esc_attr( $appearance['card_style'] ); ?>"<?php endif; ?> aria-live="polite" hidden></div>
		</div>
		<?php
	}

	public static function products( $ids, $browse = false ) {
		$result = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! Growsearch_Catalog::searchable( $product ) || ( $browse && 'search' === $product->get_catalog_visibility() ) ) { continue; }
			$variable = $product->is_type( 'variable' );
			$amount = $variable ? $product->get_variation_price( 'min', true ) : wc_get_price_to_display( $product );
			$priced = '' !== $product->get_price() && '' !== $amount;
			$regular = $variable || ! $priced || ! $product->is_on_sale() ? 0 : wc_get_price_to_display( $product, array( 'price' => $product->get_regular_price() ) );
			$display = $priced ? wc_price( $amount ) : '';
			if ( $variable && $priced && $amount < $product->get_variation_price( 'max', true ) ) {
				$display = wc_format_price_range( $amount, $product->get_variation_price( 'max', true ) );
			}
			$image = wp_get_attachment_image_url( $product->get_image_id(), 'woocommerce_thumbnail' );
			$result[] = array(
				'id' => (string) $id, 'handle' => $product->get_slug(), 'title' => html_entity_decode( $product->get_name(), ENT_QUOTES, 'UTF-8' ), 'subtitle' => html_entity_decode( wp_strip_all_tags( wc_get_product_category_list( $id ) ), ENT_QUOTES, 'UTF-8' ), 'url' => get_permalink( $id ),
				'image' => $image ? array( 'url' => $image, 'alt' => html_entity_decode( $product->get_name(), ENT_QUOTES, 'UTF-8' ) ) : null,
				'price' => $priced ? array( 'amount' => (string) $amount, 'currencyCode' => get_woocommerce_currency(), 'display' => Growsearch_Storefront::price_text( $display ) ) : null,
				'rating' => $product->get_rating_count() ? (float) $product->get_average_rating() : null, 'ratingCount' => $product->get_rating_count(),
				'discountPercent' => $regular > $amount ? round( 100 * ( 1 - $amount / $regular ) ) : null,
				'compareAtPrice' => $regular > $amount ? array( 'amount' => (string) $regular, 'currencyCode' => get_woocommerce_currency(), 'display' => html_entity_decode( wp_strip_all_tags( wc_price( $regular ) ), ENT_QUOTES, 'UTF-8' ) ) : null,
				'onSale' => $product->is_on_sale(), 'available' => $product->is_in_stock(),
				// Variable products keep their native option-selection page.
				'variantId' => $product->is_type( 'simple' ) && $product->is_purchasable() ? (string) $id : null,
			);
			if ( $browse && count( $result ) >= 6 ) { break; }
		}
		return $result;
	}

	public static function request( $request ) {
		$mode = $request->get_param( 'mode' );
		if ( 'cart' === $mode ) {
			if ( ! WC()->cart ) { wc_load_cart(); }
			return self::response( array( 'item_count' => WC()->cart->get_cart_contents_count() ) );
		}
		if ( 'browse' === $mode ) {
			$ids = wc_get_products( array( 'status' => 'publish', 'limit' => 24, 'return' => 'ids', 'orderby' => 'date', 'order' => 'DESC' ) );
			$recommended = self::products( $ids, true );
			return self::response( array( 'recommended' => $recommended, 'examples' => array_slice( array_column( $recommended, 'title' ), 0, 3 ), 'collections' => array() ) );
		}
		$search = new WP_REST_Request( 'GET', '/growsearch/v1/search' );
		$search->set_param( 'query', $request->get_param( 'query' ) ?? '' );
		$search->set_param( 'sku', $request->get_param( 'sku' ) ?? $request->get_param( 'query' ) );
		$search->set_param( 'mode', 'ai' === $mode ? 'ai' : 'native' );
		$result = Growsearch_Storefront::search( $search );
		if ( is_wp_error( $result ) ) { return $result; }
		$data = $result->get_data();
		$ids = array_column( $data['products'] ?? array(), 'id' );
		$products = self::products( $ids );
		$context = ! empty( $data['questions'] ) ? Growsearch_Questions::context( $search->get_param( 'query' ), $products ) : array();
		return self::response( array_merge( array( 'available' => ! empty( $data['available'] ), 'products' => $products ), $context ) );
	}

	private static function response( $data ) {
		$response = new WP_REST_Response( $data );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}
}

<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

/** Only the store can issue a context or turn its IDs into public product facts. */
class Growsearch_Questions {
	public static function routes() {
		register_rest_route( 'growsearch/v1', '/follow-up', array(
			'methods' => WP_REST_Server::CREATABLE, 'callback' => array( __CLASS__, 'ask' ),
			'permission_callback' => '__return_true',
		) );
	}

	private static function enabled() {
		$settings = Growsearch_Plugin::settings();
		return Growsearch_Plugin::connected() && $settings['ai_enabled'] && ! empty( $settings['questions'] );
	}

	private static function sign( $payload ) {
		return hash_hmac( 'sha256', $payload, wp_salt( 'auth' ) . Growsearch_Plugin::settings()['key'] );
	}

	public static function context( $query, $products ) {
		if ( ! self::enabled() || ! $products ) { return array(); }
		$payload = base64_encode( wp_json_encode( array(
			'query' => $query, 'ids' => array_column( $products, 'id' ), 'expires' => time() + 30 * MINUTE_IN_SECONDS,
		) ) );
		$questions = array( __( 'Which option best matches my search?', 'growsearch' ) );
		if ( count( $products ) > 1 ) {
			$stock = count( array_filter( array_column( $products, 'available' ) ) );
			if ( $stock && $stock < count( $products ) ) {
				$questions[] = __( 'Only show products in stock', 'growsearch' );
			}
			if ( array_filter( array_column( $products, 'onSale' ) ) ) {
				$questions[] = __( 'Only show discounted products', 'growsearch' );
			}
			$questions[] = __( 'Show the lowest-priced options', 'growsearch' );
			$questions[] = __( 'How are the top two products different?', 'growsearch' );
		} else {
			$questions[] = __( 'What stands out about this product?', 'growsearch' );
		}
		return array( 'contextToken' => $payload . '.' . self::sign( $payload ), 'questions' => $questions );
	}

	private static function error( $message, $status ) {
		$response = new WP_REST_Response( array( 'error' => $message ), $status );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	public static function ask( $request ) {
		$expired = __( 'Please search again to ask about current products.', 'growsearch' );
		if ( ! self::enabled() || strlen( $request->get_body() ) > 32768 ) { return self::error( $expired, 403 ); }
		$body = $request->get_json_params();
		$token = $body['contextToken'] ?? null;
		$parts = is_string( $token ) ? explode( '.', $token ) : array();
		if ( 2 !== count( $parts ) || ! hash_equals( self::sign( $parts[0] ), $parts[1] ) ) { return self::error( $expired, 403 ); }
		$context = json_decode( base64_decode( $parts[0], true ), true );
		if ( empty( $context['ids'] ) || $context['expires'] <= time() ) { return self::error( $expired, 403 ); }
		$message = sanitize_text_field( $body['message'] ?? '' );
		if ( '' === $message || strlen( $message ) > 2000 ) { return self::error( __( 'Enter a short product question.', 'growsearch' ), 400 ); }
		$products = Growsearch_Interface::products( $context['ids'] );
		if ( ! $products ) { return self::error( $expired, 409 ); }
		$ids = array_column( $products, 'id' );
		$facts = array();
		foreach ( $products as $item ) {
			$product = wc_get_product( $item['id'] );
			$fact = array_intersect_key( $item, array_flip( array( 'id', 'title', 'price', 'compareAtPrice', 'available', 'onSale', 'discountPercent', 'rating', 'ratingCount' ) ) );
			$fact['productType'] = $product->get_type();
			$fact['description'] = wp_html_excerpt( $product->get_short_description() . ' ' . $product->get_description(), 1600, '' );
			$facts[] = $fact;
		}
		$history = array();
		foreach ( array_slice( (array) ( $body['history'] ?? array() ), -6 ) as $entry ) {
			if ( in_array( $entry['role'] ?? '', array( 'buyer', 'assistant' ), true ) && is_string( $entry['content'] ?? null ) ) {
				$history[] = array( 'role' => $entry['role'], 'content' => wp_html_excerpt( $entry['content'], 1000, '' ) );
			}
		}
		$active = $body['activeProductIds'] ?? null;
		$action = $body['activeResultAction'] ?? null;
		$result = Growsearch_Plugin::request( 'follow-up', array(
			'query' => $context['query'], 'message' => $message, 'products' => $facts, 'history' => $history,
			'activeProductIds' => is_array( $active ) ? array_values( array_intersect( $ids, array_filter( $active, 'is_string' ) ) ) : null,
			'activeResultAction' => is_array( $action ) ? self::filter_action( $action, $ids ) : null,
		) );
		if ( is_wp_error( $result ) ) {
			return self::error( __( 'Answers are temporarily unavailable. You can keep browsing these products.', 'growsearch' ), 503 );
		}
		if ( ! empty( $result['resultUpdate']['applied'] ) ) {
			$update = &$result['resultUpdate'];
			$symbol = html_entity_decode( get_woocommerce_currency_symbol(), ENT_QUOTES, 'UTF-8' );
			if ( '$' !== $symbol && isset( $update['label'] ) ) {
				$label = $update['label'];
				$update['label'] = str_replace( '$', $symbol, $label );
				if ( ! empty( $result['answer'] ) ) {
					$result['answer'] = str_ireplace( $label, $update['label'], $result['answer'] );
				}
			}
			$matched = array_intersect( array_filter( (array) ( $update['matchedProductIds'] ?? array() ), 'is_string' ), $ids );
			$update['products'] = Growsearch_Interface::products( array_unique( $matched ) );
			$update['matchedProductIds'] = array_column( $update['products'], 'id' );
		}
		// The card can reduce a full answer to a short reason and omit facts
		// such as the price. Keep the answer visible alongside the picks.
		if ( ! empty( $result['presentation']['recommendations'] ) && ! empty( $result['answer'] ) ) {
			$result['presentation']['detail'] = $result['answer'];
		}
		$response = new WP_REST_Response( $result );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	private static function filter_action( $action, $ids ) {
		$filters = array_intersect_key( (array) ( $action['filters'] ?? array() ), array_flip( array( 'min_price', 'max_price', 'exact_price', 'availability', 'discounted', 'minimum_rating' ) ) );
		return array(
			'type' => 'filter_results',
			'filters' => array_filter( $filters, 'is_scalar' ),
			'sort' => sanitize_key( $action['sort'] ?? '' ),
			'include_product_ids' => array_values( array_intersect( $ids, array_filter( (array) ( $action['include_product_ids'] ?? array() ), 'is_string' ) ) ),
		);
	}
}

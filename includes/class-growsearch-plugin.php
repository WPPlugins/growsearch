<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Growsearch_Plugin {
	public static function init() {
		add_filter( 'plugin_action_links_' . plugin_basename( GROWSEARCH_FILE ), static function ( $links ) {
			if ( current_user_can( 'manage_woocommerce' ) ) {
				array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=growsearch' ) ) . '">' . esc_html__( 'Settings', 'growsearch' ) . '</a>' );
			}
			return $links;
		} );
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_post_growsearch_settings', array( __CLASS__, 'save' ) );
	}

	public static function settings() {
		return wp_parse_args( get_option( 'growsearch_settings', array() ), array(
			'url' => '', 'key' => '', 'store_id' => '', 'consent' => false, 'ai_enabled' => false, 'questions' => false,
		) );
	}

	public static function connected() {
		$settings = self::settings();
		return ! empty( $settings['consent'] ) && ! empty( $settings['store_id'] ) && ! empty( $settings['key'] ) && ! empty( $settings['url'] );
	}

	// Best-effort per-address burst control. The service enforces the hard
	// monthly cap atomically. Never send a shopper address to the service.
	private static function allow_request() {
		$minute = (int) floor( time() / MINUTE_IN_SECONDS );
		$bucket = 'growsearch_rate_' . wp_hash( $minute . '|' . sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ?? '' ) ) );
		$count = (int) get_transient( $bucket );
		if ( $count >= 30 ) { return false; }
		set_transient( $bucket, $count + 1, MINUTE_IN_SECONDS );
		return true;
	}

	public static function request( $operation, $payload = array(), $settings = null ) {
		$settings = null === $settings ? self::settings() : $settings;
		if ( empty( $settings['consent'] ) || empty( $settings['key'] ) || empty( $settings['url'] ) ) {
			return new WP_Error( 'growsearch_not_connected', __( 'Connect Growsearch before using the cloud service.', 'growsearch' ) );
		}
		if ( in_array( $operation, array( 'search', 'follow-up' ), true ) && ! self::allow_request() ) {
			return new WP_Error( 'growsearch_busy', __( 'Please wait a moment and try again.', 'growsearch' ) );
		}
		$response = wp_safe_remote_post( $settings['url'] . '/api/woocommerce/' . rawurlencode( $operation ), array(
			'timeout' => 'search' === $operation ? 7 : 20,
			'redirection' => 0,
			'headers' => array( 'Authorization' => 'Bearer ' . $settings['key'], 'Content-Type' => 'application/json' ),
			'body' => wp_json_encode( array_merge( $payload, array(
				'protocolVersion' => 1, 'siteUrl' => untrailingslashit( home_url( '/' ) ),
			) ) ),
		) );
		if ( is_wp_error( $response ) ) {
			return new WP_Error( 'growsearch_network', __( 'The Growsearch service could not be reached. Check the service URL and try again.', 'growsearch' ) );
		}
		$body = json_decode( wp_remote_retrieve_body( $response ), true );
		$status = wp_remote_retrieve_response_code( $response );
		if ( $status < 200 || $status >= 300 || ! is_array( $body ) ) {
			$messages = array(
				401 => __( 'Check the connection key supplied for this store.', 'growsearch' ),
				402 => __( 'Cloud access has ended. Check your Growsearch subscription. Native search stays available.', 'growsearch' ),
				403 => __( 'Check that the connection key matches this exact store URL.', 'growsearch' ),
				426 => __( 'Update the Growsearch plugin to reconnect.', 'growsearch' ),
			);
			return new WP_Error( 'growsearch_service', $messages[ $status ] ?? __( 'Growsearch could not complete the request. Check your connection and service availability.', 'growsearch' ), array( 'status' => $status ) );
		}
		return $body;
	}

	public static function menu() {
		$page = add_submenu_page( 'woocommerce', __( 'Growsearch', 'growsearch' ), __( 'Growsearch', 'growsearch' ), 'manage_woocommerce', 'growsearch', array( __CLASS__, 'page' ) );
		add_action( 'admin_enqueue_scripts', static function ( $hook ) use ( $page ) {
			if ( $page === $hook ) {
				wp_enqueue_style( 'growsearch-admin', plugins_url( 'assets/admin.css', GROWSEARCH_FILE ), array(), GROWSEARCH_VERSION );
			}
		} );
	}

	public static function save() {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			wp_die( esc_html__( 'You cannot manage Growsearch settings.', 'growsearch' ), 403 );
		}
		check_admin_referer( 'growsearch_settings' );
		$command = isset( $_POST['growsearch_command'] ) ? sanitize_key( wp_unslash( $_POST['growsearch_command'] ) ) : '';
		$settings = self::settings();
		$error = '';
		if ( 'appearance' === $command ) {
			$values = map_deep( wp_unslash( $_POST['appearance'] ?? array() ), 'sanitize_text_field' );
			if ( is_array( $values ) ) {
				update_option( 'growsearch_appearance', Growsearch_Appearance::sanitize( $values ), false );
			}
		} elseif ( 'analytics' === $command ) {
			$enabled = ! empty( $_POST['growsearch_analytics'] );
			if ( $enabled && ! Growsearch_Analytics::install() ) {
				$error = 'Could not create the search activity table.';
			} else {
				update_option( 'growsearch_analytics', $enabled, false );
			}
		} elseif ( 'clear' === $command && ! empty( $_POST['confirm_clear'] ) ) {
			Growsearch_Analytics::cleanup( true );
		} elseif ( 'disconnect' === $command ) {
			$result = self::connected() ? self::request( 'disconnect' ) : array();
			// Always stop local requests, even when the remote service is down.
			Growsearch_Catalog::unschedule();
			delete_option( 'growsearch_settings' );
			delete_option( 'growsearch_sync' );
			delete_option( 'growsearch_catalog_error' );
			delete_option( 'growsearch_index_status' );
			if ( is_wp_error( $result ) ) {
				$error = __( 'Disconnected locally. The service was unreachable; ask your Growsearch operator to revoke the key if you want remote data removed.', 'growsearch' );
			}
		} elseif ( 'display' === $command ) {
			update_option( 'growsearch_storefront_takeover', ! empty( $_POST['growsearch_storefront_takeover'] ), false );
			foreach ( array( 'growsearch_trigger_selector', 'growsearch_ignore_selector' ) as $option ) {
				if ( isset( $_POST[ $option ] ) && is_string( $_POST[ $option ] ) ) {
					update_option( $option, sanitize_text_field( wp_unslash( $_POST[ $option ] ) ), false );
				}
			}
		} elseif ( 'connect' === $command ) {
			$url = isset( $_POST['growsearch_url'] ) ? untrailingslashit( esc_url_raw( wp_unslash( $_POST['growsearch_url'] ) ) ) : '';
			$key = isset( $_POST['growsearch_key'] ) ? trim( sanitize_text_field( wp_unslash( $_POST['growsearch_key'] ) ) ) : '';
			$parts = wp_parse_url( $url );
			if ( empty( $_POST['growsearch_consent'] ) || ! $parts || 'https' !== ( $parts['scheme'] ?? '' ) || isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['query'] ) || isset( $parts['fragment'] ) || ! preg_match( '/^gswoo_[a-f0-9]{64}$/', $key ) ) {
				$error = __( 'Enter an HTTPS service URL, a valid connection key, and agree to connect the service.', 'growsearch' );
			} elseif ( self::connected() ) {
				$error = __( 'Disconnect the current service before changing its connection.', 'growsearch' );
			} else {
				$settings = array( 'url' => $url, 'key' => $key, 'consent' => true, 'ai_enabled' => true, 'store_id' => '' );
				$result = self::request( 'connect', array(), $settings );
				if ( is_wp_error( $result ) || empty( $result['storeId'] ) || 1 !== ( $result['protocolVersion'] ?? null ) ) {
					$error = is_wp_error( $result ) ? $result->get_error_message() : __( 'The service returned an invalid connection.', 'growsearch' );
				} else {
					$settings['store_id'] = sanitize_text_field( $result['storeId'] );
					update_option( 'growsearch_settings', $settings, false );
					Growsearch_Catalog::start_sync();
				}
			}
		} elseif ( self::connected() && 'sync' === $command ) {
			Growsearch_Catalog::start_sync();
		} elseif ( self::connected() && 'save' === $command ) {
			$settings['ai_enabled'] = ! empty( $_POST['growsearch_ai_enabled'] );
			$settings['questions'] = ! empty( $_POST['growsearch_questions'] );
			update_option( 'growsearch_settings', $settings, false );
		} elseif ( self::connected() && 'status' === $command ) {
			$result = self::request( 'status' );
			if ( is_wp_error( $result ) ) {
				$error = $result->get_error_message();
			} else {
				update_option( 'growsearch_index_status', array(
					'total' => absint( $result['total'] ?? 0 ), 'pending' => absint( $result['pending'] ?? 0 ),
					'failed' => absint( $result['failed'] ?? 0 ), 'expired' => ! empty( $result['expired'] ),
					'ends' => sanitize_text_field( $result['accessEndsAt'] ?? '' ),
					'period' => sanitize_text_field( $result['period'] ?? '' ),
					'used' => absint( $result['used'] ?? 0 ), 'limit' => absint( $result['limit'] ?? 0 ),
					'ai_available' => ! empty( $result['aiAvailable'] ), 'checked_at' => gmdate( 'c' ),
				), false );
			}
		}
		// Show the result once to the merchant who submitted the verified form.
		set_transient( 'growsearch_notice_' . get_current_user_id(), $error ? $error : array( 'saved' => true ), MINUTE_IN_SECONDS );
		$tab = in_array( $command, array( 'sync', 'status' ), true ) ? 'index' : 'settings';
		if ( 'appearance' === $command ) { $tab = 'appearance'; }
		wp_safe_redirect( admin_url( 'admin.php?page=growsearch' . ( $error ? '' : '&updated=1' ) . '&tab=' . $tab ) );
		exit;
	}

	public static function page() {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		require GROWSEARCH_PATH . 'includes/admin.php';
	}
}

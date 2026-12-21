<?php
/**
 * Plugin Name: Growsearch by Growmerce – AI Search for WooCommerce
 * Description: Fast product search with optional AI search powered by the Growsearch service.
 * Version: 1.2.2
 * Requires at least: 6.5
 * Requires PHP: 7.4
 * Requires Plugins: woocommerce
 * WC requires at least: 8.2
 * WC tested up to: 11.3
 * Plugin URI: https://www.growmerce.ai/growsearch/woocommerce
 * Author URI: https://www.growmerce.ai/
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Author: Growmerce
 * License: GPL-2.0-or-later
 * Text Domain: growsearch
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'GROWSEARCH_VERSION', '1.2.2' );
define( 'GROWSEARCH_FILE', __FILE__ );
define( 'GROWSEARCH_PATH', plugin_dir_path( __FILE__ ) );

require_once GROWSEARCH_PATH . 'includes/class-growsearch-appearance.php';
require_once GROWSEARCH_PATH . 'includes/class-growsearch-plugin.php';
require_once GROWSEARCH_PATH . 'includes/class-growsearch-analytics.php';
require_once GROWSEARCH_PATH . 'includes/class-growsearch-catalog.php';
require_once GROWSEARCH_PATH . 'includes/class-growsearch-storefront.php';
require_once GROWSEARCH_PATH . 'includes/class-growsearch-interface.php';

require_once GROWSEARCH_PATH . 'includes/class-growsearch-questions.php';

add_action( 'before_woocommerce_init', static function () {
	if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
		\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', GROWSEARCH_FILE, true );
	}
} );

add_action( 'plugins_loaded', static function () {
	if ( ! class_exists( 'WooCommerce' ) ) {
		add_action( 'admin_notices', static function () {
			if ( current_user_can( 'activate_plugins' ) ) {
				echo '<div class="notice notice-warning"><p>' . esc_html__( 'Growsearch needs WooCommerce to be active.', 'growsearch' ) . '</p></div>';
			}
		} );
		return;
	}
	Growsearch_Plugin::init();
	Growsearch_Analytics::init();
	Growsearch_Catalog::init();
	Growsearch_Storefront::init();
	Growsearch_Interface::init();
	add_action( 'rest_api_init', array( 'Growsearch_Questions', 'routes' ) );
} );

register_activation_hook( __FILE__, static function ( $network_wide ) {
	if ( $network_wide ) {
		wp_die( esc_html__( 'Activate Growsearch separately on each site. Network activation is not supported.', 'growsearch' ) );
	}
} );
register_deactivation_hook( __FILE__, array( 'Growsearch_Catalog', 'unschedule' ) );

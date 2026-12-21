<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }

/** Shared settings for the full search panel and the inline storefront shortcode. */
final class Growsearch_Appearance {
	public static function schema() {
		static $schema;
		if ( null === $schema ) {
			$schema = json_decode( file_get_contents( GROWSEARCH_PATH . 'assets/shared/appearance.json' ), true );
		}
		return $schema;
	}

	public static function sanitize( $values ) {
		$clean = array();
		foreach ( self::schema() as $id => $setting ) {
			$default = $setting['default'] ?? '';
			$value = $values[ $id ] ?? $default;
			if ( ! is_scalar( $value ) ) { $value = $default; }
			switch ( $setting['type'] ) {
				case 'checkbox':
					$value = in_array( $value, array( true, 1, '1' ), true );
					break;
				case 'select':
					if ( ! in_array( $value, array_column( $setting['options'], 'value' ), true ) ) { $value = $default; }
					break;
				case 'range':
					$n = is_numeric( $value ) ? (int) $value : $default;
					$n = max( $setting['min'], min( $setting['max'], $n ) );
					$value = (int) ( $setting['min'] + round( ( $n - $setting['min'] ) / $setting['step'] ) * $setting['step'] );
					break;
				case 'color':
					$value = preg_match( '/^#[0-9a-f]{6}$/iD', (string) $value ) ? $value : $default;
					break;
				case 'text':
					$value = sanitize_text_field( (string) $value );
					if ( '' === $value && 0 !== strpos( $id, 'example_' ) ) { $value = $default; }
					break;
			}
			$clean[ $id ] = $value;
		}
		return $clean;
	}

	public static function settings() {
		return self::sanitize( (array) get_option( 'growsearch_appearance', array() ) );
	}

	/** Mirror the Liquid attributes consumed by the shared JS, including its unhyphenated example numbers. */
	public static function attributes( $values, $takeover ) {
		$keys = array(
			'theme_sync', 'accent_color', 'surface_color', 'text_color', 'title_marquee',
			'pill_text_size', 'pill_padding', 'pill_color', 'pill_text_color',
			'button_color', 'button_text_color', 'sold_out_button_color', 'sold_out_text_color',
			'add_label', 'sold_out_label', 'adding_label', 'added_label',
		);
		$keys = array_merge( $keys, $takeover
			? array( 'show_brand_icon', 'placement', 'intercept_search_forms', 'automatic_style', 'corner_style' )
			: array( 'pill_shape', 'pill_radius', 'field_shape', 'field_radius', 'panel_shape', 'panel_radius' )
		);
		foreach ( $keys as $key ) {
			$value = $values[ $key ];
			if ( is_bool( $value ) ) { $value = $value ? 'true' : 'false'; }
			printf( ' data-%s="%s"', esc_attr( str_replace( '_', '-', $key ) ), esc_attr( $value ) );
		}
		foreach ( array( 1, 2, 3 ) as $i ) {
			printf( ' data-example%d="%s"', (int) $i, esc_attr( $values[ 'example_' . $i ] ) );
		}
		if ( ! $takeover ) { echo ' data-automatic-radius="false"'; }
	}

	/** The field and results move to the body, so their styles must travel with them. */
	public static function styles( $s ) {
		$root = '--smart-search-takeover-bar-width:' . $s['search_bar_width'] . 'px;--smart-search-takeover-bar-height:' . $s['search_bar_height'] . 'px;';
		$field = $root;
		$panel = '--smart-search-takeover-results-width:' . $s['results_area_width'] . 'px;--smart-search-takeover-results-height:' . $s['results_area_height'] . 'px;';
		if ( ! $s['automatic_style'] ) {
			$field .= '--smart-search-takeover-text-size:' . $s['search_text_size'] . 'px;--smart-search-takeover-border-width:' . $s['search_bar_border_width'] . 'px;';
		}
		$corners = array( 'square' => 0, 'soft' => 4, 'rounded' => 10, 'pill' => 999 );
		if ( isset( $corners[ $s['corner_style'] ] ) ) {
			$radius = '--smart-search-corner:' . $corners[ $s['corner_style'] ] . 'px;';
			$field .= $radius;
			$panel .= $radius;
		}
		if ( $s['search_bar_background'] ) { $field .= '--smart-search-takeover-bar-background:' . $s['search_bar_background'] . ';'; }
		if ( $s['search_bar_border_color'] ) { $field .= '--smart-search-takeover-border-color:' . $s['search_bar_border_color'] . ';'; }
		if ( $s['results_area_background'] ) { $panel .= '--smart-search-takeover-results-background:' . $s['results_area_background'] . ';'; }
		return compact( 'root', 'field', 'panel' );
	}
}

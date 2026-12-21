<?php
if ( ! defined( 'ABSPATH' ) ) { exit; }
if ( ! current_user_can( 'manage_woocommerce' ) ) { return; }
( static function ( $link, $start_form, $takeover ) {
wp_enqueue_script( 'growsearch-appearance', plugins_url( 'assets/appearance.js', GROWSEARCH_FILE ), array(), GROWSEARCH_VERSION, true );
$schema = Growsearch_Appearance::schema();
$values = Growsearch_Appearance::settings();
$groups = array(
	'Layout and theme' => array( 'placement', 'corner_style', 'show_brand_icon', 'intercept_search_forms', 'theme_sync', 'automatic_style', 'accent_color', 'surface_color', 'text_color' ),
	'Search bar' => array( 'search_bar_width', 'search_bar_height', 'search_text_size', 'search_bar_border_width', 'search_bar_background', 'search_bar_border_color', 'placeholder' ),
	'Results and product cards' => array( 'results_area_width', 'results_area_height', 'results_area_background', 'card_style', 'title_marquee' ),
	'Suggestions' => array( 'pill_text_size', 'pill_padding', 'pill_color', 'pill_text_color', 'example_1', 'example_2', 'example_3' ),
	'Cart buttons' => array( 'button_color', 'button_text_color', 'sold_out_button_color', 'sold_out_text_color', 'add_label', 'adding_label', 'added_label', 'sold_out_label' ),
	'Inline search shapes' => array( 'field_shape', 'field_radius', 'panel_shape', 'panel_radius', 'pill_shape', 'pill_radius' ),
);
$help = array(
	'Layout and theme' => 'Placement and corners apply to theme search. Phones always open full screen. With theme matching on, the colors below are fallbacks.',
	'Search bar' => 'Turn off “Match theme control styling” under Layout and theme to set text size and border width.',
	'Results and product cards' => 'These dimensions apply to theme search and adjust to the available screen space.',
	'Suggestions' => 'Set your own prompts or keep the defaults to use catalog suggestions when available.',
	'Cart buttons' => 'Choose the labels shoppers see as an item is added. Leave optional colors blank to inherit the theme.',
	'Inline search shapes' => 'These controls apply to [growsearch_storefront] when theme integration is off. Select Custom corner radius to set an exact value.',
);
$products = Growsearch_Interface::products( wc_get_products( array( 'status' => 'publish', 'limit' => 8, 'return' => 'ids' ) ), true );
$placeholder_image = wc_placeholder_img_src();
$start_form();
?>
<div class="gs-design" data-gs-design>
<div>
<?php if ( ! $takeover ) : ?><p class="gs-alert">Theme search is off. <a href="<?php echo esc_url( $link( 'settings' ) ); ?>">Enable in Settings</a> or use the inline shortcode.</p><?php endif; ?>
<?php foreach ( $groups as $title => $keys ) : ?>
<details class="gs-card gs-group" <?php if ( 'Layout and theme' === $title ) { echo 'open'; } ?>>
<summary><?php echo esc_html( $title ); ?></summary>
<p><?php echo esc_html( $help[ $title ] ); ?></p>
<div class="gs-options">
<?php foreach ( $keys as $key ) :
	$field = $schema[ $key ];
	$type = $field['type'];
	$value = $values[ $key ];
	$id = 'gs-' . $key;
	$name = 'appearance[' . $key . ']';
	$label = $field['label'];
	?>
<div class="gs-opt gs-opt-<?php echo esc_attr( $type ); ?>" data-key="<?php echo esc_attr( $key ); ?>" data-default="<?php echo esc_attr( (string) ( $field['default'] ?? '' ) ); ?>">
<?php if ( 'checkbox' === $type ) : ?>
<input type="hidden" name="<?php echo esc_attr( $name ); ?>" value="0">
<label class="gs-switch"><input id="<?php echo esc_attr( $id ); ?>" name="<?php echo esc_attr( $name ); ?>" type="checkbox" value="1" <?php checked( $value ); ?>><?php echo esc_html( $label ); ?></label>
<?php else : ?>
<label for="<?php echo esc_attr( $id ); ?>"><?php echo esc_html( $label ); ?></label>
<?php if ( 'select' === $type ) : ?>
<select name="<?php echo esc_attr( $name ); ?>" id="<?php echo esc_attr( $id ); ?>">
<?php foreach ( $field['options'] as $option ) : ?>
<option value="<?php echo esc_attr( $option['value'] ); ?>" <?php selected( $value, $option['value'] ); ?>><?php echo esc_html( $option['label'] ); ?></option>
<?php endforeach; ?>
</select>
<?php elseif ( 'range' === $type ) : ?>
<div class="gs-slider"><input type="range" id="<?php echo esc_attr( $id ); ?>" name="<?php echo esc_attr( $name ); ?>" min="<?php echo (int) $field['min']; ?>" max="<?php echo (int) $field['max']; ?>" step="<?php echo (int) $field['step']; ?>" value="<?php echo (int) $value; ?>"><output for="<?php echo esc_attr( $id ); ?>"><?php echo (int) $value; ?> px</output></div>
<?php elseif ( 'color' === $type ) : ?>
<div class="gs-swatch">
<input type="color" aria-label="<?php echo esc_attr( $label . ' picker' ); ?>" value="<?php echo esc_attr( $value ?: '#ffffff' ); ?>">
<input type="text" id="<?php echo esc_attr( $id ); ?>" name="<?php echo esc_attr( $name ); ?>" value="<?php echo esc_attr( $value ); ?>" placeholder="Auto" pattern="#[0-9a-fA-F]{6}" title="Use a six-digit hex color, for example #6536cc" maxlength="7">
<button type="button" aria-label="<?php echo esc_attr( 'Reset ' . $label ); ?>" data-clear>↺</button>
</div>
<?php else : ?>
<input type="text" id="<?php echo esc_attr( $id ); ?>" name="<?php echo esc_attr( $name ); ?>" value="<?php echo esc_attr( $value ); ?>">
<?php endif; endif; ?>
</div>
<?php endforeach; ?>
</div>
</details>
<?php endforeach; ?>
<p>For additional search buttons or forms to exclude, use <a href="<?php echo esc_url( $link( 'settings' ) ); ?>">Settings → Custom theme controls</a>.</p>
</div>
<div class="gs-preview-column">
<section class="gs-card">
<div class="gs-row"><h3>Style preview</h3><span class="gs-pill" data-layout></span></div>
<div class="gs-preview" aria-hidden="true">
<div class="gs-sample">
<div class="gs-sample-input"><span>✦</span><span data-copy="placeholder"></span><span>×</span></div>
<div class="gs-sample-results">
<div class="gs-sample-chips"><span data-copy="example_1"></span><span data-copy="example_2"></span><span data-copy="example_3"></span></div>
<div class="gs-sample-products">
<?php foreach ( array_slice( $products, 0, 3 ) as $i => $product ) : ?>
<div class="gs-sample-card">
<img alt="" src="<?php echo esc_url( $product['image']['url'] ?? $placeholder_image ); ?>" data-growsearch-placeholder="<?php echo esc_url( $placeholder_image ); ?>">
<div><strong><?php echo esc_html( $product['title'] ); ?></strong><?php echo esc_html( $product['price']['display'] ?? '' ); ?></div>
<span data-copy="<?php echo 2 === $i ? 'sold_out_label' : 'add_label'; ?>"></span>
</div>
<?php endforeach; ?>
</div></div></div></div>
<p>Sample layout with illustrative button states. Save and test on your store to see exact sizing, colors and availability.</p>
<div class="gs-row"><button type="button" class="gs-btn" data-defaults>Restore defaults</button>
<button class="gs-btn gs-primary" name="growsearch_command" value="appearance">Save appearance</button></div>
</section>
</div></div></form>
<?php
} )( $link, $start_form, $takeover );

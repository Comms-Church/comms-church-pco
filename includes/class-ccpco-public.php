<?php
if ( ! defined( 'ABSPATH' ) ) exit;

/**
 * CCPCO_Public — which signups a list may show.
 *
 * Planning Center starts signups off as "direct link only", and its API doesn't say which
 * ones still are. So a list shows only signups the church has chosen, one by one or by
 * category. A signup placed on a page by its ID was chosen by whoever placed it.
 *
 * Saved as array{ids:string[],categories:string[],seeded:string[],review:bool}.
 */
class CCPCO_Public {

    const OPTION = 'ccpco_public';
    const GROUP  = 'ccpco_public_group';

    public static function init() {
        add_action( 'admin_init', array( __CLASS__, 'register' ) );
        add_action( 'admin_init', array( __CLASS__, 'upgrade' ), 20 );
        add_action( 'admin_notices', array( __CLASS__, 'notice' ) );
    }

    /** A new site starts with nothing chosen. Sites that were already connected go through seed(). */
    public static function activate() {
        if ( ! ( new CCPCO_API() )->is_configured() ) {
            add_option( self::OPTION, array( 'ids' => array(), 'categories' => array(), 'seeded' => array( 'unarchived', 'archived' ), 'review' => false ) );
        }
    }

    public static function get() {
        $saved = get_option( self::OPTION );
        return array_merge( array( 'ids' => array(), 'categories' => array(), 'seeded' => array(), 'review' => false ), is_array( $saved ) ? $saved : array() );
    }

    /**
     * On the first run after updating, choose every signup a list was already showing, so
     * nothing vanishes from a church's site, and ask the church to look them over.
     *
     * @param string $filter  'unarchived' or 'archived': lists of each are seeded separately
     * @param array  $signups what Planning Center returned for that filter
     */
    public static function seed( $filter, array $signups ) {
        $public = self::get();
        if ( ! in_array( $filter, array( 'unarchived', 'archived' ), true ) || in_array( $filter, $public['seeded'], true ) ) return;
        $public['seeded'][] = $filter;
        if ( $signups ) {
            $public['ids']    = self::clean_ids( array_merge( $public['ids'], array_column( $signups, 'id' ) ) );
            $public['review'] = true;
        }
        update_option( self::OPTION, $public );
    }

    /** Seed as soon as an admin is around, so a signup added later isn't taken for an old one. */
    public static function upgrade() {
        if ( wp_doing_ajax() || ! current_user_can( 'manage_options' ) || in_array( 'unarchived', self::get()['seeded'], true ) ) return;
        self::activate(); // not connected yet, so no list has shown anything: start with nothing chosen
        $api = new CCPCO_API();
        if ( ! $api->is_configured() || get_transient( 'ccpco_seed_wait' ) ) return;
        set_transient( 'ccpco_seed_wait', 1, 5 * MINUTE_IN_SECONDS ); // don't slow every screen if Planning Center is down
        $signups = self::all_signups( $api );
        if ( ! is_wp_error( $signups ) ) self::seed( 'unarchived', $signups['data'] ?? array() );
    }

    /** The same request a list makes, so they share a cached copy. */
    public static function all_signups( CCPCO_API $api, $filter = 'unarchived' ) {
        return CCPCO_Cache::remember( 'list_100_' . $filter, function() use ( $api, $filter ) {
            return $api->get_signups( array(
                'per_page' => 100,
                'filter'   => $filter,
                'include'  => 'next_signup_time,signup_location,categories',
            ) );
        } );
    }

    public static function allows( array $signup, array $public ) {
        return in_array( (string) ( $signup['id'] ?? '' ), $public['ids'], true )
            || (bool) array_intersect( self::category_ids( $signup ), $public['categories'] );
    }

    private static function category_ids( array $signup ) {
        return array_map( 'strval', array_column( $signup['relationships']['categories']['data'] ?? array(), 'id' ) );
    }

    /** Planning Center IDs are numbers. */
    private static function clean_ids( $ids ) {
        return array_values( array_unique( array_filter( array_map( 'strval', (array) $ids ), 'ctype_digit' ) ) );
    }

    // ---- settings -----------------------------------------------------------

    public static function register() {
        // Its own form and group: WordPress blanks every setting in a group that the form leaves out.
        register_setting( self::GROUP, self::OPTION, array( 'sanitize_callback' => array( __CLASS__, 'sanitize' ) ) );
    }

    /**
     * The form posts ids, categories, and "shown": everything it offered. Whatever it didn't
     * offer, such as a signup that is archived for now, keeps its place.
     */
    public static function sanitize( $in ) {
        $old = self::get();
        if ( ! is_array( $in ) ) return $old;
        if ( ! isset( $in['shown'] ) ) {   // from seed() or activate(), not the form
            return array(
                'ids'        => self::clean_ids( $in['ids'] ?? array() ),
                'categories' => self::clean_ids( $in['categories'] ?? array() ),
                'seeded'     => array_values( array_intersect( array( 'unarchived', 'archived' ), (array) ( $in['seeded'] ?? array() ) ) ),
                'review'     => ! empty( $in['review'] ),
            );
        }
        $new = array( 'seeded' => $old['seeded'], 'review' => false );
        foreach ( array( 'ids', 'categories' ) as $key ) {
            $shown       = explode( ',', (string) ( $in['shown'][ $key ] ?? '' ) );
            $new[ $key ] = self::clean_ids( array_merge( array_diff( $old[ $key ], $shown ), (array) ( $in[ $key ] ?? array() ) ) );
        }
        return $new;
    }

    public static function notice() {
        if ( ! current_user_can( 'manage_options' ) || ! self::get()['review'] ) return;
        echo '<div class="notice notice-warning ccpco-review-signups"><p><strong>' . esc_html__( 'Check which Planning Center signups are public.', 'comms-church-pco' ) . '</strong> '
            . esc_html__( 'Planning Center doesn\'t tell this plugin which signups you hid from Church Center, so some may be in the lists on your website. The ones already there still show. New ones now wait until you choose them.', 'comms-church-pco' )
            . ' <a href="' . esc_url( admin_url( 'options-general.php?page=ccpco-settings#ccpco-public-signups' ) ) . '">' . esc_html__( 'Review the list', 'comms-church-pco' ) . '</a></p></div>';
    }

    public static function card() {
        $api = new CCPCO_API();
        if ( ! $api->is_configured() ) return;
        $data    = self::all_signups( $api );
        $signups = is_wp_error( $data ) ? array() : ( $data['data'] ?? array() );
        if ( ! is_wp_error( $data ) ) self::seed( 'unarchived', $signups );
        $public  = self::get();

        $names = array();
        foreach ( is_wp_error( $data ) ? array() : ( $data['included'] ?? array() ) as $item ) {
            if ( 'Category' === ( $item['type'] ?? '' ) ) $names[ (string) $item['id'] ] = $item['attributes']['name'] ?? $item['id'];
        }
        ?>
        <div class="ccpco-card ccpco-full-width" id="ccpco-public-signups">
            <h2><?php esc_html_e( 'Public Signups', 'comms-church-pco' ); ?></h2>
            <p><?php esc_html_e( 'Choose which signups can appear in lists on your website. Planning Center doesn\'t tell this plugin which ones you hid from Church Center, so leave those unticked. New signups stay out of lists until you tick them or put them in a ticked category. A signup you place on a page by its ID always shows.', 'comms-church-pco' ); ?></p>
            <?php if ( is_wp_error( $data ) ) : ?>
                <p><?php echo esc_html( sprintf(
                    /* translators: %s: error message */
                    __( 'The list couldn\'t be loaded from Planning Center: %s Your choices are unchanged.', 'comms-church-pco' ), $data->get_error_message()
                ) ); ?></p>
            <?php elseif ( ! $signups ) : ?>
                <p><?php esc_html_e( 'Planning Center has no active signups yet.', 'comms-church-pco' ); ?></p>
            <?php else : ?>
            <form method="post" action="options.php">
                <?php settings_fields( self::GROUP ); ?>
                <input type="hidden" name="ccpco_public[shown][ids]" value="<?php echo esc_attr( implode( ',', array_column( $signups, 'id' ) ) ); ?>">
                <input type="hidden" name="ccpco_public[shown][categories]" value="<?php echo esc_attr( implode( ',', array_keys( $names ) ) ); ?>">
                <fieldset>
                    <legend><strong><?php esc_html_e( 'Signups', 'comms-church-pco' ); ?></strong></legend>
                    <?php foreach ( $signups as $signup ) : ?>
                        <label style="display:block;margin:4px 0">
                            <input type="checkbox" name="ccpco_public[ids][]" value="<?php echo esc_attr( $signup['id'] ); ?>" <?php checked( in_array( (string) $signup['id'], $public['ids'], true ) ); ?>>
                            <?php echo esc_html( $signup['attributes']['name'] ?? $signup['id'] ); ?>
                            <span class="description"><?php echo esc_html( implode( ', ', array_intersect_key( $names, array_flip( self::category_ids( $signup ) ) ) ) ); ?></span>
                        </label>
                    <?php endforeach; ?>
                </fieldset>
                <?php if ( $names ) : ?>
                <fieldset style="margin-top:12px">
                    <legend><strong><?php esc_html_e( 'Always show these categories', 'comms-church-pco' ); ?></strong></legend>
                    <?php foreach ( $names as $id => $name ) : ?>
                        <label style="display:block;margin:4px 0">
                            <input type="checkbox" name="ccpco_public[categories][]" value="<?php echo esc_attr( $id ); ?>" <?php checked( in_array( (string) $id, $public['categories'], true ) ); ?>>
                            <?php echo esc_html( $name ); ?>
                        </label>
                    <?php endforeach; ?>
                    <p class="description"><?php esc_html_e( 'Every signup in a ticked category can show, even one you hid from Church Center.', 'comms-church-pco' ); ?></p>
                </fieldset>
                <?php endif; ?>
                <?php submit_button( __( 'Save Public Signups', 'comms-church-pco' ), 'primary', 'ccpco_save_public' ); ?>
            </form>
            <?php endif; ?>
        </div>
        <?php
    }
}

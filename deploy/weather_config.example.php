<?php
// Copy to /home/timeless/weather_config.php on VentraIP (outside public_html) and chmod 600.
// NEVER commit real keys to Git.
return [
    'ecowitt_app_key' => 'REPLACE_WITH_ECOWITT_APP_KEY',
    'ecowitt_api_key' => 'REPLACE_WITH_ECOWITT_API_KEY',
    // One or more private share keys. Add or remove tokens to grant or revoke links.
    'share_keys' => [
        'REPLACE_WITH_RANDOM_32_HEX_SHARE_KEY',
    ],
];

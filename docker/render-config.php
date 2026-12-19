<?php
// Fills the %%NAME%% placeholders in the config files from the environment (run once at container start).
// Values end up inside single-quoted PHP strings, so backslashes and quotes are escaped.
chdir('/var/www/html/cellar');
foreach (['db_connect.php', 'ai_config.php', 'mail_config.php'] as $f) {
    $src = file_get_contents($f);
    $src = preg_replace_callback('/%%([A-Z_]+)%%/', function ($m) {
        return str_replace(['\\', "'"], ['\\\\', "\\'"], (string)getenv($m[1]));
    }, $src);
    file_put_contents($f, $src);
}

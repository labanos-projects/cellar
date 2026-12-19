# Cellar API on Cloud Run: the same php/ files as on one.com, served by Apache under /cellar/.
# Config comes from the environment at start (docker/entrypoint.sh fills the *_config.php placeholders).
# uploads/ (label photos, FX + Gemini caches) is a Cloud Storage bucket mounted by Cloud Run.
FROM php:8.3-apache

RUN docker-php-ext-install pdo_mysql \
 && a2enmod rewrite headers remoteip \
 && { \
      echo 'Listen ${PORT}'; \
    } > /etc/apache2/ports.conf \
 && sed -i 's/<VirtualHost \*:80>/<VirtualHost *:${PORT}>/' /etc/apache2/sites-available/000-default.conf \
 && { \
      echo 'Define CELLAR_CONTAINER'; \
      echo '<Directory /var/www/html>'; \
      echo '  AllowOverride All'; \
      echo '  Options -Indexes'; \
      echo '</Directory>'; \
      echo '# Cloud Run terminates HTTPS in front of us'; \
      echo 'SetEnvIf X-Forwarded-Proto https HTTPS=on'; \
      echo 'RemoteIPHeader X-Forwarded-For'; \
      echo 'ServerTokens Prod'; \
      echo 'ServerSignature Off'; \
      echo 'RedirectMatch 302 ^/$ /cellar/'; \
    } > /etc/apache2/conf-enabled/cellar.conf \
 && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
 && { \
      echo 'upload_max_filesize = 20M'; \
      echo 'post_max_size = 24M'; \
      echo 'memory_limit = 256M'; \
      echo 'max_execution_time = 120'; \
      echo 'expose_php = Off'; \
    } > "$PHP_INI_DIR/conf.d/cellar.ini"

ENV PORT=8080
COPY php/ /var/www/html/cellar/
COPY docker/entrypoint.sh /usr/local/bin/cellar-entrypoint
COPY docker/render-config.php /usr/local/lib/cellar-render-config.php
RUN chmod +x /usr/local/bin/cellar-entrypoint \
 && mkdir -p /var/www/html/cellar/uploads \
 && chown -R www-data:www-data /var/www/html/cellar

ENTRYPOINT ["cellar-entrypoint"]
CMD ["apache2-foreground"]

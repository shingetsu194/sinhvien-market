FROM php:8.3-apache

# Apache listens on $PORT (Railway sets it; 80 by default for docker compose).
# Production PHP: errors go to the log, never into API responses.
RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip \
    && rm -rf /var/lib/apt/lists/* \
    && docker-php-ext-install pdo_mysql \
    && a2enmod rewrite \
    && sed -ri 's/^Listen 80$/Listen ${PORT}/' /etc/apache2/ports.conf \
    && sed -ri 's/<VirtualHost \*:80>/<VirtualHost *:${PORT}>/' /etc/apache2/sites-available/000-default.conf \
    && printf 'display_errors=Off\nlog_errors=On\nexpose_php=Off\n' > "$PHP_INI_DIR/conf.d/zz-production.ini"
ENV PORT=80

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

COPY composer.json composer.lock ./
RUN composer install --no-dev --no-interaction --prefer-dist --no-progress

COPY . .

RUN chown -R www-data:www-data storage

EXPOSE 80

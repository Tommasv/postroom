FROM php:8.4-cli
RUN apt-get update \
    && apt-get install -y --no-install-recommends git unzip \
    && rm -rf /var/lib/apt/lists/*
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
WORKDIR /compat
COPY composer.json ./
RUN composer update --no-interaction --no-progress --prefer-dist \
    && composer show --direct
COPY compat.php ./
CMD ["php", "compat.php"]

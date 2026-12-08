set -e
php -r 'file_put_contents("/usr/local/share/ca-certificates/postroom.crt", file_get_contents(getenv("POSTROOM_URL") . "/api/ca.pem"));'
update-ca-certificates > /dev/null
exec "$@"

set -e
node -e "fetch(process.env.POSTROOM_URL + '/api/ca.pem').then((r) => r.text()).then((pem) => require('fs').writeFileSync('/tmp/postroom-ca.pem', pem))"
export NODE_EXTRA_CA_CERTS=/tmp/postroom-ca.pem
exec "$@"

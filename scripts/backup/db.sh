# Conexión a la base de datos para los scripts de copia. Se carga con «source».
#
# Lee DATABASE_URL del entorno o del .env de la app y usa las herramientas de Postgres de una imagen
# de Docker, que no pueden ser más antiguas que el servidor (Supabase va con la 17).
APP_DIR="${APP_DIR:-/srv/finanzas-app-js}"
PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"
DB_ERROR=""

url_decode() { printf '%b' "${1//%/\\x}"; }

# Deja la conexión en las variables PG* para que la contraseña no aparezca en la lista de procesos.
db_connection() {
    local url="${DATABASE_URL:-}" query param
    if [[ -z "$url" ]]; then
        url="$(sed -n 's/^DATABASE_URL=//p' "$APP_DIR/.env" 2> /dev/null | tail -n 1)"
        url="${url%\"}"; url="${url#\"}"
    fi
    if [[ ! "$url" =~ ^postgres(ql)?://([^:/@]+):([^@]*)@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$ ]]; then
        DB_ERROR="no hay una DATABASE_URL válida en $APP_DIR/.env"
        return 1
    fi
    PGUSER="$(url_decode "${BASH_REMATCH[2]}")"; PGPASSWORD="$(url_decode "${BASH_REMATCH[3]}")"
    PGHOST="${BASH_REMATCH[4]}"; PGPORT="${BASH_REMATCH[6]:-5432}"; PGDATABASE="${BASH_REMATCH[7]}"
    query="${BASH_REMATCH[9]}"
    PGSSLMODE=prefer; PGSSLROOTCERT=""
    # El resto de parámetros (connection_limit…) son de la app y las herramientas no los admiten.
    while IFS= read -r -d '&' param; do
        case "$param" in
            sslmode=*) PGSSLMODE="$(url_decode "${param#*=}")" ;;
            sslrootcert=*) PGSSLROOTCERT="$(url_decode "${param#*=}")" ;;
        esac
    done <<< "$query&"
    PGCONNECT_TIMEOUT=20
    export PGUSER PGPASSWORD PGHOST PGPORT PGDATABASE PGSSLMODE PGCONNECT_TIMEOUT
    if [[ -n "$PGSSLROOTCERT" ]]; then export PGSSLROOTCERT; else unset PGSSLROOTCERT; fi
}

# Los certificados se montan en la misma ruta que tienen en la imagen de la app (/app/certs).
pg_client() {
    docker run --rm -i -v "$APP_DIR/certs:/app/certs:ro" ${PG_NETWORK:+--network "$PG_NETWORK"} \
        -e PGUSER -e PGPASSWORD -e PGHOST -e PGPORT -e PGDATABASE -e PGSSLMODE -e PGSSLROOTCERT -e PGCONNECT_TIMEOUT \
        "$PG_IMAGE" "$@"
}

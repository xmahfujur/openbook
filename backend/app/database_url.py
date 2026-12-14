from sqlalchemy.engine import URL, make_url


def postgres_url(value: str) -> URL:
    url = make_url(value)
    if url.get_backend_name() not in ("postgresql", "postgres"):
        raise ValueError("PostgreSQL required")
    return url.set(drivername="postgresql+psycopg")


def migration_url(url: URL) -> URL:
    """Neon exposes a direct endpoint alongside each pooled endpoint."""
    host = url.host or ""
    if host.endswith(".neon.tech"):
        endpoint, region = host.split(".", 1)
        if endpoint.endswith("-pooler"):
            return url.set(host=endpoint.removesuffix("-pooler") + "." + region)
    return url

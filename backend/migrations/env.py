from pathlib import Path

from alembic import context
from dotenv import dotenv_values
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from app.database_url import migration_url, postgres_url
from app.models import Base


def target_url():
    options = context.get_x_argument(as_dictionary=True)
    if not options:
        from app.config import settings

        return migration_url(postgres_url(settings.database_url))
    if options != {"target": "neon"}:
        raise ValueError("Use -x target=neon or omit -x entirely.")
    # Never fall back to the development DB if the deployment file is missing.
    path = Path(__file__).resolve().parents[1] / ".env.neon"
    value = dotenv_values(path, interpolate=False).get("DATABASE_URL")
    if not value:
        raise ValueError("Set DATABASE_URL in backend/.env.neon first.")
    url = postgres_url(value)
    if not (url.host or "").endswith(".neon.tech") or url.query.get("sslmode") not in (
        "require",
        "verify-ca",
        "verify-full",
    ):
        raise ValueError("Expected a Neon PostgreSQL URL with TLS required.")
    return migration_url(url)


url = target_url()
if context.is_offline_mode():
    context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(url, poolclass=NullPool, hide_parameters=True)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()

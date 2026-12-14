import pytest
from pydantic import ValidationError
from sqlalchemy.engine import URL

from app.config import load_settings
from app.database_url import migration_url, postgres_url


def test_neon_only_changes_hostname_for_alembic():
    pooled = URL.create(
        "postgresql+psycopg",
        host="ep-test-pooler.c-5.ap-southeast-1.aws.neon.tech",
        database="test_db",
        query={"sslmode": "require", "channel_binding": "require"},
    )
    direct = migration_url(pooled)
    assert direct == pooled.set(host="ep-test.c-5.ap-southeast-1.aws.neon.tech")
    assert migration_url(direct) == direct
    assert "-pooler." in pooled.host
    other = pooled.set(host="example-pooler.internal")
    assert migration_url(other) == other


def test_production_does_not_use_development_file(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("FRONTEND_ORIGIN", "https://localhost")
    monkeypatch.setenv("SESSION_SECRET", "x" * 32)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    (tmp_path / ".env").write_text("DATABASE_URL=development")
    with pytest.raises(ValidationError):
        load_settings()
    (tmp_path / ".env.neon").write_text("DATABASE_URL=deployment")
    assert load_settings().database_url == "deployment"
    monkeypatch.setenv("DATABASE_URL", "runtime")
    assert load_settings().database_url == "runtime"


def test_reject_non_postgres():
    with pytest.raises(ValueError):
        postgres_url("sqlite://")

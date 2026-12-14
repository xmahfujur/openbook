from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from .config import settings
from .database_url import postgres_url

engine = create_engine(
    postgres_url(settings.database_url),
    pool_size=3,
    max_overflow=2,
    pool_pre_ping=True,
    hide_parameters=True,
    connect_args={"prepare_threshold": None},
)
Session = sessionmaker(engine, expire_on_commit=False)


def database():
    with Session() as session:
        yield session

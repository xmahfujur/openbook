import os
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", hide_input_in_errors=True)
    app_env: Literal["production", "development", "test"] = "production"
    database_url: str
    session_secret: str = Field(min_length=32)
    frontend_origin: str
    min_age: int = Field(default=13, ge=13, le=100)
    email_provider_api_key: str = ""
    email_from: str = ""
    email_provider_url: str = "https://api.resend.com/emails"
    media_storage_endpoint: str = ""
    groq_api_key: str = Field(default="", repr=False)
    media_storage_bucket: str = ""
    media_storage_access_key: str = ""
    media_storage_secret_key: str = ""
    media_storage_region: str = "auto"
    cloudinary_url: str = Field(default="", repr=False)
    imgbb_api_key: str = Field(default="", repr=False)
    cross_site: bool = False
    admin_email: str = ""
    console_origin: str = ""
    render_external_url: str = ""

    @property
    def office_origin(self):
        return (
            self.console_origin
            or self.render_external_url
            or (
                "https://openbook-api-0ts4.onrender.com"
                if self.production
                else "http://localhost:8000"
            )
        ).rstrip("/")

    sms_provider: str = ""
    chat_turn_url: str = ""
    chat_turn_secret: str = ""
    chat_stun_url: str = "stun:stun.l.google.com:19302"

    @model_validator(mode="after")
    def validate_urls(self):
        if self.cloudinary_url:
            cloud = urlsplit(self.cloudinary_url)
            if (
                cloud.scheme != "cloudinary"
                or not (cloud.hostname and cloud.username and cloud.password)
                or cloud.path not in ("", "/")
                or cloud.query
                or cloud.fragment
            ):
                raise ValueError("Check the Cloudinary environment URL.")
        u = urlsplit(self.frontend_origin)
        if (
            not u.hostname
            or u.path
            or u.query
            or u.fragment
            or u.username
            or u.scheme not in ("https", "http")
        ):
            raise ValueError(
                "FRONTEND_ORIGIN must be an exact origin without trailing slash"
            )
        if self.production and u.scheme != "https":
            raise ValueError("Use HTTPS in production")
        if not self.production and os.getenv("RENDER"):
            raise ValueError("Render requires production settings")
        if not self.production and u.hostname not in ("localhost", "127.0.0.1"):
            raise ValueError("Development is loopback only")
        if not self.email_provider_url.startswith("https://") or (
            self.media_storage_endpoint
            and not self.media_storage_endpoint.startswith("https://")
        ):
            raise ValueError("Provider endpoints must use HTTPS")
        return self

    @property
    def production(self):
        return self.app_env == "production"

    @property
    def media(self):
        return bool(self.imgbb_api_key) or self.remote_storage

    @property
    def remote_storage(self):
        return bool(self.cloudinary_url) or self.bucket_configured

    @property
    def bucket_configured(self):
        return all(
            (
                self.media_storage_endpoint,
                self.media_storage_bucket,
                self.media_storage_access_key,
                self.media_storage_secret_key,
            )
        )

    @property
    def mail(self):
        return bool(self.email_provider_api_key and self.email_from)


def load_settings() -> Settings:
    # An explicit production launch must never inherit local preview settings.
    deployment = os.environ.get("APP_ENV") == "production"
    return Settings(_env_file=".env.neon" if deployment else ".env")


settings = load_settings()

import logging
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import (
    admin,
    auth,
    chat,
    community,
    hub,
    insights,
    media,
    messages,
    office,
    posts,
    protection,
    push,
    realtime,
    reels,
    spaces,
    stories,
    studio,
)
from .config import settings
from .security import guard

app = FastAPI(title="OpenBook", debug=False)
console = Path(__file__).parent / "console"
app.mount("/workspace", StaticFiles(directory=console), name="workspace")


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
def console_home():
    return FileResponse(
        console / "index.html",
        headers={
            "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        },
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["content-type", "x-csrf-token"],
)


@app.middleware("http")
async def headers(request, call_next):
    size = request.headers.get("content-length", "0")
    maximum = 51 if request.url.path == "/api/v1/reels" else 6
    if (
        maximum == 51
        and "content-length" not in request.headers
        and request.method == "POST"
    ):
        return JSONResponse({"detail": "Video size required."}, 411)
    if not size.isdigit() or len(size) > 10 or int(size) > maximum * 1024 * 1024:
        return JSONResponse({"detail": "Request too large."}, 413)
    try:
        response = await call_next(request)
    except Exception as e:
        logging.error("Request failed: %s", type(e).__name__)
        response = JSONResponse({"detail": "Service unavailable. Please retry."}, 503)
    response.headers.update(
        {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
        }
    )
    return response


@app.exception_handler(RequestValidationError)
async def validation(req, exc):
    error = exc.errors()[0]
    field = str(error["loc"][-1]).replace("_", " ").capitalize()
    return JSONResponse(
        {"detail": field + " — " + error["msg"].removeprefix("Value error, ")}, 422
    )


@app.get("/health")
def health():
    return {"status": "ok"}


app.add_api_websocket_route("/api/v1/messages/ws", realtime.updates)

for module in (
    auth,
    community,
    posts,
    media,
    admin,
    protection,
    studio,
    hub,
    insights,
    chat,
    messages,
    push,
    stories,
    reels,
    office,
    spaces,
):
    app.include_router(module.router, prefix="/api/v1", dependencies=[Depends(guard)])

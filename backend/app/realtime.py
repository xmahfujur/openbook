"""Single-worker change signals. Private data always goes through the HTTP API."""

import asyncio
from collections import defaultdict
from uuid import UUID

from fastapi import WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from .config import settings
from .db import Session
from .security import COOKIE, session_user

listeners: dict[UUID, dict[asyncio.Event, list]] = defaultdict(dict)


async def emit(users, packet):
    for uid in users:
        for event, queue in listeners.get(uid, {}).items():
            if len(queue) < 32:
                queue.append(packet)
                event.set()


async def changed(*users: UUID):
    # FastAPI runs async background tasks on the server event loop.
    for uid in users:
        for event, queue in listeners.get(uid, {}).items():
            if "messages" not in queue:
                queue.append("messages")
            event.set()


def account(token):
    with Session() as db:
        row = session_user(db, token)
        return row[0].id if row else None


async def updates(ws: WebSocket):
    token = ws.cookies.get(COOKIE)
    if not token or ws.headers.get("origin") != settings.frontend_origin:
        await ws.close(code=1008)
        return
    uid = await run_in_threadpool(account, token)
    if not uid:
        await ws.close(code=1008)
        return
    event = asyncio.Event()
    queue = []
    listeners[uid][event] = queue
    try:
        await ws.accept()
        # Only the server sends frames. Watch for disconnects while idle.
        async with asyncio.TaskGroup() as group:
            incoming = group.create_task(ws.receive())
            while True:
                signal = group.create_task(event.wait())
                await asyncio.wait(
                    (incoming, signal), timeout=120, return_when=asyncio.FIRST_COMPLETED
                )
                if incoming.done():
                    signal.cancel()
                    if incoming.result()["type"] != "websocket.disconnect":
                        await ws.close(code=1008)
                    break
                signal.cancel()
                if await run_in_threadpool(account, token) != uid:
                    incoming.cancel()
                    await ws.close(code=1008)
                    break
                if event.is_set():
                    event.clear()
                    packets = queue[:]
                    queue.clear()
                    for packet in packets:
                        send = (
                            ws.send_text(packet)
                            if isinstance(packet, str)
                            else ws.send_json(packet)
                        )
                        await asyncio.wait_for(send, timeout=5)
    except* (WebSocketDisconnect, OSError, TimeoutError):
        pass
    finally:
        listeners[uid].pop(event, None)
        if not listeners[uid]:
            del listeners[uid]

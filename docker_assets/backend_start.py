"""start backend python application, read env var"""

from os import environ

import uvicorn

LOG_LEVEL = "info" if environ.get("DJANGO_DEBUG") else "error"
PORT = int(environ.get("TA_BACKEND_PORT", 8080))

if __name__ == "__main__":
    uvicorn.run(
        "config.asgi:application",
        # only TA's own nginx talks to it; keep its address as REMOTE_ADDR,
        # forwardauth_local trusts nothing else
        host="127.0.0.1",
        port=PORT,
        proxy_headers=False,
        workers=4,
        # a worker that is slow to answer is killed, with the requests it
        # works on. 5 seconds are not enough on a busy machine
        timeout_worker_healthcheck=60,
        log_level=LOG_LEVEL,
        reload=False,
    )

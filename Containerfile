# Single stage: the casino only uses the standard library, there is nothing to build.
FROM docker.io/library/python:3.15.0-slim@sha256:f5b92f2a669a4c347044f29367f31983280b648250ca94dea66f98c53bc87e58

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CASINO_HOST=0.0.0.0 \
    CASINO_PORT=7777 \
    CASINO_DATA=/data

RUN groupadd --gid 10001 casino \
    && useradd --uid 10001 --gid casino --no-create-home casino \
    && mkdir /data && chown casino:casino /data

WORKDIR /app
COPY --chown=root:root server.py wallet.py ./
COPY --chown=root:root shared ./shared
COPY --chown=root:root static ./static

USER casino
VOLUME /data
EXPOSE 7777
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7777/api/wallet', timeout=3)"]
ENTRYPOINT ["python", "server.py"]

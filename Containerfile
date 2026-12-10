# Single stage: the casino only uses the standard library, there is nothing to build.
FROM docker.io/library/python:3.13.18-slim@sha256:e123d49d13f666b842ae2b925bf30703910481c67c89edc0a6b42e09d2b2168d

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

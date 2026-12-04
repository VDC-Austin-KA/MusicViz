# Ackerworks Viz hub: go-librespot (Spotify Connect speaker) + Node live MP3 streamer.
ARG GO_LIBRESPOT_IMAGE=ghcr.io/devgianlu/go-librespot:latest
FROM ${GO_LIBRESPOT_IMAGE}
RUN apk add --no-cache nodejs ffmpeg tini alsa-utils
WORKDIR /app
COPY server.mjs access.mjs analysis.mjs dsp.mjs ./
ENV HUB_DATA=/data PORT=8080
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "/app/server.mjs"]

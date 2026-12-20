FROM node:24-alpine

LABEL org.opencontainers.image.source="https://github.com/RustyFatDog/nicole-organizada" \
      org.opencontainers.image.description="Nicole Organizada: tareas, calendario (Google/iCloud) y ahorro"

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    TZ=Europe/Madrid

RUN apk add --no-cache tzdata
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]

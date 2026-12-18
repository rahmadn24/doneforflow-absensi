FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY assets ./assets
COPY index.html ./
ENV NODE_ENV=production PORT=8812 DB_PATH=/data/absensi.db
VOLUME ["/data"]
EXPOSE 8812
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8812/health || exit 1
USER node
CMD ["node", "server/index.mjs"]

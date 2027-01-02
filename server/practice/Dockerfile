FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/live.sql ./
COPY server/src ./src
COPY server/web ./web
COPY *.html *.js *.css *.svg *.png *.mp3 *.json *.webmanifest /pages/
COPY zxing /pages/zxing
RUN mkdir /photos /old-photos && chown node:node /photos && node -e "require('./src/pages').build('/pages', { id: 'x' })"
USER node
CMD ["node", "src/web.js"]

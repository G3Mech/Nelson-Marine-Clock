FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY schema.sql ./
COPY src ./src
RUN mkdir /photos && chown node:node /photos
USER node
CMD ["node", "src/main.js"]

# Build the NOVA web client first, then ship it with the authenticated API.
FROM node:22-slim AS web-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server/package.json server/
RUN npm --prefix server install --omit=dev
COPY server.js ./
COPY server ./server
COPY --from=web-build /app/dist ./dist
ENV NODE_ENV=production
ENV STORAGE_DIR=/data
VOLUME /data
EXPOSE 3001
CMD ["node", "server.js"]

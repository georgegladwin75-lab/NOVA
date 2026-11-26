# Runs the NOVA server (not the Android app). Works on any host that runs Docker.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server/package.json server/
RUN npm --prefix server install --omit=dev
COPY server.js ./
COPY server ./server
ENV NODE_ENV=production
# Mount a persistent disk here so generated files and Google sign-in survive restarts.
ENV STORAGE_DIR=/data
VOLUME /data
EXPOSE 3001
CMD ["node", "server.js"]

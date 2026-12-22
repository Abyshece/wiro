FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
# Set up for Railway: its proxy sets X-Real-IP, and a volume is mounted at /data.
ENV NODE_ENV=production DB_PATH=/data/wiro.db CLIENT_IP_HEADER=x-real-ip
CMD ["node", "server/main.ts"]

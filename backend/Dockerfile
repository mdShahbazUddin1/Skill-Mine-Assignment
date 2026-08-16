FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
COPY backend/package.json backend/package.json

RUN npm install --workspace=backend --include-workspace-root

COPY backend backend
COPY data data
COPY eval eval

WORKDIR /app/backend

ENV NODE_ENV=production
EXPOSE 3001

CMD ["npx", "tsx", "src/index.ts"]

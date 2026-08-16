FROM node:20-alpine
WORKDIR /app

COPY package.json package-lock.json* ./
COPY frontend/package.json frontend/package.json
RUN npm install --workspace=frontend --include-workspace-root

COPY frontend frontend

ARG BACKEND_URL=http://127.0.0.1:3001
ENV BACKEND_URL=$BACKEND_URL
ARG NEXT_PUBLIC_API_URL=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

WORKDIR /app/frontend
RUN npx next build

EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000"]

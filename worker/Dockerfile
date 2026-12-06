FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN npm install --omit=dev --no-package-lock
COPY worker ./worker
COPY lib ./lib
ENV WORKER_ROLE=cpu STUDIO_WORK_ROOT=/tmp/studio
USER node
CMD ["node","worker/index.mjs"]

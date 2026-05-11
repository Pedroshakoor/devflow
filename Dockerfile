FROM node:20-alpine

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy built source
COPY dist/ ./dist/
COPY .env.example .env.example

# Create devflow config dir
RUN mkdir -p /data/.devflow

ENV DEVFLOW_ROOT_DIR=/workspace
ENV NODE_ENV=production

VOLUME ["/workspace", "/data/.devflow"]

ENTRYPOINT ["node", "dist/index.js"]

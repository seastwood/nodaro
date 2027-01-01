# Nodaro server + web app in one image, published as ghcr.io/seastwood/nodaro
# (.github/workflows/docker.yml). To build it yourself:
#   docker build -t nodaro .
#   docker run -d -p 8787:8787 -v nodaro-data:/data -e NODARO_TOKEN=... nodaro

# The build gives plain JavaScript, the same for every processor, so it always
# runs on the building machine's own (only the stage below is per platform).
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# without install scripts: npm ci would compile better-sqlite3, and there's no
# compiler here. Nothing the build uses needs a script.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
# Which code this is (apps/server/build.mjs): the image has no git history to ask.
# Left out, the app can't tell its version, and everything else works.
ARG NODARO_BUILD_COMMIT= NODARO_BUILD_DATE= NODARO_BUILD_BRANCH= NODARO_BUILD_REPO=
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    NODARO_DATA_DIR=/data \
    NODARO_WEB_DIR=/app/web \
    NODARO_PORT=8787
WORKDIR /app
# tesseract and poppler read scans and PDFs (photos of pages, the file library)
# ffmpeg converts recordings for Wyoming (Home Assistant) speech-to-text servers; openssl makes the https-setup certificates
RUN apt-get update && apt-get install -y --no-install-recommends openssl ffmpeg tesseract-ocr tesseract-ocr-eng poppler-utils && rm -rf /var/lib/apt/lists/*
# Install only the server's runtime dependencies (core is bundled into dist/).
COPY apps/server/package.json ./package.json
RUN npm pkg delete devDependencies "dependencies.@nodaro/core" scripts \
 && npm install --omit=dev --no-audit --no-fund \
 && npm cache clean --force
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/web/dist ./web
# the setup guides, added as notes on first start
COPY --from=build /src/docs/setup ./docs/setup
# the server runs as node: a new volume takes over this folder's owner
RUN mkdir -p /data /backups && chown node:node /data /backups
VOLUME /data
EXPOSE 8787 8443 8790
USER node
CMD ["node", "dist/index.js", "serve"]

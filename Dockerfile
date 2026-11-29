# Minerva 2, beside v1 (docs/issues/0006). v1's image, with v2's entry point.

# The UI spike's frontend (web/), built here so the Host needs nothing but Docker.
# Only `dist/` reaches the image; React and Vite stay in this stage.
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/index.html web/vite.config.ts web/tsconfig.json ./
COPY web/src ./src
RUN npm run build

FROM node:22-bookworm-slim

# `bash` shells out to these: git for anything version-controlled, ripgrep for
# searching a Space, ca-certificates for Bedrock and the web over TLS.
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY static ./static
COPY skills ./skills
COPY --from=web /web/dist ./web/dist

# Spaces are bind-mounted here. Each Space keeps its Conversations in its own
# `.minerva2/harness.sqlite` (docs/adr/0002), so there is no other state to keep:
# no agent-directory volume, unlike v1.
ENV MINERVA_SPACES_ROOT=/spaces \
    MINERVA_HOST=0.0.0.0 \
    MINERVA_PORT=7374

EXPOSE 7374
CMD ["node", "--experimental-strip-types", "--no-warnings", "src/main.ts"]

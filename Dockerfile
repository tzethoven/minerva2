# Minerva 2, beside v1 (docs/issues/0006). v1's image, with v2's entry point.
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

# Spaces are bind-mounted here. Each Space keeps its Conversations in its own
# `.minerva2/harness.sqlite` (docs/adr/0002), so there is no other state to keep:
# no agent-directory volume, unlike v1.
ENV MINERVA_SPACES_ROOT=/spaces \
    MINERVA_HOST=0.0.0.0 \
    MINERVA_PORT=7374

EXPOSE 7374
CMD ["node", "--experimental-strip-types", "--no-warnings", "src/main.ts"]

# syntax=docker/dockerfile:1.6

# ============================================================================
# SHARED BASE IMAGES
# ============================================================================
FROM node:22-slim AS runtime-base

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production
ENV PORT=3001
# The server defaults to 127.0.0.1; inside the container it must listen on all
# interfaces so the published port works. Restrict exposure via the host port
# binding instead (see docker-compose.yml).
ENV HOST=0.0.0.0
ENV PYTHON_PATH=/usr/bin/python3
ENV DATA_DIR=/app/data
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PATH=/root/.local/bin:${PATH}

# Install runtime dependencies shared by build and production stages.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    python3 python3-minimal libpython3.11-minimal \
    python3-pip \
    libgtk-3-0 libgtk-3-common \
    libdbus-glib-1-2 libxt6 libx11-xcb1 libasound2 \
    curl && \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

WORKDIR /app

FROM runtime-base AS build-base

# Install compiler toolchain only for build-oriented stages.
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential pkg-config && \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*

# ============================================================================
# BUILD INPUT STAGES
# ============================================================================
FROM build-base AS python-deps

# Install Python dependencies with pip cache.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip3 install --break-system-packages playwright python-jobspy

# Install Firefox for Python Playwright.
RUN python3 -m playwright install firefox

FROM build-base AS node-deps

# Copy package files for dependency installation.
COPY package*.json ./
COPY docs-site/package*.json ./docs-site/
COPY shared/package*.json ./shared/
COPY orchestrator/package*.json ./orchestrator/
# Only extractors with a package.json are npm workspaces; the rest are plain
# source directories copied below.
COPY extractors/adzuna/package*.json ./extractors/adzuna/
COPY extractors/ats-boards/package*.json ./extractors/ats-boards/
COPY extractors/firecrawl-careers/package*.json ./extractors/firecrawl-careers/
COPY extractors/glassdoor/package*.json ./extractors/glassdoor/
COPY extractors/hiringcafe/package*.json ./extractors/hiringcafe/
COPY extractors/icims/package*.json ./extractors/icims/
COPY extractors/startupjobs/package*.json ./extractors/startupjobs/
COPY extractors/workday/package*.json ./extractors/workday/
COPY extractors/workingnomads/package*.json ./extractors/workingnomads/

# Install Node dependencies with npm cache (dev deps needed for build).
RUN --mount=type=cache,target=/root/.npm \
    npm install --workspaces --include-workspace-root --include=dev \
    --no-audit --no-fund --progress=false

# Fetch Camoufox binaries before copying source to keep the download cached.
RUN npx camoufox-js fetch

FROM node-deps AS build-sources

COPY shared ./shared
COPY docs-site ./docs-site
COPY orchestrator ./orchestrator
COPY visa-sponsor-providers ./visa-sponsor-providers
COPY extractors/adzuna ./extractors/adzuna
COPY extractors/ats-boards ./extractors/ats-boards
COPY extractors/avature ./extractors/avature
COPY extractors/bofa ./extractors/bofa
COPY extractors/firecrawl-careers ./extractors/firecrawl-careers
COPY extractors/glassdoor ./extractors/glassdoor
COPY extractors/hiringcafe ./extractors/hiringcafe
COPY extractors/icims ./extractors/icims
COPY extractors/jobspy ./extractors/jobspy
COPY extractors/phenom ./extractors/phenom
COPY extractors/startupjobs ./extractors/startupjobs
COPY extractors/successfactors ./extractors/successfactors
COPY extractors/talentbrew ./extractors/talentbrew
COPY extractors/workday ./extractors/workday
COPY extractors/workingnomads ./extractors/workingnomads

# ============================================================================
# PARALLEL BUILD STAGES
# ============================================================================
FROM build-sources AS docs-build

WORKDIR /app/docs-site
RUN npm run build

FROM build-sources AS client-build

WORKDIR /app/orchestrator
RUN npm run build:client

# ============================================================================
# PRODUCTION INPUT STAGES
# ============================================================================
FROM runtime-base AS runtime-node-deps

# Copy package files for production dependency installation.
COPY package*.json ./
COPY docs-site/package*.json ./docs-site/
COPY shared/package*.json ./shared/
COPY orchestrator/package*.json ./orchestrator/
# Only extractors with a package.json are npm workspaces; the rest are plain
# source directories copied below.
COPY extractors/adzuna/package*.json ./extractors/adzuna/
COPY extractors/ats-boards/package*.json ./extractors/ats-boards/
COPY extractors/firecrawl-careers/package*.json ./extractors/firecrawl-careers/
COPY extractors/glassdoor/package*.json ./extractors/glassdoor/
COPY extractors/hiringcafe/package*.json ./extractors/hiringcafe/
COPY extractors/icims/package*.json ./extractors/icims/
COPY extractors/startupjobs/package*.json ./extractors/startupjobs/
COPY extractors/workday/package*.json ./extractors/workday/
COPY extractors/workingnomads/package*.json ./extractors/workingnomads/

# Install production Node dependencies only.
RUN --mount=type=cache,target=/root/.npm \
    npm install --workspaces --include-workspace-root --omit=dev \
    --no-audit --no-fund --progress=false

FROM runtime-base AS tectonic

ARG TARGETARCH
ENV TECTONIC_VERSION=0.15.0

# Install Tectonic for local LaTeX resume rendering.
# Upstream publishes a musl Linux ARM build but not a glibc one, so map
# Docker's target architecture to the matching release asset explicitly.
RUN set -eux; \
    case "${TARGETARCH}" in \
        amd64) tectonic_arch="x86_64-unknown-linux-gnu" ;; \
        arm64) tectonic_arch="aarch64-unknown-linux-musl" ;; \
        *) echo "Unsupported TARGETARCH for Tectonic: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    tectonic_asset="tectonic-${TECTONIC_VERSION}-${tectonic_arch}.tar.gz"; \
    curl --proto '=https' --tlsv1.2 -fsSL \
        "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/${tectonic_asset}" \
        -o /tmp/tectonic.tar.gz; \
    tar -xzf /tmp/tectonic.tar.gz -C /tmp; \
    install -m 0755 "/tmp/tectonic" /usr/local/bin/tectonic; \
    rm -f /tmp/tectonic.tar.gz /tmp/tectonic

# ============================================================================
# PRODUCTION STAGE
# ============================================================================
FROM runtime-node-deps AS production

# Copy production-only runtime assets from sibling stages.
COPY --from=tectonic /usr/local/bin/tectonic /usr/local/bin/tectonic
COPY --from=python-deps /usr/local/lib/python3.11/dist-packages /usr/local/lib/python3.11/dist-packages
COPY --from=python-deps /ms-playwright /ms-playwright
# The app runs as the non-root "node" user, so Camoufox lives in its cache dir.
COPY --from=node-deps --chown=node:node /root/.cache/camoufox /home/node/.cache/camoufox

# Copy built assets and runtime source code.
COPY --from=client-build /app/orchestrator/dist ./orchestrator/dist
COPY --from=docs-build /app/docs-site/build ./orchestrator/dist/docs
COPY shared ./shared
COPY orchestrator ./orchestrator
COPY visa-sponsor-providers ./visa-sponsor-providers
COPY extractors/adzuna ./extractors/adzuna
COPY extractors/ats-boards ./extractors/ats-boards
COPY extractors/avature ./extractors/avature
COPY extractors/bofa ./extractors/bofa
COPY extractors/firecrawl-careers ./extractors/firecrawl-careers
COPY extractors/glassdoor ./extractors/glassdoor
COPY extractors/hiringcafe ./extractors/hiringcafe
COPY extractors/icims ./extractors/icims
COPY extractors/jobspy ./extractors/jobspy
COPY extractors/phenom ./extractors/phenom
COPY extractors/startupjobs ./extractors/startupjobs
COPY extractors/successfactors ./extractors/successfactors
COPY extractors/talentbrew ./extractors/talentbrew
COPY extractors/workday ./extractors/workday
COPY extractors/workingnomads ./extractors/workingnomads

# Create writable runtime paths for the non-root user: the data directory,
# server logs (written relative to the orchestrator cwd), and each extractor's
# storage/ scratch directory (dataset output and JobSpy imports).
RUN set -eux; \
    mkdir -p /app/data/pdfs /app/orchestrator/logs; \
    chown -R node:node /app/data /app/orchestrator/logs; \
    for dir in /app/extractors/*/; do \
        mkdir -p "${dir}storage"; \
        chown node:node "${dir}"; \
        chown -R node:node "${dir}storage"; \
    done

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:3001/health || exit 1

WORKDIR /app/orchestrator
CMD ["sh", "-c", "npx tsx src/server/db/migrate.ts && npm run start"]

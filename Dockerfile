# TimTech — bot hosting.
#
# This image runs the platform *and*, with RUNTIME=local, the customer bots
# themselves as child processes. That means it needs the toolchains those bots
# are written in, which is why it is a Debian slim image rather than Alpine:
# npm packages with native builds (better-sqlite3 included) fall over on musl
# far too often to be worth the smaller image.
#
#   docker build -t timtech .
#   docker run -d --name timtech -p 3000:3000 -p 26000-26100:26000-26100 \
#     -v timtech-data:/app/data --env-file .env timtech

# ── build: compile native modules once, in a layer we throw away ──────────
FROM node:22-bookworm-slim AS build

WORKDIR /app

# better-sqlite3 has to be compiled; these are only needed here.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev


# ── runtime ───────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# git      — the "connect a repository" deploy path
# python3  — so customers can host Python bots
# p7zip    — so uploaded .7z and .rar archives can be opened
# tini     — reaps the bot processes the supervisor spawns, so a crashed bot
#            does not leave a zombie behind
RUN apt-get update && apt-get install -y --no-install-recommends \
      git python3 python3-pip p7zip-full ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY tools ./tools

# The database and every bot workspace live here. Mount a volume over it or
# the platform loses all of its state when the container is replaced.
RUN mkdir -p /app/data/bots
VOLUME ["/app/data"]

EXPOSE 3000
# The range bots are assigned from — keep it in step with PORT_RANGE_* in .env.
EXPOSE 26000-26999

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini as PID 1: the supervisor spawns child processes, and something has to
# reap them. Without it, stopped bots linger as zombies.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/server.js"]

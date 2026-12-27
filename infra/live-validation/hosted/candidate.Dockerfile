# Candidate backend of hosted validation. Railway builds this file from the reviewed controller commit, and the
# file itself fetches one exact public candidate commit. Candidate code runs in the "build" stage only, without
# any credential, and cannot change what the trusted stages record about it.
FROM node:24.18.1-alpine@sha256:f70403e87646dc51b45295f4b8b70cdad0b63d2297c4c9899119b03f7af7a6b3 AS base
RUN test "$(node -p process.versions.node)" = "24.18.1" && test "$(npm --version)" = "11.16.0" && \
  apk add --no-cache git openssl python3 py3-jsonschema

# Isolated import dependencies of the console. No candidate scripts, credentials or hardware packages.
FROM base AS console
RUN apk add --no-cache py3-pip && \
  python3 -m pip install --no-cache-dir --only-binary=:all: --target /console-libs \
    openai==3.76.1 tenacity==9.2.1 rich==15.0.0 python-dotenv==1.2.5 packaging==26.4

FROM base AS source
ARG ARCANOS_VALIDATION_CANDIDATE_SHA
RUN test "${#ARCANOS_VALIDATION_CANDIDATE_SHA}" = 40 && \
  case "$ARCANOS_VALIDATION_CANDIDATE_SHA" in *[!0-9a-f]*) exit 1 ;; esac && \
  git init --quiet /source && git -C /source remote add origin https://github.com/pbjustin/Arcanos.git && \
  git -C /source fetch --quiet --depth=1 --no-tags origin "$ARCANOS_VALIDATION_CANDIDATE_SHA" && \
  git -C /source checkout --quiet --no-overwrite-ignore --detach "$ARCANOS_VALIDATION_CANDIDATE_SHA" && \
  test "$(git -C /source rev-parse HEAD)" = "$ARCANOS_VALIDATION_CANDIDATE_SHA" && \
  mkdir /proof && git -C /source rev-parse 'HEAD^{tree}' > /proof/tree

# The client comes directly from the verified tree, never from a candidate build hook.
# Profiles without a transport fixture can still run the original container checks.
RUN mkdir /client && if test -f /source/tests/fixtures/daemon_core_client.py; then \
  mkdir -p /client/daemon-python /client/tests/fixtures /client/config && \
  cp /source/config/cli-policy.json /client/config/ && \
  cp -R /source/daemon-python/arcanos /client/daemon-python/ && \
  cp /source/tests/fixtures/daemon_core_client.py /client/tests/fixtures/; fi

FROM base AS build
ARG ARCANOS_VALIDATION_CANDIDATE_SHA
COPY --from=source /source /app
WORKDIR /app
RUN export CI=true RAILWAY_GIT_COMMIT_SHA="$ARCANOS_VALIDATION_CANDIDATE_SHA" && \
  npm ci --include=dev --no-audit --no-fund && npm run build && rm -rf /app/.git

# Trusted again: measure what the candidate's build left behind, with the controller's code and a clean Node.js.
FROM node:24.18.1-alpine@sha256:f70403e87646dc51b45295f4b8b70cdad0b63d2297c4c9899119b03f7af7a6b3 AS trusted
ARG RAILWAY_GIT_COMMIT_SHA
ARG ARCANOS_VALIDATION_CANDIDATE_SHA
WORKDIR /opt/arcanos
COPY examples/live-validation/hosted-core-daemon-foundation.json examples/live-validation/hosted-core-daemon-fern.json ./examples/live-validation/
COPY src/liveValidationCoreHonestyContract.json src/liveValidationDaemonDeliveryContract.json ./src/
COPY scripts/live-validation-bootstrap.mjs scripts/live-validation-budget.mjs scripts/live-validation-checks.mjs scripts/live-validation-core-policy.mjs \
  scripts/live-validation-egress.mjs scripts/live-validation-startup.mjs scripts/live-validation-suites.mjs scripts/live-validation-hosted-suite.mjs \
  scripts/live-validation-hosted-authorization.mjs scripts/live-validation-hosted-build.mjs \
  scripts/live-validation-hosted-candidate.mjs scripts/live-validation-hosted-contract.mjs scripts/live-validation-hosted-egress.mjs \
  scripts/live-validation-hosted-core-daemon.mjs scripts/live-validation-hosted-daemon-fern.mjs scripts/live-validation-hosted-python-driver.mjs \
  scripts/live-validation-hosted-guard.mjs scripts/live-validation-hosted-ingress.mjs scripts/live-validation-hosted-ledger.mjs \
  scripts/live-validation-hosted-profiles.mjs scripts/live-validation-hosted-synthetic.mjs scripts/live-validation-hosted-wire.mjs \
  scripts/live-validation-target.mjs scripts/start-live-validation-hosted.mjs ./scripts/
COPY --from=source /proof/tree /proof/tree
COPY --from=build /app /candidate
RUN mkdir -p /opt/validation && \
  node scripts/live-validation-hosted-build.mjs trusted /opt/validation/trusted.json "$RAILWAY_GIT_COMMIT_SHA" /opt/arcanos && \
  node scripts/live-validation-hosted-build.mjs candidate /opt/validation/candidate.json "$RAILWAY_GIT_COMMIT_SHA" /candidate \
    "$ARCANOS_VALIDATION_CANDIDATE_SHA" "$(cat /proof/tree)" && \
  chmod -R a-w /opt/arcanos /opt/validation

FROM node:24.18.1-alpine@sha256:f70403e87646dc51b45295f4b8b70cdad0b63d2297c4c9899119b03f7af7a6b3
# A suite needs Git, to prove which commit it tests, and tini, to collect the processes that its commands leave behind.
RUN apk add --no-cache git tini openssl python3 py3-jsonschema py3-requests postgresql18-client
COPY --from=console --chown=root:root /console-libs /opt/console-libs
RUN python3 -I -B -c "import sys; sys.path.insert(0, '/opt/console-libs'); import openai, rich, tenacity, dotenv, sqlite3, termios, packaging.version; from referencing import Registry, Resource"
COPY --from=source --chown=root:root /client /client
COPY --from=build --chown=root:root /app /app
COPY --from=trusted --chown=root:root /opt /opt
# The history of that one commit, as the trusted stage fetched it. The candidate's build could not change it, and the
# backend does not find it in its own directory.
COPY --from=source --chown=root:root /source/.git /opt/candidate-git
RUN test ! -e /app/.git && chmod -R a-w /app /client
ENV NODE_ENV=production TZ=UTC
WORKDIR /opt/arcanos
# The launcher starts as root only to start the backend as another user. Then it drops its own rights as well.
CMD ["node", "scripts/start-live-validation-hosted.mjs"]

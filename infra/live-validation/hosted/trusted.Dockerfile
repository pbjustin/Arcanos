# Provider guard and ingress of hosted validation. Railway builds this from the reviewed controller commit.
# The image holds Node.js and the listed files. It installs no package and contains no candidate code.
FROM node:24.18.1-alpine@sha256:f70403e87646dc51b45295f4b8b70cdad0b63d2297c4c9899119b03f7af7a6b3
# The commit is public build metadata. No secret is declared here, so none can reach a layer.
ARG RAILWAY_GIT_COMMIT_SHA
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
RUN test "$(node -p process.versions.node)" = "24.18.1" && mkdir -p /opt/validation /data && \
  node scripts/live-validation-hosted-build.mjs trusted /opt/validation/trusted.json "$RAILWAY_GIT_COMMIT_SHA" /opt/arcanos && \
  chmod -R a-w /opt/arcanos /opt/validation
ENV NODE_ENV=production TZ=UTC
# The process starts as root because Railway mounts a volume for root. It takes over the ledger's directory and
# then drops to the unprivileged user before it opens the ledger, reads the network or sees a request.
CMD ["node", "scripts/start-live-validation-hosted.mjs"]

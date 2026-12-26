# Disposable management process. No candidate build, project install, secrets or HTTP listener.
FROM node:24.18.1-alpine@sha256:f70403e87646dc51b45295f4b8b70cdad0b63d2297c4c9899119b03f7af7a6b3
RUN apk add --no-cache git ca-certificates && \
  wget -q -O /tmp/railway.tgz https://github.com/railwayapp/cli/releases/download/v5.91.2/railway-v5.91.2-x86_64-unknown-linux-musl.tar.gz && \
  echo 'eac856867cad046f08f02bf6e5ae009cd483fd0fd36a68033d0ec05de97403d9  /tmp/railway.tgz' | sha256sum -c - && \
  tar -xzf /tmp/railway.tgz -C /usr/local/bin railway && rm /tmp/railway.tgz && \
  test "$(node --version)" = v24.18.1 && test "$(npm --version)" = 11.16.0 && railway --version
USER node
WORKDIR /home/node
ARG RAILWAY_GIT_COMMIT_SHA
RUN git init -q controller && cd controller && git remote add origin https://github.com/pbjustin/Arcanos.git && \
  git fetch --quiet --depth=1 --no-tags origin "$RAILWAY_GIT_COMMIT_SHA" && \
  git checkout --quiet --no-overwrite-ignore --detach "$RAILWAY_GIT_COMMIT_SHA" && \
  test "$(git rev-parse HEAD)" = "$RAILWAY_GIT_COMMIT_SHA" && test -z "$(git status --porcelain)"
WORKDIR /home/node/controller
ENV NO_COLOR=1
CMD ["timeout","-s","TERM","-k","180","2700","node","scripts/live-validation-hosted-operator.mjs"]

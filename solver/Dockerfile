# syntax=docker/dockerfile:1
# The PackingSolver image (ADR 0009, ADR 0010): the guillotine solver, built from one pinned
# upstream commit (Solver Version Pin) and nothing else. The solver-image workflow builds it when
# the pin changes and pushes it to GHCR as ghcr.io/avi-e-koenig/shearpath-solver:<commit>;
# solver-worker's image copies the binary out of it, so no worker build compiles C++.
#
# To try another commit locally, under its own tag so the pinned image stays:
#   docker build --build-arg PACKINGSOLVER_COMMIT=<sha> -t shearpath-solver:<sha> solver
# To adopt one, change the default below, COMMIT in benchmarks/public/fetch.sh and the demo's
# pinned solverCommit together (checks/solver-pin.test.ts keeps them equal), then rerun the
# benchmarks and compare (vault: Solver Version Pin). The build needs the commit to exist upstream.
ARG PACKINGSOLVER_COMMIT=43e3071eb34a06451f9823452b581f77d537359e

FROM debian:trixie AS build
ARG PACKINGSOLVER_COMMIT
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake git ca-certificates xz-utils unzip \
    && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/fontanf/packingsolver.git /src \
    && git -C /src checkout ${PACKINGSOLVER_COMMIT}
WORKDIR /src
# Bounded on purpose: a bare --parallel means unlimited make jobs, and each compile job of this
# template-heavy C++ can take 1 GB or more.
ARG BUILD_JOBS=2
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DPACKINGSOLVER_BUILD_TEST=OFF -DPACKINGSOLVER_USE_CLP=OFF \
    && cmake --build build --config Release --parallel ${BUILD_JOBS} --target PackingSolver_rectangleguillotine_main \
    && cp "$(find build -type f -name 'packingsolver_rectangleguillotine' -perm -u+x | head -1)" /usr/local/bin/ \
    && strip /usr/local/bin/packingsolver_rectangleguillotine

FROM debian:trixie-slim
ARG PACKINGSOLVER_COMMIT
# The commit is the image's identity: solver-worker records it with every candidate.
#   docker inspect -f '{{ index .Config.Labels "packingsolver.commit" }}' <image>
LABEL packingsolver.commit=${PACKINGSOLVER_COMMIT} \
      org.opencontainers.image.source=https://github.com/Avi-E-Koenig/shearpath \
      org.opencontainers.image.description="PackingSolver's rectangle guillotine solver at a pinned commit"
COPY --from=build /usr/local/bin/packingsolver_rectangleguillotine /usr/local/bin/
# Fails the build if the binary needs a library the slim image lacks.
RUN ldd /usr/local/bin/packingsolver_rectangleguillotine
ENTRYPOINT ["packingsolver_rectangleguillotine"]

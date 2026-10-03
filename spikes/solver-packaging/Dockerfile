# Spike (issue #26): can PackingSolver's guillotine solver run in a small container?
FROM debian:trixie AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake git ca-certificates xz-utils unzip \
    && rm -rf /var/lib/apt/lists/*
ARG PACKINGSOLVER_COMMIT=43e3071eb34a06451f9823452b581f77d537359e
RUN git clone https://github.com/fontanf/packingsolver.git /src \
    && git -C /src checkout ${PACKINGSOLVER_COMMIT}
WORKDIR /src
# Bounded on purpose: a bare --parallel means unlimited make jobs, which exhausted
# a 10 GB WSL2 VM. Each compile job of this template-heavy C++ can take 1 GB+.
ARG BUILD_JOBS=2
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DPACKINGSOLVER_BUILD_TEST=OFF -DPACKINGSOLVER_USE_CLP=OFF \
    && cmake --build build --config Release --parallel ${BUILD_JOBS} --target PackingSolver_rectangleguillotine_main \
    && cp "$(find build -type f -name 'packingsolver_rectangleguillotine' -perm -u+x | head -1)" /usr/local/bin/ \
    && strip /usr/local/bin/packingsolver_rectangleguillotine

FROM debian:trixie-slim
COPY --from=build /usr/local/bin/packingsolver_rectangleguillotine /usr/local/bin/
RUN ldd /usr/local/bin/packingsolver_rectangleguillotine
ENTRYPOINT ["packingsolver_rectangleguillotine"]

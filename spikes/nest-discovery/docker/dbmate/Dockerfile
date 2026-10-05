FROM ghcr.io/amacneil/dbmate:2.36.0 AS dbmate

FROM postgres:18
COPY --from=dbmate /usr/local/bin/dbmate /usr/local/bin/dbmate
ENTRYPOINT ["dbmate"]

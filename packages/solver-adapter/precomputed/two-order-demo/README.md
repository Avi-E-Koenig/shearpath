# Two-order demo instance

The Two-Order Guillotine Scenario as PackingSolver sees it: two 1000 × 1500 mm sheets, 8 panels of 500 × 500 mm (O-101) and 6 blanks of 300 × 500 mm (O-102), in solver units of 0.1 mm (`SOLVER_UNITS_PER_MM`).

`certificate.csv` is PackingSolver's answer, from the image pinned at commit `43e3071` (`solver/Dockerfile`; `docker build -t shearpath-solver solver`):

```shell
docker run --rm -v "$PWD":/work shearpath-solver --items /work/items.csv --bins /work/bins.csv \
  --objective bin-packing --cut-thickness 0 --certificate /work/certificate.csv --time-limit 5 \
  --verbosity-level 0 --linear-programming-solver highs
```

Sheet 1 holds 6 panels; sheet 2 holds 2 panels, 6 blanks and one 1000 × 100 mm scrap strip ([ADR 0009](../../../../docs/adr/0009-precomputed-demo-layout-with-live-resolve.md)).

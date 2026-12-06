# Solver certificates with kerf and edge trim

PackingSolver's answers for the two-order demo (8 panels of 500 × 500 mm, 6 blanks of 300 × 500 mm, rotation allowed, ten 1000 × 1500 mm sheets, 3 stages), from the image pinned at commit `43e3071` (`solver/Dockerfile`), with the input `solverInput` writes:

- `two-order-kerf-3-trim-10.csv`: kerf 3 mm (`--cut-thickness 30`), edge trim 10 mm (`100` in each trim column of `bins.csv`).
- `two-order-kerf-3-trim-10-vertical.csv` and `two-order-kerf-3-trim-10-horizontal.csv`: the same with `--first-stage-orientation vertical` and `horizontal` in place of `any`. The trim's tree shape is the same for every orientation.
- `two-order-kerf-3.csv`: kerf 3 mm, no edge trim (`0` in each trim column).

```shell
docker run --rm -v "$PWD":/w -w /w --entrypoint packingsolver_rectangleguillotine \
  ghcr.io/avi-e-koenig/shearpath-solver:43e3071eb34a06451f9823452b581f77d537359e \
  --items items.csv --bins bins.csv --certificate certificate.csv --objective bin-packing \
  --number-of-stages 3 --first-stage-orientation any --cut-thickness 30 --time-limit 3 \
  --verbosity-level 1 --linear-programming-solver highs
```

How the solver writes them, which validation (`validate-layout.ts`) relies on:

- Slices of one cut lie a kerf apart. The last slice may end flush with its parent: no kerf follows it.
- With a trim, the sheet node (depth 0, no parent) has the left and bottom trim strips as children (waste, depth -1) and one trimmed sheet node (depth 0) from the trim to the sheet's far edges. The right and top trims fall to waste inside it, a kerf after the last piece, so the trim includes the trim cut's kerf.
- With trim columns of 0 the tree is the untrimmed one: no strips, no trimmed sheet node.

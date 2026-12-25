# Live demo

The website carries a live demo of UPC under `/demo/`: the portal frontend of this repository, built as it is,
with a small script in front of it that answers every `/api` request from recorded sample data. There is no
backend, nothing is saved, and all names, addresses and values are invented.

- `data.json`: the recorded answers of a sample homelab (3 nodes, 8 guests, Ceph, a backup server), keyed by
  request. `{{VERSION}}` and `{{REPO}}` are filled in by the build.
- `shim.js`: replaces `fetch`, `XMLHttpRequest` and `WebSocket` for `/api`, keeps theme and language for the
  visit, and brings an invented shell and a few sample files for the console and the file manager.
- `../scripts/build-demo.mjs`: builds the frontend into `website/dist/demo` (part of `npm run build`).
  It needs the dependencies of `frontend/`. `SKIP_DEMO=1 npm run build` leaves the demo out.

When the portal gains a page or an API answer changes shape, `data.json` has to be recorded again, otherwise
the new page shows up empty in the demo.

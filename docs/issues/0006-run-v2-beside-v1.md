# Run v2 beside v1 on a copy of the Spaces

**Type**: HITL — the owner Deploys on the Host.

## Why

Before a Switch, v2 has to be lived with. It runs alongside v1 on a copy of the Spaces, never the real
ones (`docs/adr/0002`: two writers on one Space is not supported).

## What to build

- `Dockerfile` and `compose.yml` in v1's shape: tailnet-only port binding, env file named at Deploy,
  container `minerva2`, a different port from v1.
- `npm run deploy` naming `~/Documents/host-only/secrets/minerva2.env`.
- A note of what the owner runs on the Host, in this order: copy the Spaces root, create the env file,
  Deploy.

## Acceptance criteria

- [ ] The owner opens v2 from macbook-new and a phone over the tailnet, on a copied Space.
- [ ] A `docker restart minerva2` in the middle of a Turn loses nothing the owner can see.
- [ ] Container memory is noted here, because the Host has 8 GB and is already running v1.
- [ ] v1 is untouched throughout.

## Blocked by

- 0002
- 0003

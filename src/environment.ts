/**
 * The Execution Environment (docs/adr/0003).
 *
 * Pi Durable's Node environment with the Space as its working directory. It is
 * **not fenced yet**: that is docs/issues/0003, which moves v1's fence in here.
 * Until then the only tools a Conversation has are `read` and `write`
 * (`src/extensions.ts`), and nothing but tests run it.
 */

import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

import type { EnvironmentFor } from "./seams.ts";

export const nodeEnvironmentFor: EnvironmentFor = (space) => () => new NodeExecutionEnv({ cwd: space.dir });

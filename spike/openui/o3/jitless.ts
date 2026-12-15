// Imported first: zod probes `new Function` once, at the first schema it builds, unless jitless.
// Under Lokkit's CSP that probe is reported as a violation even though zod catches it.
import { z } from "zod/v4";
z.config({ jitless: true });

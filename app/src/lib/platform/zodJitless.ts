/**
 * zod 4 probes for `new Function` the first time it parses an object, to
 * compile fast parsers. The app's CSP has no `'unsafe-eval'`, so the probe
 * fails (zod then parses without it) and logs a CSP violation every launch.
 * `jitless` skips the probe. Imported first in `main.tsx`.
 */
import { config } from "zod";

config({ jitless: true });

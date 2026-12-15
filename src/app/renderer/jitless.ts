// zod must never test for `eval`: the CSP has no 'unsafe-eval', and zod's test (a `new Function`)
// would be reported as a violation. Set before any module that builds a zod schema is evaluated, so
// this file is imported first, by main.tsx (probe O3, spike/openui/CHECKLIST.md).
import { z } from "zod/v4";

z.config({ jitless: true });

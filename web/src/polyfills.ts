// The gno.land JS client uses Node's Buffer; browsers need it provided.
import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;

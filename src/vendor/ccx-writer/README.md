# Browser integration of ccx-writer-ts 0.2.0

Source supplied by the user: `D:\XListCom\CcxWriterTs\TypeScript`, copied on
2026-10-04. The source directory was read only. Original TypeScript source and
package metadata are preserved under `upstream/`; the upstream LICENSE and
NOTICE are included unchanged here. Copyright and licensing: AGPL-3.0-or-later,
derived from UniConvertor 2.0 / Ihor E. Novikov and SharkFoto; see NOTICE.

`browser.ts` is the application entry point. `core/` contains the original
conversion algorithm with explicit `Buffer` imports from `buffer/index.js` added
to modules which use it. Five buffer writes explicitly pass the existing
default offset zero, and the UTF-8 byte-slice helper uses the polyfill's typed
Buffer.slice method (the same shared-byte view), for its TypeScript declarations.
The adapter accepts a string and requires packed
32-bit output with a paper size in mm; it calls the original SVG parser,
page normalization and CMX writer directly. There is no global Buffer patch,
file access, process invocation, network request or external converter in the
browser dependency graph. Node-only CLI, file and preprocessing entry points
are preserved under `upstream/` and are not imported by the browser adapter.

Dependencies are fixed in the application package-lock.json: pako 2.1.0,
@xmldom/xmldom 0.8.11 and buffer 6.0.3. pako is deliberately fixed to preserve
the upstream compressed bytes. To rebuild the modified application, run
`npm ci` then `npm run build` at the application source root.

The resulting `.cdr` contains RIFF/CDRX compressed CMX/CCX exchange data,
**not a modern native CorelDRAW CDR/ZIP document**. It is intended for vector
cut paths. Text and bitmaps are unsupported, curves retain the upstream
limits, and circle/ellipse curves use the original cubic approximation.
Explicit page dimensions preserve artwork scale and top-left placement.

Application integration changes were made on 2026-10-04. Complete corresponding
converter source and licensing are shipped with the local application. Keep
LICENSE, NOTICE, this change description and source when redistributing.

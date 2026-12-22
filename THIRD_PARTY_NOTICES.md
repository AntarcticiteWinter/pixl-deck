# Third-Party Notices

PixlDeck is an unofficial fan-made tool. It is not affiliated with, endorsed by, or sponsored by
Nintendo. Amiibo is a trademark of Nintendo.

## Mochi (MochiNest)

The BLE transport, command queue, chunk reassembly and MTU probing logic in
`src/services/ble/pixlClient.ts` and the protocol layout in `src/services/ble/protocol.ts` are
adapted from:

- Repository: https://github.com/tasken/Mochi
- Copyright 2026 Tasken
- License: MIT

```
MIT License

Copyright 2026 Tasken

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## pixl.js

Protocol facts (UUIDs, frame layout, VFS command numbers, metadata TLV types, path limits) were
verified against the firmware sources at https://github.com/solosky/pixl.js. No firmware source
code is bundled in this project.

## AmiiboAPI

Catalog data is fetched at runtime from the active community API at https://amiiboapi.org/
(https://github.com/8bitDream/AmiiboAPI, MIT License). Character artwork is loaded from the URLs
returned by that API and remains the property of its respective rights holders.

## Other libraries

- Vue 3 — MIT
- Vite — MIT
- Tailwind CSS — MIT
- idb — ISC
- JSZip — MIT or GPL-3.0 (used under MIT)
- lucide-vue-next — ISC

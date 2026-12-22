# Third-Party Notices

PixlDeck is an unofficial fan-made tool. It is not affiliated with, endorsed by, or sponsored by
Nintendo. Amiibo is a trademark of Nintendo.

## License Boundary

PixlDeck's original code and the project as a whole are licensed under the **PolyForm
Noncommercial License 1.0.0** (full text in `LICENSE`;
https://polyformproject.org/licenses/noncommercial/1.0.0).

The third-party components listed below remain licensed under their **original licenses** (for
example, Mochi and maboii.js are MIT-licensed). Nothing in the PolyForm Noncommercial license
replaces, restricts, or modifies those third-party license terms. The curated Chinese reward
content in `src/data/rewards_zh.json` is additionally provided under CC BY-NC-SA 4.0
(https://creativecommons.org/licenses/by-nc-sa/4.0/).

Required Notice: Copyright 2026 AntarcticiteWinter (https://github.com/AntarcticiteWinter/pixl-deck)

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

Protocol facts (UUIDs, frame layout, VFS command numbers, metadata TLV types, path limits, the
AmiiboLink V1/V2 framing and read-write slot `/amiibolink/99.bin`, and the built-in Amiibo
Database slot folder `/amiibo/data/%02d.bin`) were verified against the firmware sources and
public protocol documentation at https://github.com/solosky/pixl.js, which is licensed under GNU
GPL v2.0. Only protocol specifications and observable behavior were referenced; the protocol
clients in this project (`src/services/ble/pixlClient.ts`, `src/services/ble/amiibolink.ts`) were
implemented independently in TypeScript, and no pixl.js source code is copied, adapted, or
bundled in this project.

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

## maboii.js

The pure-browser NTAG215 signing/encryption implementation in
`src/services/amiibo/keyGenerator.ts` is a WebCrypto adaptation of the algorithm and data layout
used by maboii.js (itself a port of socram8888/amiitool):

- Repository: https://github.com/Entrivax/maboii.js
- License: MIT
- Copyright (c) 2015-2017 Marcos Del Sol Vives
- Copyright (c) 2016 javiMaD
- Copyright (c) 2016 Michael Armbruster
- Copyright (c) 2019 Entrivax (<entrivax@gmail.com>)

```
MIT License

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

## amiitool / pixl.js amiitool component

Plaintext layout for generated NTAG215 cards and HMAC/AES-CTR packet layout were verified against
the MIT-licensed amiitool component bundled with pixl.js
(https://github.com/socram8888/amiitool, https://github.com/solosky/pixl.js):

- Copyright (c) 2020-2021 nitz — chris marc dailey (https://cmd.wtf)
- Copyright (c) 2015-2017 Marcos Del Sol Vives
- Copyright (c) 2016 javiMaD
- SPDX-License-Identifier: MIT

## Security note

No `key_retail.bin`, no retail keys, and no `.bin` card dumps are included, hosted, linked, or
committed in this repository. Self-tests use only all-zero or synthetic fake keys generated in the
test script itself.

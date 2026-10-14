# Traditional measurements

The current shared traditional/serverless contract, byte accuracy, HTTP-attempt
observation, CPU/RAM limits, browser runner and export commands are documented in
[the monorepo measurement guide](../../../docs/measurements.md).

`measurement-example.jsonl` is an actual offline run of:

```sh
npm run build:shared
node --import tsx apps/traditional/scripts/measurement-example.ts
```

It uses the traditional handler, real session verification/multipart parser and
OpenAI SDK with mocked fetch, PDF and rate-limit services. There are SDK operations
but no real outbound HTTP attempts in this offline example. Its timings are not
production performance. The browser/transport fixture tests in the shared guide
exercise real local HTTP transport and actual Chrome separately.

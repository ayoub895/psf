# Build required before deployment

The source code in this package includes the 6 December 2026 repairs. The bundled `dist/` directory was inherited from the uploaded 5 December ZIP and was not rebuilt because dependency installation (`npm ci`) could not complete in the preparation environment.

Before deploying, run from the project root:

```bash
npm ci
npm run build
npm run verify:release
```

Do not deploy the inherited `dist/` folder before rebuilding it from the updated source.

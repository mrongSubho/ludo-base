// WebCrypto global type aliases for `packages/client` typechecking without `"dom"` lib.
// Placed outside `src/` so `apps/web` (which includes `"dom"`) never sees duplicate declarations.
type CryptoKey = import('node:crypto').webcrypto.CryptoKey;
type CryptoKeyPair = import('node:crypto').webcrypto.CryptoKeyPair;
type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey;

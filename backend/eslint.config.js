import { createConfig } from "@leadbase/config/eslint";

// Standalone operator pilot is outside the backend TypeScript project.
export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  { ignores: ["apify-pilot.mts"] },
];

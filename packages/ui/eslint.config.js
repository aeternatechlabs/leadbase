import { createConfig } from "@leadbase/config/eslint";
import globals from "globals";

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  { languageOptions: { globals: globals.browser } },
];

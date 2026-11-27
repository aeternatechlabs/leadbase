import { createConfig } from "@leadbase/config/eslint";

export default createConfig({
  tsconfigRootDir: import.meta.dirname,
  ignores: ["src/generated/**", "prisma/**", "prisma7.config.ts"],
});

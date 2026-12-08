import type { MiniAppSigningResult } from "../../src/sdk/miniAppRuntime";

export const sdk: {
  signing: {
    open(account?: string): Promise<MiniAppSigningResult>;
  };
};

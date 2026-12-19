import { PRODUCT_FLEET_ADDITIONS } from "../instance-fleets.ts";

export const syntheticFleetDefaults = Object.fromEntries(
  Object.keys(PRODUCT_FLEET_ADDITIONS).map((id) => [id, { driver: "not-a-real-driver" }]),
);

export const offlineProviderEnvironment = {
  KOMABOT_TEST_SEALED_PATH: "1",
  KOMABOT_DISABLE_MODEL_MANIFEST_FETCH: "1",
};

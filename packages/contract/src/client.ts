import * as HttpApiClient from "effect/http-api/HttpApiClient";
import { PigeonApi } from "./api.ts";

export const makePigeonClient = (baseUrl?: string) =>
  HttpApiClient.make(PigeonApi, {
    baseUrl,
  });

import { PigeonApi } from "@pigeon/contract";
import { fromApi } from "effect/http-api/OpenApi";
import { generate } from "orval";

await generate({
  input: { target: { ...fromApi(PigeonApi) } },
  output: {
    client: "zod",
    target: "apps/web/src/lib/schemas.generated.ts",
    override: {
      zod: {
        version: 4,
        variant: "mini",
        generateReusableSchemas: true,
        generate: { param: false, query: false, body: false, header: false },
      },
    },
  },
});

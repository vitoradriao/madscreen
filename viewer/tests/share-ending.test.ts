import { test } from "node:test";
import assert from "node:assert/strict";
import { endingDisplay } from "../../apps/madscreen-app/src/share-ending";
test("apresenta estado e contagem fornecidos pelo engine", () => {
  assert.equal(endingDisplay(null).text, "");
  const ending = {state:"ending" as const, deadlineMs: 6000};
  assert.equal(endingDisplay(ending, 1000).seconds, "5 s");
  assert.equal(endingDisplay(ending, 5999).seconds, "1 s");
  assert.equal(endingDisplay({state:"ended", deadlineMs:null}).actionable, false);
  assert.equal(endingDisplay({state:"failed", deadlineMs:null}).action, "Tentar novamente");
});

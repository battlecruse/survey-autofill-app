import assert from "node:assert/strict";
import test from "node:test";
import { explainFetchError } from "../src/lib/forms.ts";

test("드라이브와 설문 네트워크 오류는 한국어로 바뀐다", () => {
  assert.equal(explainFetchError(new TypeError("Failed to fetch"), "실패"), "인터넷 연결을 확인하고 다시 시도해 주세요.");
  assert.equal(explainFetchError(new TypeError("NetworkError when attempting to fetch resource."), "실패"), "인터넷 연결을 확인하고 다시 시도해 주세요.");
  assert.equal(explainFetchError(new Error("로그인이 만료됐어요. 다시 로그인한 뒤 만들어 주세요."), "실패"), "로그인이 만료됐어요. 다시 로그인한 뒤 만들어 주세요.");
});

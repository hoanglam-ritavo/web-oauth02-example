import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProfile } from "../src/auth/profile.js";
import { profileFields } from "./profile-fixture.js";

const subject = "12345678-1234-4123-8123-123456789012";
const userinfo = () => ({
  _id: subject, name: "Nguyễn An", email: "an@example.invalid",
  employee_id: null, phone_number: null, is_developer: false,
  groups: "EMPLOYEE", ...profileFields(),
});

test("preserves provider values, strips unknown keys and owns all nested data", () => {
  const input = {
    ...userinfo(), secret: "excluded",
    position: {
      ...profileFields().position, extra: "excluded",
      parser: { ...profileFields().position.parser, extra: "excluded" },
    },
  };
  const result = parseProfile(input, subject);
  const { _id, ...expected } = userinfo();
  assert.deepEqual(result, { sub: _id, ...expected });
  assert.ok(result.position);
  assert.notEqual(result.position, input.position);
  assert.notEqual(result.position.parser, input.position.parser);
  assert.notEqual(result.position.parser.others, input.position.parser.others);
  input.position.parser.others.push("changed");
  input.position.parser.company = "changed";
  assert.deepEqual(result.position, expected.position);
});

test("accepts missing assignments as null and preserves inactive profile data", () => {
  const input = { ...userinfo(), groups: "CUSTOMER", active: false,
    learning_group_id: null, avatar: null, position: null, name: "", email: "" };
  const { _id, ...expected } = input;
  assert.deepEqual(parseProfile(input, subject), { sub: _id, ...expected });
});

test("accepts a position with a null department ID and preserves a string path verbatim", () => {
  const input = userinfo();
  const omitted = { ...input.position };
  Reflect.deleteProperty(omitted, "ids_path");
  assert.deepEqual(parseProfile({ ...input, position: omitted }, subject).position, { ...omitted, ids_path: null });
  for (const ids_path of [null, " 001/0042 "]) {
    const position = { ...input.position, ids_path };
    assert.deepEqual(parseProfile({ ...input, position }, subject).position, position);
  }
  assert.equal(parseProfile({ ...input, avatar: "" }, subject).avatar, "");
});

test("rejects missing or mistyped fields at every level", () => {
  const base = userinfo();
  const reject = (input: unknown) =>
    assert.throws(() => parseProfile(input, subject), /^Error: Invalid userinfo\.$/);
  for (const field of Object.keys(base).filter(field => field !== "_id")) {
    const missing = { ...base };
    Reflect.deleteProperty(missing, field);
    reject(missing);
    reject({ ...base, [field]: undefined });
    reject({ ...base, [field]: {} });
  }
  for (const field of ["text", "parser"]) {
    const position = { ...base.position };
    Reflect.deleteProperty(position, field);
    reject({ ...base, position });
  }
  for (const field of Object.keys(base.position.parser)) {
    const parser = { ...base.position.parser };
    Reflect.deleteProperty(parser, field);
    reject({ ...base, position: { ...base.position, parser } });
    for (const invalid of [undefined, null, 42, false, {}, ...(field === "others" ? [] : [[]])]) {
      reject({ ...base, position: {
        ...base.position, parser: { ...base.position.parser, [field]: invalid },
      } });
    }
  }
  for (const invalid of [null, false, "", "   "]) {
    reject({ ...base, position: { ...base.position, text: invalid } });
  }
  for (const invalid of [42, false, ["001/0042"]]) {
    reject({ ...base, position: { ...base.position, ids_path: invalid } });
  }
  for (const invalid of [[], ""]) {
    reject({ ...base, position: invalid });
    reject({ ...base, position: { ...base.position, parser: invalid } });
  }
  reject({ ...base, position: { ...base.position, parser: null } });
  for (const invalid of ["", [1], ["valid", null], [false], [{}]]) {
    reject({ ...base, position: {
      ...base.position, parser: { ...base.position.parser, others: invalid },
    } });
  }
  reject({ ...base, groups: "DEVELOPER" });
  reject({ ...base, active: "false" });
  reject({ ...base, is_developer: "false" });
  for (const invalid of ["42", 4.2, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    reject({ ...base, learning_group_id: invalid });
  }
});

test("requires the provider _id to match the verified JWT subject", () => {
  for (const input of [null, [], {}, { sub: subject }, { ...userinfo(), _id: "other" }]) {
    assert.throws(() => parseProfile(input, subject), /^Error: Userinfo subject mismatch\.$/);
  }
});

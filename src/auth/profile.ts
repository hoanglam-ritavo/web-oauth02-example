const positionCategories = [
  "group", "company", "department", "board", "region", "store",
  "warehouse", "factory", "workshop", "showroom", "center", "cafe",
] as const;

export type PositionParser = Record<typeof positionCategories[number], string> & {
  others: string[];
};

export interface Profile {
  sub: string;
  name: string;
  email: string;
  employee_id: string | null;
  phone_number: string | null;
  active: boolean;
  is_developer: boolean;
  groups: "EMPLOYEE" | "CUSTOMER" | "ENTERPRISE";
  learning_group_id: number | null;
  avatar: string | null;
  position: { text: string; ids_path: string | null; parser: PositionParser } | null;
}

export const validSubject = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsePosition(position: unknown): Profile["position"] {
  if (position === null) return null;
  if (
    !record(position) ||
    typeof position.text !== "string" || !position.text.trim() ||
    (position.ids_path != null && typeof position.ids_path !== "string") ||
    !record(position.parser)
  )
    throw new Error("Invalid userinfo.");
  const source = position.parser;
  if (
    !positionCategories.every(category => typeof source[category] === "string") ||
    !Array.isArray(source.others) ||
    !source.others.every((value: unknown) => typeof value === "string")
  )
    throw new Error("Invalid userinfo.");
  const parser = Object.fromEntries(
    positionCategories.map(category => [category, source[category]]),
  ) as Record<typeof positionCategories[number], string>;
  return {
    text: position.text,
    ids_path: position.ids_path ?? null,
    parser: { ...parser, others: [...source.others] },
  };
}

export function parseProfile(data: unknown, expectedSubject: string): Profile {
  if (!record(data) || data._id !== expectedSubject)
    throw new Error("Userinfo subject mismatch.");
  if (
    typeof data.name !== "string" ||
    typeof data.email !== "string" ||
    (data.employee_id !== null && typeof data.employee_id !== "string") ||
    (data.phone_number !== null && typeof data.phone_number !== "string") ||
    typeof data.active !== "boolean" ||
    typeof data.is_developer !== "boolean" ||
    (data.groups !== "EMPLOYEE" &&
      data.groups !== "CUSTOMER" &&
      data.groups !== "ENTERPRISE") ||
    (data.learning_group_id !== null &&
      (typeof data.learning_group_id !== "number" || !Number.isSafeInteger(data.learning_group_id))) ||
    (data.avatar !== null && typeof data.avatar !== "string")
  )
    throw new Error("Invalid userinfo.");
  return {
    sub: expectedSubject,
    name: data.name,
    email: data.email,
    employee_id: data.employee_id,
    phone_number: data.phone_number,
    active: data.active,
    is_developer: data.is_developer,
    groups: data.groups,
    learning_group_id: data.learning_group_id,
    avatar: data.avatar,
    position: parsePosition(data.position),
  };
}

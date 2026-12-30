export const HOST_ACTION_ID_PATTERN = "^[a-z][a-z0-9-]{0,31}\\.[a-z][a-z0-9-]{0,31}$";
export const MAX_HOST_ACTIONS = 32;

const hostActionId = new RegExp(HOST_ACTION_ID_PATTERN);

export function isHostActionId(value) {
  return typeof value === "string" && hostActionId.test(value);
}

export function isHostActionList(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HOST_ACTIONS) return false;
  const ids = new Set();
  for (const id of value) {
    if (!isHostActionId(id) || ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

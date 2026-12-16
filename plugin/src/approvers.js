// Who may answer hand-offs from the panel. Configured as a map: verified Control UI profile id -> name recorded as
// respondedBy. An empty map means any authenticated operator may answer (the gateway methods already require the
// operator.admin scope).
export const DEFAULT_APPROVER_NAME = "the operator";

export const normalizeApprovers = (m) => {
  const out = {};
  if (m && typeof m === "object") {
    for (const [id, name] of Object.entries(m)) if (id && typeof name === "string" && name.trim()) out[id] = name.trim().slice(0, 80);
  }
  return out;
};

export const approverOf = (o, approvers = {}, anyName = DEFAULT_APPROVER_NAME) => {
  const list = normalizeApprovers(approvers);
  const c = o?.client || {};
  const ids = [c.authenticatedUserProfile?.profileId, c.authenticatedUserProfile?.id, c.preparedSessionProfile?.profileId]
    .filter((x) => typeof x === "string" && x);
  if (!Object.keys(list).length) return anyName;
  const id = ids.find((x) => Object.hasOwn(list, x));
  return id ? list[id] : null;
};

export const paramsOf = (o) => (o?.params && typeof o.params === "object" ? o.params : o?.req?.params && typeof o.req.params === "object" ? o.req.params : {});

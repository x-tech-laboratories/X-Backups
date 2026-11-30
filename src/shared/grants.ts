// Which jobs and repositories a user is granted, as an admin sets them on the Users page: a list of { job } and
// { repository } grants, or null for everything. Kept beside the page, since define_app checks them with it.

// A grant on a job, or on a repository no job writes to.
export type Grant = { job: string } | { repository: string };

// Each grant once, in the order given.
export function distinct_grants(grants: Grant[]): Grant[] {
  const seen = new Set<string>();
  return grants.filter((grant) => {
    const key = "job" in grant ? `job\n${grant.job}` : `repository\n${grant.repository}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


// The grants as kept, each once, or null for everything; anything else is refused.
export function check_grants(value: unknown): Grant[] | null {
  if (value === null || value === undefined) return null;
  const is_grant = (item: unknown): item is Grant => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
    const keys = Object.keys(item);
    const [key] = keys;
    return keys.length === 1 && (key === "job" || key === "repository") && typeof (item as Record<string, unknown>)[key!] === "string";
  };
  if (!Array.isArray(value) || !value.every(is_grant)) {
    throw new Error('Grants must be a list of { "job": name } and { "repository": name }, or null for everything.');
  }
  return distinct_grants(value);
}

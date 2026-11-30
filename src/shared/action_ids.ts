// The names the route table offers its calls with, kept apart from the server so the page and define_app can read
// them; a test checks them against the server's own.

// Each action a repository target's page offers, as POST /api/repositories/:id/actions/<action> runs it.
export const action_ids = [
  "run_backup", "dry_run_backup", "prune_preview", "verify_restore", "restore_archive", "check_repo", "compact_repo",
  "prune_repo", "delete_archive", "break_lock", "purge_preview", "purge_excluded", "diff_archive",
] as const;

// Each kind of borg check check_repo runs.
export const check_kinds = ["all", "repository", "archives", "data", "extract"] as const;

// Each kind of config entry.
export const config_kinds = ["hosts", "repositories", "sources", "jobs"] as const;

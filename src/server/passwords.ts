// Password hashes from X-App, and the variable naming the file the owner's hash is kept in, which X-App's server reads:
// a bare hash, or an older version's one `name:hash` line, which still signs the owner in.

export { hash_password, verify_password } from "@x-tech-laboratories/x-app/server/passwords";

// The environment variable naming the hash file.
export const password_hash_variable = "X_BACKUPS_PASSWORD_HASH_FILE";

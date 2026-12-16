// Writes the owner's password hash to the file X_BACKUPS_PASSWORD_HASH_FILE points at, through X-App's hash-password
// command, which asks at a terminal or reads stdin so the password never lands in argv or shell history. Run it with
// `[file]`, or `<name> <file>` to give the name single sign-on or a trusted proxy knows the owner by.

import { hash_password_command } from "@x-tech-laboratories/x-app/server/hash_password";

import { password_hash_variable } from "./passwords.ts";

await hash_password_command(password_hash_variable);

# X-Backups as X-App's Nix lib builds it; the flake and shell.nix both read it.
{
  name = "x-backups";
  display_name = "X-Backups";
  env_prefix = "X_BACKUPS";
  src = ../.;
  description = "A platform for managing borg backups";
  module_description = "a web platform for managing borg backups";
  desktop_comment = "Borg backups on your servers";
  desktop_categories = [ "System" "Archiving" ];
  port = 7710;
  database_file = "x-backups.sqlite";
  sync_example = "https://backups.example.org/api/";
  # The server runs the built-in agent's commands when it works on its own host.
  sources = [ "src/agent" ];
  # The desktop app is a portal built by CI; no desktop package here.
  desktop = false;
}

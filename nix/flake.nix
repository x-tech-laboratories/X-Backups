{
  description = "X-Backups — a web platform for managing borg backups";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    x-app.url = "github:x-tech-laboratories/X-App";
  };

  outputs = { self, nixpkgs, flake-utils, x-app }:
    let
      app = import ./app.nix;
    in
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
      in
      {
        packages.default = x-app.lib.package pkgs app;
        packages.agent = pkgs.callPackage ./agent-package.nix { };
        packages.borg2 = pkgs.callPackage ./borg2.nix { };
        devShells.default = x-app.lib.shell pkgs app;
        devShells.android = x-app.lib.android_shell nixpkgs system;
      }
    ) // {
      # X-Backups' own module rather than X-App's, since it declares the hosts, repositories, sources and jobs it watches.
      nixosModules.default = import ./module.nix self;
      nixosModules.agent = import ./agent-module.nix self;
    };
}

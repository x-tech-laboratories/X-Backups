{
  description = "X-Backups — a web platform for managing borg backups";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    x-app.url = "github:x-tech-laboratories/X-App";
    # Not following nixpkgs: WPE-Node's binary cache has WPE WebKit built against its own, which takes hours to build.
    wpe-node = {
      url = "github:WPE-Node/wpe-node";
      inputs.flake-utils.follows = "flake-utils";
    };
  };

  outputs = { self, nixpkgs, flake-utils, x-app, wpe-node }:
    let
      app = import ./app.nix // { revision = self.rev or self.dirtyRev or null; };
    in
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
      in
      {
        packages.default = x-app.lib.package pkgs app;
        # The desktop portal on WPE-Node, the system WebKit in place of Electron: far less memory, and it draws on
        # Linux phones such as the PinePhone that Chromium cannot draw on. The Electron build stays CI's.
        packages.wpe-node = x-app.lib.wpe_node_package wpe-node pkgs app;
        packages.agent = pkgs.callPackage ./agent-package.nix { };
        packages.borg2 = pkgs.callPackage ./borg2.nix { };
        devShells.default = x-app.lib.shell pkgs app;
        devShells.android = x-app.lib.android_shell nixpkgs system;
      }
    ) // {
      # X-App's server module, with X-Backups' hosts, repositories, sources and jobs on top.
      nixosModules.default = {
        imports = [
          (x-app.lib.module self app)
          (import ./module.nix self)
        ];
      };
      nixosModules.agent = import ./agent-module.nix self;
    };
}

{
  lib,
  buildNpmPackage,
  importNpmLock,
  nodejs_24,
  makeWrapper,
}:

buildNpmPackage {
  pname = "x-backups-agent";
  version = (lib.importJSON ../package.json).version;

  src = lib.fileset.toSource {
    root = ../src;
    fileset = lib.fileset.unions [
      ../src/agent
      ../src/shared
    ];
  };

  nodejs = nodejs_24;
  # The agent has its own package.json in src/agent, on the X-App agent package alone, so a host gets none of the
  # server's or the pages' dependencies. Read from its package-lock.json, so there is no deps hash to keep in step.
  npmRoot = "agent";
  npmDeps = importNpmLock { npmRoot = ../src/agent; };
  npmConfigHook = importNpmLock.npmConfigHook;

  nativeBuildInputs = [ makeWrapper ];

  # The agent runs its .ts files as they are, so there is nothing to build.
  dontNpmBuild = true;

  # Node will not run .ts files from under a node_modules folder, so the agent lives in lib/x-backups-agent.
  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib/x-backups-agent/src
    cp -r agent/package.json agent/node_modules $out/lib/x-backups-agent/
    cp -r agent shared $out/lib/x-backups-agent/src/
    rm -rf $out/lib/x-backups-agent/src/agent/node_modules

    makeWrapper ${lib.getExe nodejs_24} $out/bin/x-backups-agent \
      --add-flags $out/lib/x-backups-agent/src/agent/main.ts

    runHook postInstall
  '';

  meta = {
    description = "The X-Backups agent, which runs borg on a host for the X-Backups server";
    license = lib.licenses.gpl3Plus;
    mainProgram = "x-backups-agent";
  };
}

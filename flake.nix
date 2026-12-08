{
  description = "Solaris dev env";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in
    {
      devShells = forAllSystems (
        pkgs:
        let

          node = pkgs.nodejs_24;
        in
        {
          default = pkgs.mkShell {
            packages = [
              node
              pkgs.mongodb-tools
              pkgs.mongosh
            ];

            shellHook = ''
              echo "Solaris dev shell"
              echo "  node:  $(node --version)"
              echo "  npm:   $(npm --version)"
              echo "  mongosh: $(mongosh --version)"
              echo "  mongodb-tools: $(mongodump --version | head -1)"
            '';
          };
        }
      );
    };
}

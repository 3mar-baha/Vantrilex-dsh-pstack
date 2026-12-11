# Attribution

Upstream: [cursor/plugins](https://github.com/cursor/plugins), path `pstack`, commit `aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb`, version `0.15.51`.

License: MIT. Author: Lauren Tan.

Porting rule: upstream `pstack/` files are copied verbatim into this DSH port. The only DSH adaptation is a pointer line in routing skills reading `[the DSH adapter](docs/harness/dsh.md)`, which maps Cursor names to DeepSeek Harness. No upstream playbook logic is altered. `harness/pstack/**` (Claude Code harness copies) is not shipped in this port.

This rebrand: `Vantrilex-dsh-pstack` at `https://github.com/3mar-baha/Vantrilex-dsh-pstack`, derived from the upstream above at commit `aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb` (version `0.15.51`), adapted for DeepSeek Harness.

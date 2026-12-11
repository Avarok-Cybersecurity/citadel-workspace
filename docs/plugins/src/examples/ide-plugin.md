# In-Browser IDE

**Vision**: Turn a space into a full-featured IDE with:
- Code editor with syntax highlighting
- File explorer connected to server filesystem
- Build system integration (compile, test, run)
- Terminal emulator with SSH
- Collaborative editing

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  WORKSPACE: "Engineering"                                                    │
│  └── SPACE: "Development"                                                    │
│      └── SPACE: "Project Alpha IDE"  [Plugins: IDE Suite]                   │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │  ┌─────────────┐  ┌────────────────────────────────────────────┐   │   │
│  │  │ File        │  │ Editor: main.rs                             │   │   │
│  │  │ Explorer    │  │ ─────────────────────────────────────────── │   │   │
│  │  │             │  │ 1 │ use std::collections::HashMap;          │   │   │
│  │  │ 📁 src      │  │ 2 │                                         │   │   │
│  │  │   📄 main.rs│  │ 3 │ fn main() {                             │   │   │
│  │  │   📄 lib.rs │  │ 4 │     println!("Hello, Citadel!");        │   │   │
│  │  │ 📁 tests    │  │ 5 │ }                                       │   │   │
│  │  │ 📄 Cargo.tom│  │                                             │   │   │
│  │  └─────────────┘  └────────────────────────────────────────────┘   │   │
│  │                                                                     │   │
│  │  ┌─────────────────────────────────────────────────────────────┐   │   │
│  │  │ Terminal (SSH: prod-server-01)                               │   │   │
│  │  │ $ cargo build --release                                      │   │   │
│  │  │    Compiling project-alpha v0.1.0                            │   │   │
│  │  │    Finished release [optimized] target(s) in 2.34s           │   │   │
│  │  │ $                                                            │   │   │
│  │  └─────────────────────────────────────────────────────────────┘   │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Plugins Required

```yaml
plugins:
  - id: "com.citadel.code-editor"
    capabilities: [ui:components, ui:panels, mdx:edit]

  - id: "com.citadel.file-explorer"
    capabilities: [fs:read, fs:write, ui:panels]
    config:
      root_path: "/projects/alpha"

  - id: "com.citadel.rust-compiler"
    capabilities: [fs:read, fs:write, process:spawn]
    config:
      toolchain: "stable"

  - id: "com.citadel.ssh-terminal"
    capabilities: [network:connect, ui:panels]
    config:
      allowed_hosts: ["10.0.0.0/8"]
```

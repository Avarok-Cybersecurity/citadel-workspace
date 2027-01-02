# citadel-app-sdk

This crate is for writing a Citadel app in Rust. You implement `App`, name it in `export_app!`,
and build for `wasm32-unknown-unknown`. The linker flags, the host-call model and `Pending` are
covered in the crate documentation (`cargo doc --open`, or the top of `src/lib.rs`).

## The lifecycle every app implements

The host drives one state machine. The table is `citadel_app_sdk_types::lifecycle`, and the
browser host and the reference host read the same table:

```text
Created -> Initialised (init returned Ok) -> Running (AppEvent::Init) <-> Suspended -> Closing (close) -> Closed
```

Your `App` implements all five lifecycle functions:

```rust
use citadel_app_sdk::{export_app, storage, App, AppContext, AppEvent, CloseContext, CloseReason, InitFailure, SuspendReason};

struct Board { edits: u32 }

impl App for Board {
    fn init(ctx: AppContext) -> Result<Self, InitFailure> {
        // ctx.size is the surface in CSS px; ctx.close_grace_ms is how long a close may take.
        Ok(Board { edits: 0 })
    }
    fn event(&mut self, event: AppEvent) {
        if let AppEvent::Resize { width, height, .. } = event { /* relayout */ }
    }
    fn suspend(&mut self, _reason: SuspendReason) { /* out of sight: no frames, no input */ }
    fn resume(&mut self) { /* back in sight */ }
    fn close(&mut self, _ctx: &CloseContext, _reason: CloseReason) {
        // Persist what you hold. The reply reaches you before the host ends the instance,
        // as long as it arrives within ctx.grace_ms.
        let _ = storage::user().set("state", format!("edits={}", self.edits).as_bytes());
    }
}

export_app!(Board);
```

`export_app!` exports `app_close`, which ABI 1 requires. A module without it is refused at
install with `missing_export:app_close`.

### What reaches you, and when

- **Initialised:** only `init` has run. The host has not started you yet, so it sends no frames
  or input.
- **Running:** every event and every frame.
- **Suspended:** the surface is out of view (`Hidden`) or the page is in the background
  (`Backgrounded`). The host sends no frames and no input. Replies, storage changes and
  internal-HTTP frames still arrive, because a suspended app is alive.
- **Closing:** `close` runs once. Only replies still arrive. A host call from now on reaches
  `storage` and `log` only; anything else is refused with `{unavailable: "closing"}`. A second
  `app_close` answers `not_running` and does not run `close` again.
- **Closed:** nothing runs again.

### The close grace

Your manifest must give `limits.close_grace_ms`, from 1 to 2000 ms (`MAX_CLOSE_GRACE_MS`). Your
`close` and the replies it waits on get that long. Then the host ends the instance, whether or
not `close` returned.

The grace bounds your cleanup. It is not a timeout to retry within. Write what you hold, log if
you must, and return. A `close` that never returns is cut off at the grace, and a panic in
`close` traps. Either way, the host still releases everything else the instance held.

`CloseReason` says why you are closing:

| reason | when |
|---|---|
| `Unmount` | the surface went away |
| `Uninstall` | the install was removed |
| `AccessRevoked` | the install no longer reaches this person |
| `HostShutdown` | the page is closing |
| `VersionUpdate` | another release replaces this one |
| `HostError` | the host had to stop you for a fault of its own |

On a close, the host also cancels your internal-HTTP streams with `Cancel { Closed }` and
withdraws your advertisement, so your callers learn at once.

The full contract, with what the host and the server do on every exit path, is
`docs/app-lifecycle.md` in the workspace repository.

## Files: the `fs` feature

`citadel_app_sdk::fs` has `std::fs`'s names, arguments, `io::Result` and `io::ErrorKind`, as
`async` functions. `task::spawn_then` runs them and hands the answer to your app:

```rust
use citadel_app_sdk::{fs, task};

task::spawn_then(
    async {
        fs::create_dir_all("notes").await?;
        fs::write("notes/today.md", "ship it").await?;
        fs::read_to_string("notes/today.md").await
    },
    |app: &mut Notes, text: std::io::Result<String>| app.show(text),
);
```

`fs::File` and `fs::OpenOptions` read, write, append and seek through `std::io`'s traits. What you
write is saved by `file.sync_all().await`, all at once; dropping the file saves nothing.

| folder | where it is | capabilities | holds |
|---|---|---|---|
| the free functions, `fs::private()` | this machine, for this app and account | `storage.local` | 4 MiB |
| `fs::personal()` | the workspace server, the same on each of the person's devices | `storage.user` | 1 MiB |
| `fs::shared(..)` | every member's machine | `storage.local`, `group.topic.subscribe`, `group.topic.publish` | 3 MiB, 1 MiB a file |

All three implement `fs::Filesystem`, so `async fn export(to: &impl fs::Filesystem)` works on any.
None of them is the person's disk, and no path leads out: absolute paths and `..` are
`InvalidInput`, and beneath that a path is a key the host files under your install and the member.
There is no way yet to ask the person for a folder of theirs.

Differences from a disk: a directory is renamed file by file (cut off, it leaves both copies),
`Metadata::modified` is `Unsupported` (an app has no clock), and there are no links or permissions.

### A folder the members share

```rust
let folder = fs::shared(&ctx, "files", fs::Limits::for_topic(16_384, 4), |app: &mut Notes, event| {
    if let fs::Event::Changed { path, by } = event { app.changed(&path, &by) }
}).await?;
folder.write("plan.md", "ship it").await?;
```

`"files"` is a topic in your manifest, and `for_topic` takes the manifest's `limits.topics`
(messages of at least 5120 bytes). Ask for frames (`events::request_frames`): the folder sends as
time passes.

- Each member has a whole copy and works on it, online or not. The topic is encrypted end to end
  between the members who installed and allowed the app; the server keeps nothing. So **copies meet
  while two members have the app open at once**, and a change reaches someone who was away from
  whoever has it.
- Two people changing one file keeps both: one has the name, the other is beside it as
  `plan (conflict from bob 1a2b3c4d).md`. Removing or renaming it settles it.
- Only removing a file removes it. A change made while someone else deleted the file wins.
- Every member may change everything, and `by` is as the member who passed the change on says.
- A 1 MiB file takes about 16 seconds at a topic's largest limits.

## Who else is in the window

With `window.people` in the manifest, an app opened as a window of a desktop can read who else has
that window open, and is told of each change. The window keeps the list, so there is nothing to
report and nothing to keep up.

```rust
match window::people().await {
    Ok(here) => self.show(here.people),          // name, person or bot, and an id of your own for them
    Err(_) => self.show(Vec::new()),             // in a tab or a page there is no window
}
// later: AppEvent::People(here) with the whole list
```

An `id` is the same for a person each time in this install and different in every other; no call
takes it. Check `AppContext::has_people()` when `min_sdk_minor` is below 5.

## Your own pixels

An app that draws its own picture puts rectangles of it on the canvas, straight from its memory:
RGBA8, not premultiplied, in device pixels (`size().scale` of them to a CSS pixel).

```rust
let size = pixels::size()?;
let frame = Frame::new(&self.rgba, size.width, size.height).expect("a picture of that size");
pixels::put(&[frame.part(0, 0, size.width, size.height).expect("all of it")])?;  // then only what changed
```

To scroll, keep the picture, move it in your own memory and draw the rows that are left. Then put the
whole canvas: there is no call to move what is on it, which is slower in the browsers than a put.

```rust
let left = FrameBuf::new(&mut self.rgba, size.width, size.height).expect("as above").scroll(rows);
self.draw_rows(left);  // the strip the scroll uncovered; all of it for a screenful or more
```

A call is painted whole or refused whole: `policy: pixels_memory | pixels_row | pixels_place`, or
`limit: pixels_parts | pixels_area` past 256 rectangles or 33,554,432 pixels (one 8K screen) in one
`event` or `frame`. `AppEvent::Resize` empties the canvas and may bring another scale: ask for the
size again. Lay `Region`s over the picture with `canvas::draw`, or a keyboard and a screen reader
find nothing in it. Check `AppContext::has_pixels()` when `min_sdk_minor` is below 7.

## Redirects you judge yourself

`net::host_fetch` follows a redirect to the same host. With `host_fetch_with(request,
Redirects::HandBack)` the redirect is the answer, its status and its `location` header, and you ask
for the next address yourself. Every address you ask for is judged as the first was: the hosts the
manifest names, never a private or loopback one unless granted, by name and by what the name
resolves to. An agent too old to do it answers `unavailable: redirects`.

## Any public web site

An app that opens the addresses its user types asks for `net.host.public`, which takes no `hosts` and
stands beside `net.host` or without it. Whoever installs it is asked for that by name; it is off until
they allow it. The same calls reach any site, and the member's agent refuses, by name and by the
address it connects to, at every hop:

- anything but `https`, on port 443 or 8443;
- private, loopback, link-local, carrier and unique-local addresses, whatever `net.host.private` says,
  and any address of the member's computer or of a network it is attached to;
- the workspace's own hosts, and the agent.

Of your request headers it sends `accept`, `accept-language`, `cache-control`, `content-type`, `if-match`,
`if-modified-since`, `if-none-match`, `if-range`, `pragma`, `range` and `user-agent`, and refuses a
request with any other. There is no cookie and no sign-in. A redirect to another host is followed only
by you (`Redirects::HandBack`). An agent too old to do it answers `unavailable: public_web`.

## Memory

`limits.memory_pages` may be up to 4096 (256 MiB); above 1024 (64 MiB) the install screen says how
much. A phone gives at most 2048, and then `memory.grow` fails: have a smaller way to work.

## A database: the `lattice` feature

[LatticeDB](https://crates.io/crates/latticedb-core): a graph, vectors and text in one database, in
any private folder. It adds about 830 KB to a module.

```rust
use citadel_app_sdk::lattice::{Db, Distance, Node, Queries, Schema};

let schema = Schema::new().vectors(384, Distance::Cosine).text("title");
let mut db = Db::open(&fs::private(), "tasks", schema).await?;
db.add(Node::new(1, "Task", &task)?.vector(embedding)).await?;
db.connect(1, 2, "BLOCKS").await?;

let waiting: Vec<Row> = db.query("MATCH (:Task)-[:BLOCKS]->(t:Task) RETURN t.title AS title", ())?;
let alike = db.nearest::<Task>(question, 10)?;                   // vectors
let found = db.search::<Task>("parser", 10)?;                    // text
let next = db.nearest_linked::<Task>(1, 3, question, 10)?;       // graph and vectors together
```

- `lattice::core` is all of LatticeDB, `lattice::FolderStorage` its storage over a folder, and
  `Db::engine` the engine beneath.
- A write is kept once it answers. One that is cut off leaves the database as it was.
- `query` reads. A Cypher clause that writes is refused; use `add`, `connect`, `remove`.
- **One writer.** A database has one open handle that writes. A second one is told `ReadOnly` when
  it falls behind. Two writing within the same few milliseconds are not caught.
- To share a database, one member `lattice::publish`es it as a file into a shared folder, and the
  others open that with `lattice::published`, to read. Better where you can: share the *files*, and
  let each member index them, as the example does.

`apps/sdk-fixtures/shared-tasks` is a whole app with both. In a native program, use the
`citadel-app-data` crate beside this one: the same `fs` and `lattice`, where the free functions are
the real disk.

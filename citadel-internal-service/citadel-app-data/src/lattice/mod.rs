//! LatticeDB for Citadel apps: a graph, vectors and text search in one database, kept in any
//! folder of [`crate::fs`].
//!
//! - [`Db`] is the short way: open, add, query, with your own `serde` types.
//! - [`core`] is all of LatticeDB, and [`FolderStorage`] its storage over a folder, for
//!   everything the short way has no word for.
//! - [`published`] is a database others read from a shared folder: **one writer**, many readers.
//!
//! ```
//! use citadel_app_data::fs::{KvFs, MemKv};
//! use citadel_app_data::lattice::{Db, Distance, Node, Queries, Schema};
//! use serde::{Deserialize, Serialize};
//!
//! #[derive(Serialize, Deserialize, Debug, PartialEq)]
//! struct Task { title: String, open: bool }
//!
//! # #[tokio::main(flavor = "current_thread")]
//! # async fn main() -> Result<(), citadel_app_data::lattice::LatticeError> {
//! # let folder = KvFs::new(MemKv::default());
//! let schema = Schema::new().vectors(2, Distance::Cosine).text("title");
//! let mut db = Db::open(&folder, "tasks", schema).await?;
//!
//! let task = |title: &str| Task { title: title.into(), open: true };
//! db.add(Node::new(1, "Task", &task("Write the parser"))?.vector(vec![1.0, 0.0])).await?;
//! db.add(Node::new(2, "Task", &task("Test the parser"))?.vector(vec![0.9, 0.1])).await?;
//! db.connect(1, 2, "BLOCKS").await?;
//!
//! #[derive(Deserialize)]
//! struct Row { title: String }
//! let blocked: Vec<Row> = db.query("MATCH (:Task)-[:BLOCKS]->(t:Task) RETURN t.title AS title", ())?;
//! assert_eq!(blocked[0].title, "Test the parser");
//!
//! let near = db.nearest::<Task>(vec![1.0, 0.0], 1)?;
//! assert_eq!(near[0].id, 1);
//! let found = db.search::<Task>("test", 5)?;
//! assert_eq!(found[0].id, 2);
//! let linked = db.nearest_linked::<Task>(1, 2, vec![0.0, 1.0], 5)?;
//! assert_eq!(linked[0].value.title, "Test the parser");
//! # Ok(()) }
//! ```

mod cypher;
mod db;
mod node;
mod published;
mod search;
mod storage;

/// All of LatticeDB: `core::cypher`, `core::graph`, `core::index`, `core::text`,
/// `core::transaction`, `core::wal`, `core::engine`, ...
pub use lattice_core as core;

pub use db::{Db, Engine, Schema};
pub use lattice_core::{Distance, LatticeError, LatticeResult, PointId};
pub use node::{key, Hit, Node};
pub use published::{publish, published, Published};
pub use search::{Queries, Reads};
pub use storage::FolderStorage;

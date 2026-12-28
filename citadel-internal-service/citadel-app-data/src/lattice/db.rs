//! The short way to a database: open, add, connect.

use super::node::{invalid, Node};
use super::storage::FolderStorage;
use crate::fs::Backend;
use lattice_core::text::TextIndexConfig;
use lattice_core::{
    CollectionConfig, Distance, DurabilityMode, HnswConfig, LatticeResult, PointId, VectorConfig,
};
use std::path::Path;

/// LatticeDB's durable engine over a folder: what [`Db::engine`] gives.
#[cfg(not(target_arch = "wasm32"))]
pub type Engine<F> = lattice_core::engine::collection::DurableEngine<FolderStorage<F>>;
#[cfg(target_arch = "wasm32")]
pub type Engine<F> =
    lattice_core::engine::collection::DurableEngine<FolderStorage<F>, FolderStorage<F>>;

/// Writes after which an app's database is put in one snapshot and its log emptied, so opening it
/// stays quick and the log small against the app's quota.
#[cfg(target_arch = "wasm32")]
const WRITES_PER_CHECKPOINT: u32 = 64;

/// What a database holds besides nodes and edges. Keep it the same for every open.
#[derive(Clone, Debug, Default)]
pub struct Schema {
    pub(super) vectors: Option<(usize, Distance)>,
    text: Option<String>,
}

impl Schema {
    pub fn new() -> Schema {
        Schema::default()
    }

    /// Every node has a vector of `size` numbers; `nearest` compares them by `distance`.
    pub fn vectors(mut self, size: usize, distance: Distance) -> Schema {
        self.vectors = Some((size, distance));
        self
    }

    /// `search` looks in this property: a string, or a list of strings.
    pub fn text(mut self, property: &str) -> Schema {
        self.text = Some(property.into());
        self
    }

    pub(super) fn config(&self, name: &str) -> CollectionConfig {
        // m = 16 with ef 100/200 is LatticeDB's own standard index.
        let hnsw = HnswConfig {
            m: 16,
            m0: 32,
            ml: HnswConfig::recommended_ml(16),
            ef: 100,
            ef_construction: 200,
        };
        let vectors = self
            .vectors
            .map(|(size, distance)| VectorConfig::new(size, distance));
        let config = CollectionConfig::with_optional_vectors(name, vectors, hnsw);
        match &self.text {
            Some(property) => config.with_text_index(TextIndexConfig::bm25(property)),
            None => config,
        }
    }
}

/// A LatticeDB database in a folder. Every write is kept once it answers; one that is cut off
/// leaves the database as it was before it.
///
/// One handle writes at a time, see [`FolderStorage`]. Open it in a private folder: in a shared
/// one its many files would be merged file by file, which no database survives. To share a
/// database, [`publish`](super::publish) it.
pub struct Db<F: Backend> {
    engine: Engine<F>,
    #[cfg(target_arch = "wasm32")]
    writes: u32,
}

/// `Err` for a folder that several people write to.
fn check_private<F: Backend>() -> LatticeResult<()> {
    if F::SHARED {
        return Err(invalid(
            "a database needs a private folder; publish() one into a shared folder",
        ));
    }
    Ok(())
}

impl<F: Backend> Db<F> {
    /// The database in directory `path` of `folder`, made on first use.
    pub async fn open(folder: &F, path: impl AsRef<Path>, schema: Schema) -> LatticeResult<Db<F>> {
        check_private::<F>()?;
        let path = path.as_ref();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("db");
        let config = schema.config(name).with_durability(DurabilityMode::Durable);
        let storage = FolderStorage::open(folder, path).await;
        let storage = storage.map_err(|e| invalid(format!("{}: {e}", path.display())))?;
        Ok(Db {
            engine: Engine::open_durable_unified(config, storage).await?,
            #[cfg(target_arch = "wasm32")]
            writes: 0,
        })
    }

    /// LatticeDB itself, for what this type has no word for.
    pub fn engine(&self) -> &Engine<F> {
        &self.engine
    }

    /// As [`Db::engine`]; writes made with its `*_async` methods are kept as this type's are.
    pub fn engine_mut(&mut self) -> &mut Engine<F> {
        &mut self.engine
    }

    /// The whole database as bytes: what [`publish`](super::publish) shares.
    pub fn snapshot(&self) -> LatticeResult<Vec<u8>> {
        self.engine.to_bytes()
    }

    /// Adds the node, or replaces the one with its id; its edges stay.
    pub async fn add(&mut self, node: Node) -> LatticeResult<()> {
        self.add_all([node]).await
    }

    /// Adds many nodes in one write: all are kept or none. Much faster than one at a time.
    pub async fn add_all(&mut self, nodes: impl IntoIterator<Item = Node>) -> LatticeResult<()> {
        let points = nodes.into_iter().map(|n| n.0).collect();
        self.engine.upsert_points_async(points).await?;
        self.wrote().await
    }

    /// Whether the node was there. Edges to it from other nodes lead nowhere afterwards.
    pub async fn remove(&mut self, id: PointId) -> LatticeResult<bool> {
        let removed = self.engine.delete_points_async(&[id]).await?;
        self.wrote().await?;
        Ok(removed > 0)
    }

    /// An edge `from -[relation]-> to`; both nodes have to exist.
    pub async fn connect(
        &mut self,
        from: PointId,
        to: PointId,
        relation: &str,
    ) -> LatticeResult<()> {
        self.engine.add_edge_async(from, to, relation, 1.0).await?;
        self.wrote().await
    }

    /// Whether there was such an edge.
    pub async fn disconnect(
        &mut self,
        from: PointId,
        to: PointId,
        relation: &str,
    ) -> LatticeResult<bool> {
        let removed = self
            .engine
            .remove_edge_async(from, to, Some(relation))
            .await?;
        self.wrote().await?;
        Ok(removed)
    }

    #[cfg(target_arch = "wasm32")]
    async fn wrote(&mut self) -> LatticeResult<()> {
        self.writes += 1;
        if self.writes >= WRITES_PER_CHECKPOINT {
            self.engine.checkpoint().await?;
            self.writes = 0;
        }
        Ok(())
    }

    /// LatticeDB takes checkpoints on wasm32 only: a native database's log grows with its writes.
    #[cfg(not(target_arch = "wasm32"))]
    async fn wrote(&mut self) -> LatticeResult<()> {
        Ok(())
    }
}

impl<F: Backend> super::Queries for Db<F> {
    #[cfg(not(target_arch = "wasm32"))]
    fn reads(&self) -> &impl super::Reads {
        &self.engine
    }

    #[cfg(target_arch = "wasm32")]
    fn reads(&self) -> &impl super::Reads {
        &*self.engine
    }
}

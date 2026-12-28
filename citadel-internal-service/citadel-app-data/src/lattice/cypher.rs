//! Cypher over a database whose writes go through its log: the query sees everything and changes
//! nothing. A write clause (`CREATE`, `SET`, `DELETE`, ...) is refused, because the executor
//! writes to memory only and the change would be gone at the next open.

use super::node::invalid;
use lattice_core::engine::collection::{EdgeInfo, TraversalResult, UpsertResult};
use lattice_core::{EngineOps, LatticeResult, Point, PointId};

pub(super) struct ReadOnly<'a, E>(pub &'a E);

fn refused<T>() -> LatticeResult<T> {
    Err(invalid(
        "a query cannot change the database: use Db::add, connect, remove and disconnect",
    ))
}

impl<E: EngineOps> EngineOps for ReadOnly<'_, E> {
    fn get_point(&self, id: PointId) -> LatticeResult<Option<Point>> {
        self.0.get_point(id)
    }
    fn point_ids(&self) -> LatticeResult<Vec<PointId>> {
        self.0.point_ids()
    }
    fn point_ids_by_label(&self, label: &str) -> LatticeResult<Vec<PointId>> {
        self.0.point_ids_by_label(label)
    }
    fn get_points(&self, ids: &[PointId]) -> LatticeResult<Vec<Option<Point>>> {
        self.0.get_points(ids)
    }
    fn vector_dim(&self) -> usize {
        self.0.vector_dim()
    }
    fn get_edges(&self, point_id: PointId) -> LatticeResult<Vec<EdgeInfo>> {
        self.0.get_edges(point_id)
    }
    fn batch_extract_properties(
        &self,
        ids: &[PointId],
        properties: &[&str],
    ) -> LatticeResult<Vec<Vec<Option<Vec<u8>>>>> {
        self.0.batch_extract_properties(ids, properties)
    }
    fn batch_extract_i64_property(
        &self,
        ids: &[PointId],
        property: &str,
    ) -> LatticeResult<Vec<i64>> {
        self.0.batch_extract_i64_property(ids, property)
    }
    fn traverse(
        &self,
        start_id: PointId,
        max_depth: usize,
        relations: Option<&[&str]>,
    ) -> LatticeResult<TraversalResult> {
        self.0.traverse(start_id, max_depth, relations)
    }
    fn delete_points(&mut self, _ids: &[PointId]) -> LatticeResult<usize> {
        refused()
    }
    fn upsert_points(&mut self, _points: Vec<Point>) -> LatticeResult<UpsertResult> {
        refused()
    }
    fn add_edge(&mut self, _: PointId, _: PointId, _: &str, _: f32) -> LatticeResult<()> {
        refused()
    }
    fn remove_edge(&mut self, _: PointId, _: PointId, _: Option<&str>) -> LatticeResult<bool> {
        refused()
    }
}

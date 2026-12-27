//! The questions a database answers, each with your own types.

use super::cypher::ReadOnly;
use super::node::{invalid, parameters, row_as, value_of, Hit};
use lattice_core::cypher::{CypherHandler, DefaultCypherHandler};
use lattice_core::text::TextSearchQuery;
use lattice_core::{
    CollectionConfig, CollectionEngine, EngineOps, LatticeResult, PointId, SearchQuery,
    SearchResult,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::collections::BTreeSet;

/// What the questions need of LatticeDB's engine, which is one type on wasm32 and one per storage
/// natively.
pub trait Reads: EngineOps {
    fn settings(&self) -> &CollectionConfig;
    fn by_vector(&self, query: SearchQuery) -> LatticeResult<Vec<SearchResult>>;
    fn by_text(&self, query: &TextSearchQuery) -> LatticeResult<Vec<SearchResult>>;
}

macro_rules! reads {
    ($($generics:tt)*) => {
        impl $($generics)* {
            fn settings(&self) -> &CollectionConfig {
                self.config()
            }
            fn by_vector(&self, query: SearchQuery) -> LatticeResult<Vec<SearchResult>> {
                self.search(query)
            }
            fn by_text(&self, query: &TextSearchQuery) -> LatticeResult<Vec<SearchResult>> {
                self.search_text(query)
            }
        }
    };
}

#[cfg(target_arch = "wasm32")]
reads!(Reads for CollectionEngine);
#[cfg(not(target_arch = "wasm32"))]
reads!(<W: lattice_core::LatticeStorage, D: lattice_core::LatticeStorage> Reads for CollectionEngine<W, D>);

/// The questions, of a [`Db`](super::Db) or a [`Published`](super::Published) copy of one.
pub trait Queries {
    #[doc(hidden)]
    fn reads(&self) -> &impl Reads;

    /// Rows of a Cypher query as `T`, by column name (`RETURN t.title AS title`). `parameters` is
    /// a struct or map for the query's `$names`, or `()`. Text a person typed belongs in a
    /// parameter, never in the query.
    fn query<T: DeserializeOwned>(
        &self,
        cypher: &str,
        parameters_of: impl Serialize,
    ) -> LatticeResult<Vec<T>> {
        let handler = DefaultCypherHandler::new();
        let mut view = ReadOnly(self.reads());
        let result = handler
            .query(cypher, &mut view, parameters(parameters_of)?)
            .map_err(|e| invalid(e.to_string()))?;
        let columns = result.columns;
        result
            .rows
            .into_iter()
            .map(|row| row_as(&columns, row))
            .collect()
    }

    /// The node with this id.
    fn get<T: DeserializeOwned>(&self, id: PointId) -> LatticeResult<Option<T>> {
        self.reads()
            .get_point(id)?
            .map(|p| value_of(&p))
            .transpose()
    }

    /// The `limit` nodes whose vectors are nearest to `vector`, nearest first.
    fn nearest<T: DeserializeOwned>(
        &self,
        vector: Vec<f32>,
        limit: usize,
    ) -> LatticeResult<Vec<Hit<T>>> {
        hits(
            self.reads(),
            self.reads().by_vector(SearchQuery::new(vector, limit))?,
        )
    }

    /// The `limit` nodes whose text property matches best (BM25), best first.
    fn search<T: DeserializeOwned>(&self, text: &str, limit: usize) -> LatticeResult<Vec<Hit<T>>> {
        let query = TextSearchQuery {
            text: text.into(),
            limit,
            with_payload: false,
            with_vector: false,
        };
        hits(self.reads(), self.reads().by_text(&query)?)
    }

    /// Graph and vectors together: of the nodes reachable from `from` in at most `hops` steps,
    /// the `limit` nearest to `vector`. Every reachable node is compared, so none is missed.
    fn nearest_linked<T: DeserializeOwned>(
        &self,
        from: PointId,
        hops: usize,
        vector: Vec<f32>,
        limit: usize,
    ) -> LatticeResult<Vec<Hit<T>>> {
        let reached = self.reads().traverse(from, hops, None)?;
        let ids: BTreeSet<PointId> = reached.paths.iter().map(|p| p.target_id).collect();
        let distance = self.reads().settings().dense()?.distance;
        let mut near = Vec::new();
        for id in ids.into_iter().filter(|id| *id != from) {
            if let Some(point) = self.reads().get_point(id)? {
                if point.vector.len() != vector.len() {
                    return Err(invalid("the vector is not of the schema's size"));
                }
                let score = distance_between(distance, &vector, &point.vector);
                near.push(SearchResult::new(id, score));
            }
        }
        near.sort_by(|a, b| a.score.total_cmp(&b.score).then(a.id.cmp(&b.id)));
        near.truncate(limit);
        hits(self.reads(), near)
    }
}

fn hits<T: DeserializeOwned>(
    from: &impl Reads,
    results: Vec<SearchResult>,
) -> LatticeResult<Vec<Hit<T>>> {
    let mut hits = Vec::with_capacity(results.len());
    for found in results {
        if let Some(point) = from.get_point(found.id)? {
            hits.push(Hit {
                id: found.id,
                score: found.score,
                value: value_of(&point)?,
            });
        }
    }
    Ok(hits)
}

fn distance_between(kind: lattice_core::Distance, a: &[f32], b: &[f32]) -> f32 {
    lattice_core::index::distance::DistanceCalculator::new(kind).calculate(a, b)
}

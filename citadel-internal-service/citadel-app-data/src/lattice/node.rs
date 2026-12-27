//! Your types as nodes, and nodes as your types.

use lattice_core::types::value::CypherValue;
use lattice_core::{LatticeError, LatticeResult, Point, PointId};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{Map, Value};

/// The payload field Cypher reads a node's labels from.
const LABELS: &str = "_labels";

pub(super) fn invalid(message: impl Into<String>) -> LatticeError {
    LatticeError::InvalidOperation {
        message: message.into(),
    }
}

/// A node id for a name of yours, the same every time: the first 63 bits of its hash, so it is
/// also a Cypher integer.
pub fn key(name: &str) -> PointId {
    let hash = crate::blob::sha(name.as_bytes());
    let mut first = [0; 8];
    first.copy_from_slice(&hash[..8]);
    u64::from_be_bytes(first) >> 1
}

/// A node to add: an id, a label, a struct's fields as its properties, and a vector where the
/// schema has vectors.
#[derive(Clone, Debug)]
pub struct Node(pub(super) Point);

impl Node {
    /// `value` is a struct or a map; its field names are the properties Cypher sees. Names that
    /// begin with `_` are the database's own and are refused.
    pub fn new(id: PointId, label: &str, value: &impl Serialize) -> LatticeResult<Node> {
        let Value::Object(fields) = serde_json::to_value(value).map_err(not_a_node)? else {
            return Err(invalid("a node's value has to be a struct or a map"));
        };
        let labels = serde_json::to_vec(&[label]).map_err(not_a_node)?;
        let mut point = Point::new_vector(id, Vec::new()).with_field(LABELS, labels);
        for (name, value) in fields {
            if name.starts_with('_') {
                return Err(invalid(format!("the property name {name} is reserved")));
            }
            point = point.with_field(name, serde_json::to_vec(&value).map_err(not_a_node)?);
        }
        Ok(Node(point))
    }

    pub fn vector(mut self, vector: Vec<f32>) -> Node {
        self.0.vector = vector;
        self
    }
}

fn not_a_node(e: serde_json::Error) -> LatticeError {
    invalid(format!("the value does not serialise: {e}"))
}

/// A node an answer names.
#[derive(Clone, Debug, PartialEq)]
pub struct Hit<T> {
    pub id: PointId,
    /// `nearest`: the distance, smaller is nearer. `search`: the BM25 score, larger is better.
    pub score: f32,
    pub value: T,
}

pub(super) fn value_of<T: DeserializeOwned>(point: &Point) -> LatticeResult<T> {
    let mut fields = Map::new();
    for (name, bytes) in point.payload.iter().filter(|(n, _)| !n.starts_with('_')) {
        let value = serde_json::from_slice(bytes).map_err(not_yours)?;
        fields.insert(name.clone(), value);
    }
    serde_json::from_value(Value::Object(fields)).map_err(not_yours)
}

fn not_yours(e: serde_json::Error) -> LatticeError {
    invalid(format!("the node is not of the type asked for: {e}"))
}

/// A row of a Cypher answer as `T`, by column name.
pub(super) fn row_as<T: DeserializeOwned>(
    columns: &[String],
    row: Vec<CypherValue>,
) -> LatticeResult<T> {
    let mut fields = Map::new();
    for (name, value) in columns.iter().zip(row) {
        fields.insert(name.clone(), to_json(value)?);
    }
    serde_json::from_value(Value::Object(fields))
        .map_err(|e| invalid(format!("the row is not of the type asked for: {e}")))
}

fn to_json(value: CypherValue) -> LatticeResult<Value> {
    Ok(match value {
        CypherValue::Null => Value::Null,
        CypherValue::Bool(b) => b.into(),
        CypherValue::Int(n) => n.into(),
        CypherValue::Float(n) => n.into(),
        CypherValue::String(s) => s.to_string().into(),
        CypherValue::NodeRef(id) | CypherValue::RelationshipRef(id) => id.into(),
        CypherValue::Path(ids) => ids.into_vec().into(),
        CypherValue::List(items) => {
            let items: LatticeResult<Vec<Value>> = items.into_iter().map(to_json).collect();
            items?.into()
        }
        CypherValue::Map(fields) => {
            let pairs = fields.into_iter().map(|(k, v)| Ok((k, to_json(v)?)));
            Value::Object(pairs.collect::<LatticeResult<Map<String, Value>>>()?)
        }
        other => {
            let kind = other.type_name();
            return Err(invalid(format!(
                "return {kind} as text or numbers; it has no serde form"
            )));
        }
    })
}

/// Query parameters: a struct's or map's fields, or `()` for none.
pub(super) fn parameters(
    values: impl Serialize,
) -> LatticeResult<std::collections::HashMap<String, CypherValue>> {
    match serde_json::to_value(values).map_err(not_a_node)? {
        Value::Null => Ok(Default::default()),
        Value::Object(fields) => Ok(fields.into_iter().map(|(k, v)| (k, from_json(v))).collect()),
        _ => Err(invalid("parameters have to be a struct, a map or ()")),
    }
}

fn from_json(value: Value) -> CypherValue {
    match value {
        Value::Null => CypherValue::Null,
        Value::Bool(b) => CypherValue::Bool(b),
        Value::Number(n) => match n.as_i64() {
            Some(n) => CypherValue::Int(n),
            None => CypherValue::Float(n.as_f64().unwrap_or(f64::NAN)),
        },
        Value::String(s) => CypherValue::string(s),
        Value::Array(items) => CypherValue::list(items.into_iter().map(from_json)),
        Value::Object(fields) => {
            CypherValue::Map(fields.into_iter().map(|(k, v)| (k, from_json(v))).collect())
        }
    }
}

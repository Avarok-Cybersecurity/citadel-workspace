//! No index: the module without LatticeDB, to weigh one against the other.

use crate::Failure;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Task {}

pub struct Index;

impl Index {
    pub async fn open() -> Result<Index, Failure> {
        Ok(Index)
    }
    pub async fn keep(&mut self, _id: &str, _task: &Task) -> Result<(), Failure> {
        Ok(())
    }
    pub fn ask(&self, question: &str, _about: &str) -> Result<String, Failure> {
        Err(format!("{question}: built without an index").into())
    }
}

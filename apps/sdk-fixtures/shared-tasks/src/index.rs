//! The index: a graph, vectors and text in one LatticeDB.

use crate::Failure;
use citadel_app_sdk::fs::{self, HostKv, KvFs};
use citadel_app_sdk::lattice::{key, Db, Distance, Node, Queries, Schema};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Task {
    title: String,
    /// Ids of the tasks that wait for this one.
    #[serde(default)]
    blocks: Vec<String>,
    /// What the task is about, as numbers: from a model, or from anything that puts like by like.
    like: [f32; 3],
}

pub struct Index(Db<KvFs<HostKv>>);

#[derive(Deserialize)]
struct Title {
    title: String,
}

impl Index {
    pub async fn open() -> Result<Index, Failure> {
        let schema = Schema::new().vectors(3, Distance::Cosine).text("title");
        Ok(Index(Db::open(&fs::private(), "index", schema).await?))
    }

    pub async fn keep(&mut self, id: &str, task: &Task) -> Result<(), Failure> {
        let me = key(id);
        let node = Node::new(me, "Task", task)?.vector(task.like.to_vec());
        self.0.add(node).await?;
        for blocked in &task.blocks {
            let blocked = key(blocked);
            if self.0.get::<Title>(blocked)?.is_some() {
                self.0.connect(me, blocked, "BLOCKS").await?;
            }
        }
        Ok(())
    }

    /// `blocked` (graph), `word <w>` (text), `near <id>` (vectors), `chain <id>` (both: of the
    /// tasks that wait for it, directly or not, the most alike first).
    pub fn ask(&self, question: &str, about: &str) -> Result<String, Failure> {
        let titles: Vec<Title> = match question {
            "blocked" => self.0.query(
                "MATCH (:Task)-[:BLOCKS]->(t:Task) RETURN t.title AS title ORDER BY t.title",
                (),
            )?,
            "word" => values(self.0.search(about, 5)?),
            "near" => values(self.0.nearest(self.like(about)?, 2)?),
            "chain" => values(self.0.nearest_linked(key(about), 9, self.like(about)?, 5)?),
            other => return Err(format!("{other}: no such command").into()),
        };
        let titles: Vec<String> = titles.into_iter().map(|t| t.title).collect();
        Ok(titles.join(","))
    }

    fn like(&self, id: &str) -> Result<Vec<f32>, Failure> {
        let task: Task = self.0.get(key(id))?.ok_or("no such task")?;
        Ok(task.like.to_vec())
    }
}

fn values(hits: Vec<citadel_app_sdk::lattice::Hit<Title>>) -> Vec<Title> {
    hits.into_iter().map(|h| h.value).collect()
}

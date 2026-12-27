//! LatticeDB over folders: kept, asked, cut off, contended and shared.
#![allow(clippy::unwrap_used)] // a test fails where it unwraps
#![cfg(feature = "lattice")]

mod support;

use citadel_app_data::fs::{Backend, Disk, Filesystem, KvFs, MemKv};
use citadel_app_data::lattice::core::storage::{LatticeStorage, StorageError};
use citadel_app_data::lattice::{key, publish, published, Db, Distance, Node, Queries, Schema};
use citadel_app_data::lattice::{FolderStorage, LatticeError};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use support::{member, talk, CutOff};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Task {
    title: String,
    points: i64,
    tags: Vec<String>,
}

fn task(title: &str, points: i64) -> Task {
    Task {
        title: title.into(),
        points,
        tags: vec!["a".into(), "b".into()],
    }
}

fn schema() -> Schema {
    Schema::new().vectors(2, Distance::Cosine).text("title")
}

fn node(id: u64, title: &str, vector: [f32; 2]) -> Node {
    Node::new(id, "Task", &task(title, id as i64))
        .unwrap()
        .vector(vector.to_vec())
}

async fn filled<F: Backend>(folder: &F, path: PathBuf) -> Db<F> {
    let mut db = Db::open(folder, path, schema()).await.unwrap();
    let nodes = [
        node(1, "Write the parser", [1.0, 0.0]),
        node(2, "Test the parser", [0.9, 0.2]),
        node(3, "Paint the shed", [0.0, 1.0]),
    ];
    db.add_all(nodes).await.unwrap();
    db.connect(1, 2, "BLOCKS").await.unwrap();
    db.connect(2, 3, "BLOCKS").await.unwrap();
    db
}

fn check(db: &impl Queries) {
    assert_eq!(db.get::<Task>(2).unwrap(), Some(task("Test the parser", 2)));
    assert_eq!(db.get::<Task>(9).unwrap(), None);
    #[derive(Debug, PartialEq, Deserialize)]
    struct Row {
        title: String,
        tags: Vec<String>,
    }
    #[derive(Serialize)]
    struct By {
        least: i64,
    }
    let rows: Vec<Row> = db
        .query(
            "MATCH (a:Task)-[:BLOCKS]->(b:Task) WHERE b.points >= $least \
             RETURN b.title AS title, b.tags AS tags",
            By { least: 3 },
        )
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].title, "Paint the shed");
    assert_eq!(rows[0].tags, ["a", "b"]);
    let ids = |hits: Vec<citadel_app_data::lattice::Hit<Task>>| -> Vec<u64> {
        hits.into_iter().map(|h| h.id).collect()
    };
    assert_eq!(ids(db.nearest(vec![1.0, 0.0], 2).unwrap()), [1, 2]);
    assert_eq!(ids(db.search("parser", 5).unwrap()).len(), 2);
    assert_eq!(
        ids(db.nearest_linked(1, 1, vec![0.0, 1.0], 5).unwrap()),
        [2]
    );
    assert_eq!(
        ids(db.nearest_linked(1, 2, vec![0.0, 1.0], 5).unwrap()),
        [3, 2]
    );
}

on_every_folder!(a_database_is_kept_and_answers, |fs, root| {
    if <_ as IsShared>::is_shared(&fs) {
        assert!(Db::open(&fs, root.join("db"), schema()).await.is_err());
        return;
    }
    check(&filled(&fs, root.join("db")).await);
    let mut db = Db::open(&fs, root.join("db"), schema()).await.unwrap();
    check(&db);
    assert!(db.disconnect(2, 3, "BLOCKS").await.unwrap());
    assert!(db.remove(3).await.unwrap() && !db.remove(3).await.unwrap());
    let db = Db::open(&fs, root.join("db"), schema()).await.unwrap();
    assert_eq!(db.search::<Task>("shed", 5).unwrap(), []);
});

trait IsShared: Backend {
    fn is_shared(&self) -> bool {
        Self::SHARED
    }
}
impl<B: Backend> IsShared for B {}

#[tokio::test]
async fn a_query_that_would_change_something_is_refused() {
    let db = filled(&KvFs::new(MemKv::default()), "db".into()).await;
    for cypher in [
        "CREATE (n:Task {title: 'x'})",
        "MATCH (n:Task) DETACH DELETE n",
    ] {
        assert!(
            db.query::<serde::de::IgnoredAny>(cypher, ()).is_err(),
            "{cypher}"
        );
    }
    check(&db);
}

#[tokio::test]
async fn a_database_cut_off_anywhere_opens_with_all_it_had() {
    let kv = MemKv::default();
    filled(&KvFs::new(kv.clone()), "db".into()).await;
    let mut kept = 0;
    for writes in 0..12 {
        let cut = KvFs::new(CutOff::after(&kv, writes));
        let added = match Db::open(&cut, "db", schema()).await {
            Ok(mut db) => db
                .add(node(10 + writes as u64, "More", [0.5, 0.5]))
                .await
                .is_ok(),
            Err(_) => false,
        };
        kept += usize::from(added);
        let db = Db::open(&KvFs::new(kv.clone()), "db", schema())
            .await
            .unwrap();
        check(&db);
        let more = db.get::<Task>(10 + writes as u64).unwrap().is_some();
        assert!(more || !added, "an answered write is there, after {writes}");
    }
    assert!(kept > 0);
}

#[tokio::test]
async fn a_second_writer_is_told_instead_of_harming_the_first_ones_work() {
    let folder = KvFs::new(MemKv::default());
    let mut one = filled(&folder, "db".into()).await;
    let mut two = Db::open(&folder, "db", schema()).await.unwrap();
    two.add(node(4, "Two's", [0.1, 0.9])).await.unwrap();
    let late = one.add(node(5, "One's", [0.1, 0.8])).await;
    assert!(
        matches!(&late, Err(LatticeError::Storage(StorageError::ReadOnly))),
        "{late:?}"
    );
    let now = Db::open(&folder, "db", schema()).await.unwrap();
    check(&now);
    assert!(now.get::<Task>(4).unwrap().is_some() && now.get::<Task>(5).unwrap().is_none());
}

#[tokio::test]
async fn a_published_database_reaches_the_others() {
    let (mut ann, mut bob) = (member("ann").await, member("bob").await);
    let folder = KvFs::new(MemKv::default());
    let mut db = filled(&folder, "db".into()).await;
    publish(&db, &ann.files, "tasks.lattice").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 60).await;
    check(&published(&bob.files, "tasks.lattice").await.unwrap());

    db.add(node(4, "Fourth", [0.1, 0.9])).await.unwrap();
    publish(&db, &ann.files, "tasks.lattice").await.unwrap();
    talk(&mut [&mut ann, &mut bob], 60).await;
    let now = published(&bob.files, "tasks.lattice").await.unwrap();
    assert!(now.get::<Task>(4).unwrap().is_some());
    bob.files
        .write("tasks.lattice", "not a database")
        .await
        .unwrap();
    assert!(published(&bob.files, "tasks.lattice").await.is_err());
}

#[tokio::test]
async fn the_storage_keeps_the_storage_contract() {
    let s = FolderStorage::open(&KvFs::new(MemKv::default()), "s")
        .await
        .unwrap();
    assert_eq!(s.get_meta("no/such key").await.unwrap(), None);
    s.set_meta("a/b\0", b"1").await.unwrap();
    s.set_meta("a/b\0", b"2").await.unwrap();
    assert_eq!(s.get_meta("a/b\0").await.unwrap().unwrap(), b"2");
    s.delete_meta("a/b\0").await.unwrap();
    s.delete_meta("a/b\0").await.unwrap();
    assert_eq!(s.get_meta("a/b\0").await.unwrap(), None);
    let missing = s.read_page(u64::MAX).await.unwrap_err();
    assert!(matches!(
        missing,
        StorageError::PageNotFound { page_id: u64::MAX }
    ));
    let page = vec![9; 300 * 1024];
    s.write_page(u64::MAX, &page).await.unwrap();
    assert!(s.page_exists(u64::MAX).await.unwrap() && !s.page_exists(0).await.unwrap());
    assert_eq!(s.read_page(u64::MAX).await.unwrap(), page);
    s.delete_page(u64::MAX).await.unwrap();
    assert!(!s.page_exists(u64::MAX).await.unwrap());
}

#[test]
fn a_node_is_a_struct_with_names_of_its_own() {
    assert!(Node::new(1, "T", &"text").is_err());
    assert!(Node::new(1, "T", &std::collections::BTreeMap::from([("_labels", 1)])).is_err());
    assert_eq!(key("a"), key("a"));
    assert!(key("a") != key("b") && i64::try_from(key("b")).is_ok());
}

#[tokio::test]
async fn the_real_disk_is_free_of_leftovers() {
    let dir = tempfile::tempdir().unwrap();
    filled(&Disk, dir.path().join("db")).await;
    let names: Vec<_> = Disk
        .read_dir(dir.path().join("db"))
        .await
        .unwrap()
        .collect();
    assert!(names.iter().all(|e| {
        let name = e.as_ref().unwrap().file_name().into_string().unwrap();
        name.starts_with("m-") || name.starts_with("p-")
    }));
}

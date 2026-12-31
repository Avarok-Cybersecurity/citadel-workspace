use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

/// Counts how often it is read; each reading is told apart by its memory figure.
struct Counted(Arc<AtomicUsize>);

impl ReadMachine for Counted {
    fn read(&mut self) -> Reading {
        let n = self.0.fetch_add(1, Ordering::SeqCst) as u64 + 1;
        Reading {
            cores_percent: vec![20.0, 60.0],
            memory_used_bytes: n,
            memory_total_bytes: 100,
            system: Some("Darwin".into()),
            system_version: Some("27.4".into()),
            agent_memory_bytes: Some(7),
            agent_core_percent: Some(50.0),
        }
    }
}

fn counted() -> (Arc<AtomicUsize>, Machine) {
    let reads = Arc::new(AtomicUsize::new(0));
    let machine = Machine::read_by(Some(Box::new(Counted(reads.clone()))));
    (reads, machine)
}

#[tokio::test]
async fn nothing_is_read_until_a_page_asks_and_windows_asking_together_share_one_reading() {
    let (reads, machine) = counted();
    assert_eq!(reads.load(Ordering::SeqCst), 0);
    let asked = futures::future::join_all((0..8).map(|_| machine.figures())).await;
    assert_eq!(reads.load(Ordering::SeqCst), 1);
    for answered in asked {
        assert_eq!(answered.unwrap().1.unwrap().memory_used_bytes, 1);
    }
}

#[tokio::test]
async fn cpu_use_is_said_from_the_second_reading_and_a_second_later() {
    let (reads, machine) = counted();
    let (agent, first) = machine.figures().await.unwrap();
    assert_eq!(first.unwrap().cpu, None);
    assert_eq!((agent.cpu_percent, agent.memory_bytes), (None, Some(7)));
    tokio::time::sleep(rules::SAMPLE_EVERY).await;
    let (agent, second) = machine.figures().await.unwrap();
    let second = second.unwrap();
    assert_eq!(reads.load(Ordering::SeqCst), 2);
    let cpu = second.cpu.expect("two readings give CPU use");
    assert_eq!((cpu.percent, cpu.per_core), (40.0, vec![20.0, 60.0]));
    assert_eq!(agent.cpu_percent, Some(25.0), "half of one of two cores");
    assert_eq!((second.system.as_str(), second.cores), ("macOS", 2));
}

#[tokio::test]
async fn an_agent_with_no_computer_to_read_answers_for_itself_alone() {
    let mut machine = Machine::read_by(None);
    machine.version = Some("1.2.3".into());
    let (agent, figures) = machine.figures().await.unwrap();
    assert_eq!(figures, None);
    assert_eq!(agent.version.as_deref(), Some("1.2.3"));
    assert_eq!((agent.memory_bytes, agent.cpu_percent), (None, None));
}

struct Panics;
impl ReadMachine for Panics {
    fn read(&mut self) -> Reading {
        panic!("the system call failed")
    }
}

#[tokio::test]
async fn a_reader_that_failed_is_an_answer_each_time_never_a_hang() {
    let machine = Machine::read_by(Some(Box::new(Panics)));
    for _ in 0..2 {
        let failed = machine.figures().await.unwrap_err();
        assert!(failed.starts_with(UNREADABLE), "{failed}");
    }
}

#[test]
fn a_reading_is_due_a_second_after_the_last_and_covers_now_while_a_page_looks() {
    let ms = |ms| Some(Duration::from_millis(ms));
    assert!(rules::is_due(None) && !rules::is_due(ms(999)) && rules::is_due(ms(1000)));
    assert!(!rules::covers_now(None), "the first covers nothing");
    assert!(rules::covers_now(ms(1000)) && !rules::covers_now(ms(10_001)));
}

#[test]
fn figures_stay_between_nothing_and_everything() {
    assert_eq!(rules::cpu_use(&[]), None);
    let cpu = rules::cpu_use(&[f32::NAN, 140.0, -3.0]).unwrap();
    assert_eq!(cpu.per_core, [0.0, 100.0, 0.0]);
    assert_eq!(rules::of_all_cores(400.0, 8), 50.0);
    assert_eq!(rules::of_all_cores(10.0, 0), 10.0);
    assert_eq!(rules::system_name(Some("Ubuntu")), "Ubuntu");
    assert_eq!(rules::system_name(Some(" ")), std::env::consts::OS);
}

#[cfg(not(target_arch = "wasm32"))]
fn spins_for(time: std::time::Duration) {
    let until = std::time::Instant::now() + time;
    while std::time::Instant::now() < until {
        std::hint::spin_loop();
    }
}

/// The real reader, on whatever computer runs this.
#[cfg(not(target_arch = "wasm32"))]
#[tokio::test]
async fn this_computer_is_read() {
    let machine = Machine::here();
    // Linux counts in hundredths of a second, and `sysinfo` takes a process still at none for one it
    // has not read before. An agent is past that when it has started; this test's process may not be.
    spins_for(std::time::Duration::from_millis(100));
    machine.figures().await.unwrap();
    spins_for(rules::SAMPLE_EVERY);
    let started = std::time::Instant::now();
    let (agent, figures) = machine.figures().await.unwrap();
    println!("one reading took {:?}", started.elapsed());
    let figures = figures.unwrap();
    println!("{figures:?} {agent:?}");
    let cpu = figures.cpu.unwrap();
    assert_eq!(cpu.per_core.len(), figures.cores as usize);
    assert!(figures.cores > 0 && figures.memory_total_bytes > 1 << 28);
    assert!(figures.memory_used_bytes > 0);
    assert!(agent.memory_bytes.unwrap() > 1 << 20);
    let used = agent.cpu_percent.unwrap() * figures.cores as f32;
    assert!(
        used > 20.0,
        "a second of spinning reads as {used} % of one core"
    );
}

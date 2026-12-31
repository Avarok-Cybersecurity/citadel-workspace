//! This computer's CPU and memory, for the About page (`MachineStats`).
//!
//! Read only when a page asks, off the runtime's threads, and at most once in
//! `rules::SAMPLE_EVERY` however many windows ask: they share the reading. Nothing is kept but the
//! last one, and nothing is sent anywhere but in the answer.

mod rules;
#[cfg(not(target_arch = "wasm32"))]
mod system;

use citadel_internal_service_types::{AgentFigures, CpuUse, MachineFigures};
use std::sync::Arc;
use tokio::sync::Mutex;
use web_time::Instant;

/// What one look at the computer gives, as the system says it. CPU figures are meaningless in a
/// reader's first: they cover the time since the one before.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Reading {
    pub cores_percent: Vec<f32>,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub system: Option<String>,
    pub system_version: Option<String>,
    pub agent_memory_bytes: Option<u64>,
    /// Of one core, so above 100 for a program busy on several.
    pub agent_core_percent: Option<f32>,
}

/// The computer. Blocking: `Machine` calls it off the runtime.
pub(crate) trait ReadMachine: Send + 'static {
    fn read(&mut self) -> Reading;
}

struct Sample {
    at: Instant,
    machine: MachineFigures,
    agent_memory_bytes: Option<u64>,
    agent_cpu_percent: Option<f32>,
}

struct Sampler {
    /// Lent to the blocking pool while it reads.
    reader: Option<Box<dyn ReadMachine>>,
    last: Option<Sample>,
}

pub(crate) struct Machine {
    started: Instant,
    pub(crate) version: Option<String>,
    /// Held through a reading, so windows that ask together wait for the one.
    sampler: Option<Arc<Mutex<Sampler>>>,
}

impl Machine {
    /// The computer this agent runs on; the page's own agent cannot read one.
    pub(crate) fn here() -> Self {
        #[cfg(not(target_arch = "wasm32"))]
        return Self::read_by(Some(Box::new(system::ThisComputer::default())));
        #[cfg(target_arch = "wasm32")]
        return Self::read_by(None);
    }

    fn read_by(reader: Option<Box<dyn ReadMachine>>) -> Self {
        let sampler = |reader| {
            Arc::new(Mutex::new(Sampler {
                reader: Some(reader),
                last: None,
            }))
        };
        Self {
            started: Instant::now(),
            version: None,
            sampler: reader.map(sampler),
        }
    }

    pub(crate) async fn figures(&self) -> Result<(AgentFigures, Option<MachineFigures>), String> {
        let mut agent = AgentFigures {
            version: self.version.clone(),
            uptime_s: self.started.elapsed().as_secs(),
            memory_bytes: None,
            cpu_percent: None,
        };
        let Some(sampler) = &self.sampler else {
            return Ok((agent, None));
        };
        let mut sampler = sampler.lock().await;
        let age = sampler.last.as_ref().map(|last| last.at.elapsed());
        if rules::is_due(age) {
            sampler.sample(rules::covers_now(age)).await?;
        }
        let last = sampler.last.as_ref().ok_or(UNREADABLE)?;
        agent.memory_bytes = last.agent_memory_bytes;
        agent.cpu_percent = last.agent_cpu_percent;
        Ok((agent, Some(last.machine.clone())))
    }
}

const UNREADABLE: &str = "This computer's figures could not be read";

impl Sampler {
    async fn sample(&mut self, has_cpu: bool) -> Result<(), String> {
        let mut reader = self.reader.take().ok_or(UNREADABLE)?;
        // The reader is lost only if it panicked; every later ask then says so.
        let (reader, reading) = crate::rt::spawn_blocking(move || {
            let reading = reader.read();
            (reader, reading)
        })
        .await
        .map_err(|err| format!("{UNREADABLE}: {err}"))?;
        self.reader = Some(reader);
        let cores = reading.cores_percent.len();
        self.last = Some(Sample {
            at: Instant::now(),
            agent_memory_bytes: reading.agent_memory_bytes,
            agent_cpu_percent: reading
                .agent_core_percent
                .filter(|_| has_cpu)
                .map(|percent| rules::of_all_cores(percent, cores)),
            machine: MachineFigures {
                cpu: has_cpu
                    .then(|| rules::cpu_use(&reading.cores_percent))
                    .flatten(),
                cores: cores as u32,
                memory_used_bytes: reading.memory_used_bytes.min(reading.memory_total_bytes),
                memory_total_bytes: reading.memory_total_bytes,
                system: rules::system_name(reading.system.as_deref()),
                system_version: reading.system_version,
                architecture: std::env::consts::ARCH.to_string(),
            },
        });
        Ok(())
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;

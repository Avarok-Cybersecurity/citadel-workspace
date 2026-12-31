//! The computer itself, read through `sysinfo`: the CPU counters, memory, and this process alone.
//! Never the process list, the host's name, its users, disks or network.

use super::{ReadMachine, Reading};
use sysinfo::{CpuExt, Pid, PidExt, ProcessExt, ProcessRefreshKind, System, SystemExt};

pub(super) struct ThisComputer {
    system: System,
    this_process: Pid,
}

impl Default for ThisComputer {
    fn default() -> Self {
        Self {
            // Reads nothing yet.
            system: System::new(),
            this_process: Pid::from_u32(std::process::id()),
        }
    }
}

impl ThisComputer {
    fn read_this_process(&mut self) {
        self.system
            .refresh_process_specifics(self.this_process, ProcessRefreshKind::new().with_cpu());
    }
}

impl ReadMachine for ThisComputer {
    fn read(&mut self) -> Reading {
        // The process before the cores: on Linux a process's share is of the time since the CPU
        // counters were last read, by either call.
        self.read_this_process();
        if self.system.cpus().is_empty() {
            // On macOS a process's first reading notes its memory, and only the second its time.
            self.read_this_process();
        }
        self.system.refresh_cpu();
        self.system.refresh_memory();
        let agent = self.system.process(self.this_process);
        Reading {
            cores_percent: self.system.cpus().iter().map(|c| c.cpu_usage()).collect(),
            memory_used_bytes: self.system.used_memory(),
            memory_total_bytes: self.system.total_memory(),
            system: self.system.name(),
            system_version: self.system.os_version(),
            agent_memory_bytes: agent.map(|p| p.memory()),
            agent_core_percent: agent.map(|p| p.cpu_usage()),
        }
    }
}

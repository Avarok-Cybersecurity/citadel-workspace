//! A call's datagrams over a line of a fixed rate, both ways at once, on a clock of its own.

use std::collections::VecDeque;
use std::net::SocketAddr;

use super::*;

/// What a datagram costs the line beyond what this node hands the socket: Ethernet, IP and UDP.
const HEADERS: usize = 42;
/// One way, without a queue.
const LATENCY: Duration = Duration::from_millis(20);
/// What the line holds before it drops.
const LINE_HOLDS: Duration = Duration::from_millis(200);
/// The same for a way back with a long queue.
const HOLDS_MUCH: Duration = Duration::from_millis(450);
/// Sealed datagrams, by what they carry.
const SOUND: usize = 280;
const PICTURE: usize = 1_120;
const SOUND_EVERY: Duration = Duration::from_millis(20);
const SECONDS: u32 = 30;
/// When a line that dies does, counted from the call's start.
const DIES_AT: Duration = Duration::from_secs(4);
/// Bits a second of picture there have to be at least.
const SOME_PICTURE: usize = 75_000;
/// How late 95 of 100 sounds may be.
const LATE: Duration = Duration::from_millis(200);

struct Line {
    bits_per_second: u64,
    holds: Duration,
    free_at: Instant,
}

impl Line {
    /// When a datagram given to it now is at the other end; `None` when it is dropped.
    fn take(&mut self, now: Instant, len: usize) -> Option<Instant> {
        if self.free_at.saturating_duration_since(now) > self.holds {
            return None;
        }
        let bits = (len + HEADERS) as f64 * 8.0;
        let takes = Duration::from_secs_f64(bits / self.bits_per_second as f64);
        self.free_at = self.free_at.max(now) + takes;
        Some(self.free_at + LATENCY)
    }
}

/// Two connected ends, the lines between them, and what end 1 heard of end 0.
struct Call {
    ends: [Connection; 2],
    addrs: [SocketAddr; 2],
    lines: [Line; 2],
    dies: bool,
    on_the_way: VecDeque<(Instant, usize, Vec<u8>)>,
    wakes: [Instant; 2],
    /// When each end's channel opened.
    open: [Option<Instant>; 2],
    said: u32,
    heard: Vec<(u32, Duration)>,
    /// Bytes of picture that came to end 1.
    seen: usize,
}

impl Call {
    fn new(bits_per_second: u64, back_holds: Duration, dies: bool, now: Instant) -> Self {
        let addrs = ["10.0.0.1:1000", "10.0.0.2:2000"].map(|a| a.parse::<SocketAddr>().unwrap());
        let host = |addr| Candidate::host(addr, "udp").unwrap();
        let mut ends = addrs.map(|addr| Connection::new(vec![host(addr)], now));
        let (offer, pending) = ends[0].offer(true).unwrap();
        let answer = ends[1].accept_offer(&offer, true).unwrap();
        ends[0].accept_answer(pending, &answer).unwrap();
        ends[0].add_remote(&[host(addrs[1])]);
        ends[1].add_remote(&[host(addrs[0])]);
        let line = |holds| Line {
            bits_per_second,
            holds,
            free_at: now,
        };
        Self {
            ends,
            addrs,
            lines: [line(LINE_HOLDS), line(back_holds)],
            dies,
            on_the_way: VecDeque::new(),
            wakes: [now; 2],
            open: [None; 2],
            said: 0,
            heard: Vec::new(),
            seen: 0,
        }
    }

    /// Everything `end` does now: picture without end, as fast as `end` may, and end 0 also sound.
    fn turn(&mut self, end: usize, now: Instant) {
        loop {
            match self.ends[end].poll().unwrap() {
                Step::Send(_) if self.dies && self.talked(now) > DIES_AT => {}
                Step::Send(sent) => {
                    if let Some(at) = self.lines[end].take(now, sent.contents.len()) {
                        let bytes = sent.contents.to_vec();
                        self.on_the_way.push_back((at, 1 - end, bytes));
                    }
                }
                Step::Opened(RtcChannelKind::Unreliable) => self.open[end] = Some(now),
                Step::Message(_, bytes) if end == 1 && bytes.len() == SOUND => {
                    let number = u32::from_be_bytes(bytes[..4].try_into().unwrap());
                    let said = self.open[0].unwrap() + SOUND_EVERY * number;
                    self.heard.push((number, now - said));
                }
                Step::Message(_, bytes) if end == 1 => self.seen += bytes.len(),
                Step::Opened(_) | Step::Message(..) => {}
                Step::Closed(_) | Step::Ended => panic!("end {end} ended"),
                Step::Wait(until) => {
                    self.wakes[end] = until;
                    if self.open[end].is_none() || !self.speak(end, now) {
                        return;
                    }
                }
            }
        }
    }

    /// Whether there was something to send, and it was given to the connection.
    fn speak(&mut self, end: usize, now: Instant) -> bool {
        let due = end == 0 && self.sound_due() <= now;
        let connection = &mut self.ends[end];
        if due && connection.takes_paced(now) {
            let mut sound = self.said.to_be_bytes().to_vec();
            sound.resize(SOUND, 0);
            self.said += 1;
            connection.send_datagram(now, &sound).unwrap();
            return true;
        }
        // End 1 is a browser: nothing but its congestion control holds its picture back.
        let takes = match end {
            0 => connection.takes_datagrams(now),
            _ => connection.takes_paced(now),
        };
        if takes {
            connection.send_datagram(now, &[0; PICTURE]).unwrap();
        }
        takes
    }

    fn talked(&self, now: Instant) -> Duration {
        self.open[0].map_or(Duration::ZERO, |open| now - open)
    }

    fn sound_due(&self) -> Instant {
        self.open[0].unwrap() + SOUND_EVERY * self.said
    }

    fn run(mut self, mut now: Instant) -> Self {
        loop {
            self.turn(0, now);
            self.turn(1, now);
            let mut next = self.wakes[0].min(self.wakes[1]);
            if let Some(open) = self.open[0] {
                if now - open > Duration::from_secs(SECONDS.into()) {
                    return self;
                }
                next = next.min(self.sound_due().max(now + Duration::from_millis(1)));
            }
            self.on_the_way
                .make_contiguous()
                .sort_by_key(|(at, ..)| *at);
            if let Some((at, ..)) = self.on_the_way.front() {
                next = next.min(*at);
            }
            now = next.max(now);
            while self.on_the_way.front().is_some_and(|(at, ..)| *at <= now) {
                let (_, to, bytes) = self.on_the_way.pop_front().unwrap();
                let arrived = Arrived {
                    from: self.addrs[1 - to],
                    to: self.addrs[to],
                    bytes,
                };
                self.ends[to].receive(now, arrived);
            }
            for end in [0, 1] {
                if self.wakes[end] <= now {
                    self.ends[end].tick(now).unwrap();
                }
            }
        }
    }
}

#[test]
fn sound_does_not_wait_and_a_picture_gets_through_however_full_the_line_back_is() {
    for (kbit, back) in [
        (600, LINE_HOLDS),
        (1_000, LINE_HOLDS),
        (600, HOLDS_MUCH),
        (1_000, HOLDS_MUCH),
    ] {
        let now = Instant::now();
        let call = Call::new(kbit * 1_000, back, false, now).run(now);
        // Sound still on its way at the end is not lost.
        let sent = call.said - 30;
        let heard = call.heard.iter().filter(|(number, _)| *number < sent);
        let heard = heard.count() as u32;
        // The deep queue costs a few of them.
        let share = if back == LINE_HOLDS { 1_000 } else { 995 };
        assert!(
            heard * 1_000 >= sent * share,
            "{heard} of {sent} at {kbit} kbit/s"
        );
        let late = call.heard.iter().filter(|(_, late)| *late > LATE).count();
        let some = call.heard.len() / 20;
        assert!(late <= some, "{late} of {sent} late at {kbit} kbit/s");
        let picture = call.seen * 8 / SECONDS as usize;
        println!("{kbit} kbit/s: {picture} bit/s of picture, {late} of {sent} late");
        assert!(picture >= SOME_PICTURE, "{picture} at {kbit} kbit/s");
    }
}

#[test]
fn a_line_that_died_collects_little_sound() {
    let now = Instant::now();
    let call = Call::new(1_000_000, LINE_HOLDS, true, now).run(now);
    let after = call.said - (DIES_AT.as_millis() / SOUND_EVERY.as_millis()) as u32;
    let a_second = 1_000 / SOUND_EVERY.as_millis() as u32;
    assert!(
        after <= a_second + 5,
        "{after} sounds were taken for nobody"
    );
}

//! What one measurement of a WebTransport edge says: pure, from the samples the prober took.

/// The edge loses this share of datagrams or more: not a path to move a session onto, whatever
/// its round trip (fly.io's UDP lost 90-97% of large datagrams; plan R6 history).
pub const UNUSABLE_LOSS_PCT: f32 = 50.0;

/// What the prober saw.
#[derive(Debug, Clone, PartialEq)]
pub struct ProbeSamples {
    /// From the first packet to the session's CONNECT answered: QUIC, TLS and HTTP/3.
    pub dial_ms: f64,
    /// Round trips of bytes echoed on the session's stream.
    pub echo_rtts_ms: Vec<f64>,
    /// Datagrams sent, and how many came back in time. Zero sent: the edge took none.
    pub datagrams_sent: u32,
    pub datagrams_echoed: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeStage {
    /// The session did not open: UDP blocked, the name, the certificate, or a refusal.
    Dial,
    /// It opened, but the echo did not come back (or came back too lossy).
    Echo,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeFailure {
    pub stage: ProbeStage,
    pub reason: String,
}

pub type ProbeOutcome = Result<ProbeSamples, ProbeFailure>;

/// The figures the view shows for a working edge.
#[derive(Debug, Clone, PartialEq)]
pub struct Measured {
    pub dial_ms: f64,
    pub rtt_ms: f64,
    /// `None` when no datagram could be sent: the loss is unknown, not zero.
    pub loss_pct: Option<f32>,
    /// Echoes the round trip is the median of.
    pub samples: u32,
}

/// The outcome's figures, or why the edge is not a usable path.
pub fn judge(outcome: &ProbeOutcome) -> Result<Measured, ProbeFailure> {
    let samples = outcome.as_ref().map_err(Clone::clone)?;
    let echo = |reason: String| ProbeFailure {
        stage: ProbeStage::Echo,
        reason,
    };
    let rtt_ms = median(&samples.echo_rtts_ms)
        .ok_or_else(|| echo("the edge opened but echoed nothing".into()))?;
    let loss_pct = (samples.datagrams_sent > 0).then(|| {
        let lost = samples
            .datagrams_sent
            .saturating_sub(samples.datagrams_echoed);
        lost as f32 * 100.0 / samples.datagrams_sent as f32
    });
    if let Some(loss) = loss_pct.filter(|l| *l >= UNUSABLE_LOSS_PCT) {
        return Err(echo(format!("the edge lost {loss:.0}% of datagrams")));
    }
    Ok(Measured {
        dial_ms: samples.dial_ms,
        rtt_ms,
        loss_pct,
        samples: u32::try_from(samples.echo_rtts_ms.len()).unwrap_or(u32::MAX),
    })
}

fn median(values: &[f64]) -> Option<f64> {
    let mut sorted: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if sorted.is_empty() {
        return None;
    }
    sorted.sort_by(f64::total_cmp);
    let mid = sorted.len() / 2;
    Some(if sorted.len().is_multiple_of(2) {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    } else {
        sorted[mid]
    })
}

//! What each node does once it holds its two links. A leads: it watches the call's path, asks B
//! to stop when the judge says so, and proves the call still carries traffic afterwards. C
//! answers on the call. B stops volunteering when A asks.

use crate::judge::{Bounds, Judge, Mode, Next};
use crate::node::settings;
use crate::{env_secs, username, Role};
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use futures::StreamExt;
use std::collections::HashMap;
use std::time::Duration;

type R = StackedRatchet;
type Peers = HashMap<String, PeerConnectSuccess<R>>;

/// Lab bound for one message on a live link.
const ANSWER_WITHIN: Duration = Duration::from_secs(30);
/// Lab bound for the whole run of a node that only answers.
const FOLLOW_WITHIN: Duration = Duration::from_secs(900);

fn err(e: impl std::fmt::Display) -> NetworkError {
    NetworkError::msg(e.to_string())
}

fn take(peers: &mut Peers, name: &str) -> Result<PeerConnectSuccess<R>, NetworkError> {
    peers
        .remove(&username(name))
        .ok_or_else(|| err(format!("no link with {name}")))
}

async fn next_word(
    rx: &mut PeerChannelRecvHalf<R>,
    within: Duration,
) -> Result<String, NetworkError> {
    let msg = tokio::time::timeout(within, rx.next())
        .await
        .map_err(|_| err("no answer in time"))?;
    let msg = msg.ok_or_else(|| err("the link closed"))?;
    Ok(String::from_utf8_lossy(msg.as_ref()).into_owned())
}

async fn say(tx: &mut PeerChannelSendHalf<R>, word: &str) -> Result<(), NetworkError> {
    tx.send(word.as_bytes().to_vec()).await
}

pub async fn play(
    role: Role,
    mode: Mode,
    cid: u64,
    remote: &ClientServerRemote<R>,
    mut peers: Peers,
) -> Result<(), NetworkError> {
    match role {
        Role::End { lead: true } => {
            lead(mode, take(&mut peers, "c")?, take(&mut peers, "b")?).await
        }
        Role::End { lead: false } => answer(take(&mut peers, "a")?, peers).await,
        Role::Volunteer => volunteer(cid, remote, take(&mut peers, "a")?, peers).await,
        Role::Server => Err(err("a server plays no scenario")),
    }
}

async fn lead(
    mode: Mode,
    mut call: PeerConnectSuccess<R>,
    mut b: PeerConnectSuccess<R>,
) -> Result<(), NetworkError> {
    let bounds = Bounds {
        reach: env_secs("LAB_REACH_SECS"),
        hold: env_secs("LAB_HOLD_SECS"),
        fallback: env_secs("LAB_FALLBACK_SECS"),
    };
    let b_path = b.channel.p2p_path_cell();
    let _udp = (call.udp_channel_rx.take(), b.udp_channel_rx.take());
    // A call holds its route, as the app's calls do: a TURN route that carries no message is
    // otherwise released as idle after TURN_IDLE_RELEASE, which is not what is being judged.
    let _call = call.channel.path_control().hold();
    let mut statuses = call.channel.p2p_path_cell().subscribe();
    let (mut call_tx, mut call_rx) = call.channel.split();
    let (mut b_tx, mut b_rx) = b.channel.split();
    let mut judge = Judge::new(mode, bounds);
    let started = tokio::time::Instant::now();
    let mut asked = false;
    let mut next = judge.see(started.elapsed(), *statuses.borrow_and_update());
    let verdict = loop {
        match next {
            Next::Pass(why) => break Ok(why),
            Next::Fail(why) => break Err(err(why)),
            Next::AskVolunteerToStop if !asked => {
                asked = true;
                // Timed from the ask, so the fallback bound covers the stop's round trip too.
                let asked_at = started.elapsed();
                println!("[nat-lab] asking b to stop at {asked_at:?}");
                say(&mut b_tx, "stop").await?;
                let reply = next_word(&mut b_rx, ANSWER_WITHIN).await?;
                if reply != "stopped" {
                    break Err(err(format!("b answered {reply:?} to stop")));
                }
                judge.volunteer_stopped(asked_at);
            }
            Next::AskVolunteerToStop | Next::Wait => {}
        }
        next = match tokio::time::timeout(Duration::from_secs(1), statuses.changed()).await {
            Ok(Ok(())) => {
                let status = *statuses.borrow_and_update();
                let at = started.elapsed();
                println!(
                    "[nat-lab] a->c {status:?} (a->b {:?}) at {at:?}",
                    b_path.get()
                );
                judge.see(started.elapsed(), status)
            }
            Ok(Err(_)) => Next::Fail("the call's path cell is gone".into()),
            Err(_) => judge.tick(started.elapsed()),
        };
    };
    let why = verdict?;
    println!("[nat-lab] judged: {why} (a->b {:?})", b_path.get());
    say(&mut call_tx, "ping").await?;
    let pong = next_word(&mut call_rx, ANSWER_WITHIN).await?;
    if pong != "pong" {
        return Err(err(format!("c answered {pong:?} to ping")));
    }
    println!("[nat-lab] the call still carries messages");
    farewell(&mut call_tx, &mut call_rx, "c").await?;
    farewell(&mut b_tx, &mut b_rx, "b").await
}

/// Tells a node the lab is over and waits for its goodbye, so A's shutdown cannot end the link
/// under a word still in flight (the node would read a closed link and fail a passing lab).
async fn farewell(
    tx: &mut PeerChannelSendHalf<R>,
    rx: &mut PeerChannelRecvHalf<R>,
    who: &str,
) -> Result<(), NetworkError> {
    say(tx, "done").await?;
    match next_word(rx, ANSWER_WITHIN).await?.as_str() {
        "bye" => Ok(()),
        other => Err(err(format!("{who} answered {other:?} to done"))),
    }
}

/// A follower's answer to A's "done": "bye", then it stays up until A's shutdown closes the link.
/// Compose stops every node as soon as any exits, so a follower that left first would end the lab
/// under A's farewell to the other follower.
async fn goodbye(
    tx: &mut PeerChannelSendHalf<R>,
    rx: &mut PeerChannelRecvHalf<R>,
) -> Result<(), NetworkError> {
    say(tx, "bye").await?;
    match tokio::time::timeout(ANSWER_WITHIN, rx.next()).await {
        Ok(None) => Ok(()),
        Ok(Some(_)) => Err(err("a spoke after done")),
        Err(_) => Err(err("a did not end the lab after done")),
    }
}

/// C: answers pings on the call until A is done. The link with B stays up meanwhile.
async fn answer(mut call: PeerConnectSuccess<R>, others: Peers) -> Result<(), NetworkError> {
    let _keep = (
        others,
        call.udp_channel_rx.take(),
        call.channel.path_control().hold(),
    );
    let (mut tx, mut rx) = call.channel.split();
    loop {
        match next_word(&mut rx, FOLLOW_WITHIN).await?.as_str() {
            "ping" => say(&mut tx, "pong").await?,
            "done" => return goodbye(&mut tx, &mut rx).await,
            other => return Err(err(format!("a sent {other:?}"))),
        }
    }
}

/// B: stops volunteering when A asks, then waits for A to finish. The link with C stays up.
async fn volunteer(
    cid: u64,
    remote: &ClientServerRemote<R>,
    mut a: PeerConnectSuccess<R>,
    others: Peers,
) -> Result<(), NetworkError> {
    let _keep = (others, a.udp_channel_rx.take());
    let (mut tx, mut rx) = a.channel.split();
    loop {
        match next_word(&mut rx, FOLLOW_WITHIN).await?.as_str() {
            "stop" => {
                remote
                    .set_volunteer_relay(cid, settings(false)?, None)
                    .await?;
                println!("[nat-lab] b stopped volunteering");
                say(&mut tx, "stopped").await?;
            }
            "done" => return goodbye(&mut tx, &mut rx).await,
            other => return Err(err(format!("a sent {other:?}"))),
        }
    }
}

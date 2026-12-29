//! The helper's calls, in the order they were asked for: a stop asked for after a plan undoes
//! that plan, whatever the runtime's threads do.

use citadel_sdk::vpn::citadel_vpn::Plan;
use parking_lot::Mutex;
use std::net::IpAddr;
use std::sync::Arc;
use tokio::sync::mpsc;

use super::super::core::Event;
use super::super::ports::{CitadelEnds, Helper, HelperFailure, InPlace, Surroundings};
use super::{Due, HelperNote, Note, Shell, Stamped};

#[derive(Debug)]
pub(super) enum Call {
    Apply(Plan, Vec<IpAddr>),
    Hold,
    Alive,
    EndHeard,
    /// The tunnel was turned on, at this time.
    TurnedOn(u64),
    /// Its rules put in force, then the block, the device let go.
    Block(Plan, Vec<IpAddr>),
    Stop,
}

/// Makes each call of `helper` once the one before it was answered, and sends its answer. Ends
/// when nobody calls any more.
pub(super) fn answered<H: Helper, S: Send + 'static, K: Send + 'static>(
    helper: Arc<Mutex<H>>,
    notes: mpsc::UnboundedSender<Stamped<S, K>>,
) -> mpsc::UnboundedSender<(u64, Call)> {
    let (calls, mut asked) = mpsc::unbounded_channel::<(u64, Call)>();
    crate::rt::spawn(async move {
        while let Some((generation, call)) = asked.recv().await {
            let helper = helper.clone();
            let made = crate::rt::spawn_blocking(move || make(&mut *helper.lock(), call)).await;
            match made {
                Ok(None) => {}
                Ok(Some(note)) => {
                    let _gone = notes.send((generation, note));
                }
                Err(why) => {
                    log::error!(target: "citadel", "[VPN] a call to the helper did not finish: {why}")
                }
            }
        }
    });
    calls
}

/// The answer to `call`, where the tunnel's decisions need one.
fn make<H: Helper, S, K>(helper: &mut H, call: Call) -> Option<Note<S, K>> {
    Some(match call {
        Call::Apply(plan, carriers) => Note::Applied(helper.apply(&plan, carriers)),
        Call::Hold => Note::Standing(HelperNote::Held(helper.hold())),
        Call::Alive => match helper.alive() {
            // No connection to say it on: its end is news of its own.
            Err(HelperFailure::NotReached(_)) => return None,
            heard => Note::Standing(HelperNote::Heard(heard)),
        },
        Call::EndHeard => {
            if let Err(why) = helper.end_heard() {
                log::warn!(target: "citadel", "[VPN] the helper will tell of the last end again: {why:?}");
            }
            return None;
        }
        Call::TurnedOn(at_ms) => {
            helper.turned_on(at_ms);
            return None;
        }
        Call::Block(plan, carriers) => {
            let there = helper.apply(&plan, carriers);
            Note::Standing(HelperNote::Held(match there {
                Ok(_) | Err(HelperFailure::NoDevice(_)) => helper.hold(),
                Err(why) => Err(why),
            }))
        }
        Call::Stop => Note::Standing(HelperNote::PutBack(helper.stop())),
    })
}

impl<H: Helper, E: CitadelEnds, S: Surroundings> Shell<H, E, S> {
    pub(super) fn take_standing(&self, standing: HelperNote) -> Event {
        match standing {
            HelperNote::Held(Ok(there)) => Event::Held {
                blocks: there == InPlace::Rules,
            },
            HelperNote::Heard(Ok(there)) => Event::Heard {
                in_force: there == InPlace::Rules,
            },
            HelperNote::Held(Err(why)) | HelperNote::Heard(Err(why)) => {
                log::warn!(target: "citadel", "[VPN] the helper did not answer: {why:?}");
                Event::HelperGone {
                    now_ms: self.around.now_ms(),
                }
            }
            HelperNote::PutBack(Ok(())) => Event::PutBack,
            HelperNote::PutBack(Err(why)) => {
                log::warn!(target: "citadel", "[VPN] the helper did not put everything back: {why:?}");
                Event::NotPutBack
            }
            HelperNote::Due(Due::Stop) => Event::StopDue,
            HelperNote::Due(Due::Hold) => Event::HoldDue,
        }
    }
}

//! What a connection is for, as it reaches the program's own way out.

use super::*;

/// Its owner decides by what it is for, and nobody's word is no word.
#[test]
fn a_socket_says_what_it_is_for() {
    let (told, door) = told();
    told.through.store(true, SeqCst);
    let what = Some(Use::Peer {
        session_cid: 1,
        peer_cid: 2,
    });
    let make = || door.make(false, || std::net::UdpSocket::bind("127.0.0.1:0"));
    let _socket = crate::egress_use::made_for(what, make).unwrap();
    let said = told.made.lock()[0].1;
    assert_eq!((said.what, said.side), (what, Side::Through));
}

#[tokio::test]
async fn a_name_for_a_connection_through_the_tunnel_means_what_the_tunnel_says() {
    let (told, door) = told();
    let look = |answer| door.look_up("peer:443".into(), answer);
    let _outside = look(says(&["192.0.2.1:443"])).await.unwrap();
    told.on.store(true, SeqCst);
    told.through.store(true, SeqCst);
    let inside = look(says(&["10.0.0.1:443"])).await.unwrap();
    assert_eq!(inside, [at("10.0.0.1:443")]);
    let nobody = door.look_up("peer:443".into(), fails()).await.unwrap();
    assert_eq!(nobody, [at("192.0.2.1:443")]);
}

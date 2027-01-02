//! A loopback UDP port for a server under test, held by its socket from the moment its number is
//! known. A port that is bound, read and let go is nobody's until the server binds it, and the
//! system may give it to another test in between: the server then fails to start with "Address
//! already in use".

use std::net::{SocketAddr, UdpSocket};

/// A bound UDP socket and its address. Give the socket to the server that is to answer there
/// (`WebTransportSocket::Bound`), or keep it where nothing is to answer.
pub fn loopback_udp() -> (UdpSocket, SocketAddr) {
    let socket = UdpSocket::bind("127.0.0.1:0").expect("a loopback UDP port");
    let addr = socket.local_addr().expect("its address");
    (socket, addr)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_held_udp_port_is_nobody_elses() {
        let (_held, addr) = loopback_udp();
        let taken = UdpSocket::bind(addr).expect_err("the port is held");
        assert_eq!(taken.kind(), std::io::ErrorKind::AddrInUse);
    }
}

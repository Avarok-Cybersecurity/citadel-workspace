//! Frames over a Unix stream socket, with a descriptor riding along when there is one (the
//! device, 06 §6.1). Both ends use these, so the two halves cannot disagree about framing.

use std::io::{self, IoSlice, IoSliceMut};
use std::os::fd::{AsFd, AsRawFd, BorrowedFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::net::UnixStream;

use nix::fcntl::{fcntl, FcntlArg, FdFlag};
use nix::sys::socket::{recvmsg, sendmsg, ControlMessage, ControlMessageOwned, MsgFlags};

use crate::wire::{body_len, FrameError, PREFIX};

fn nix_io(e: nix::Error) -> io::Error {
    io::Error::from(e)
}

fn frame_io(e: FrameError) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, format!("{e:?}"))
}

/// Writes one encoded frame, with `fd` attached to its first byte.
pub fn write_frame(sock: &UnixStream, frame: &[u8], fd: Option<BorrowedFd<'_>>) -> io::Result<()> {
    let raw: Vec<RawFd> = fd.iter().map(|f| f.as_raw_fd()).collect();
    let mut sent = 0;
    while sent < frame.len() {
        let rights = [ControlMessage::ScmRights(&raw)];
        let cmsgs: &[ControlMessage] = if sent == 0 && !raw.is_empty() {
            &rights
        } else {
            &[]
        };
        let iov = [IoSlice::new(&frame[sent..])];
        let n = sendmsg::<()>(sock.as_raw_fd(), &iov, cmsgs, MsgFlags::empty(), None)
            .map_err(nix_io)?;
        if n == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        sent += n;
    }
    Ok(())
}

fn recv_flags() -> MsgFlags {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    return MsgFlags::MSG_CMSG_CLOEXEC;
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    return MsgFlags::empty();
}

/// Fills `buf`, collecting every descriptor that arrives on the way.
fn read_exact(sock: &UnixStream, buf: &mut [u8], fds: &mut Vec<OwnedFd>) -> io::Result<()> {
    let mut got = 0;
    while got < buf.len() {
        let mut space = nix::cmsg_space!([RawFd; 1]);
        let mut iov = [IoSliceMut::new(&mut buf[got..])];
        let msg = recvmsg::<()>(sock.as_raw_fd(), &mut iov, Some(&mut space), recv_flags())
            .map_err(nix_io)?;
        for cmsg in msg.cmsgs().map_err(nix_io)? {
            if let ControlMessageOwned::ScmRights(raw) = cmsg {
                for fd in raw.into_iter().map(adopt) {
                    keep_from_children(&fd)?;
                    fds.push(fd);
                }
            }
        }
        if msg.flags.contains(MsgFlags::MSG_CTRUNC) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "more descriptors than one frame may carry",
            ));
        }
        if msg.bytes == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        got += msg.bytes;
    }
    Ok(())
}

/// macOS has no receive flag for this, so it is set at once. Linux set it already.
fn keep_from_children(fd: &OwnedFd) -> io::Result<()> {
    fcntl(fd, FcntlArg::F_SETFD(FdFlag::FD_CLOEXEC))
        .map(drop)
        .map_err(nix_io)
}

#[allow(unsafe_code)]
fn adopt(raw: RawFd) -> OwnedFd {
    // SAFETY: the kernel just installed `raw` in this process for this message (SCM_RIGHTS);
    // nothing else knows the number, so this is its only owner.
    unsafe { OwnedFd::from_raw_fd(raw) }
}

/// Reads one frame's body and the descriptors that came with it.
pub fn read_frame(sock: &UnixStream) -> io::Result<(Vec<u8>, Vec<OwnedFd>)> {
    let mut fds = Vec::new();
    let mut prefix = [0u8; PREFIX];
    read_exact(sock, &mut prefix, &mut fds)?;
    let mut body = vec![0u8; body_len(prefix).map_err(frame_io)?];
    read_exact(sock, &mut body, &mut fds)?;
    Ok((body, fds))
}

/// A borrowed descriptor of anything that has one.
pub fn borrow<T: AsFd>(t: &T) -> BorrowedFd<'_> {
    t.as_fd()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::{decode, encode, Notice, Response};
    use std::io::{Read, Seek, Write};

    #[test]
    fn a_frame_and_its_descriptor_arrive_together() {
        let (a, b) = UnixStream::pair().unwrap();
        let mut file = std::fs::File::from(tempfile_fd());
        file.write_all(b"device").unwrap();
        let frame = encode(&Response::Applied {
            device: "citvpn0".into(),
        });
        write_frame(&a, &frame, Some(borrow(&file))).unwrap();
        write_frame(
            &a,
            &encode(&Response::Notice(Notice::DefaultRouteChanged)),
            None,
        )
        .unwrap();

        let (body, fds) = read_frame(&b).unwrap();
        assert_eq!(
            decode::<Response>(&body).unwrap(),
            Response::Applied {
                device: "citvpn0".into()
            }
        );
        assert_eq!(fds.len(), 1);
        assert_eq!(
            fcntl(&fds[0], FcntlArg::F_GETFD).unwrap(),
            FdFlag::FD_CLOEXEC.bits(),
            "no program this process starts gets it"
        );
        let mut same = std::fs::File::from(fds.into_iter().next().unwrap());
        let mut text = String::new();
        same.rewind().unwrap();
        same.read_to_string(&mut text).unwrap();
        assert_eq!(text, "device", "the descriptor is the same open file");

        let (body, fds) = read_frame(&b).unwrap();
        assert!(fds.is_empty());
        assert_eq!(
            decode::<Response>(&body).unwrap(),
            Response::Notice(Notice::DefaultRouteChanged)
        );
    }

    #[test]
    fn a_hostile_length_is_refused_before_reading_the_body() {
        let (mut a, b) = UnixStream::pair().unwrap();
        a.write_all(&u32::MAX.to_be_bytes()).unwrap();
        let err = read_frame(&b).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        drop(a);
        let (_c, d) = UnixStream::pair().unwrap();
        drop(_c);
        assert_eq!(
            read_frame(&d).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
    }

    fn tempfile_fd() -> OwnedFd {
        let dir = std::env::temp_dir().join(format!("fdpass-{}", std::process::id()));
        let file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(true)
            .open(&dir)
            .unwrap();
        std::fs::remove_file(&dir).unwrap();
        OwnedFd::from(file)
    }
}

use super::*;
use citadel_io::tokio;
use citadel_io::tokio::io::AsyncWriteExt;

#[test]
fn a_length_in_bounds_is_read() {
    assert_eq!(declared_len(5u32.to_be_bytes()), Ok(5));
    assert_eq!(
        declared_len((MAX_FRAME_BYTES as u32).to_be_bytes()),
        Ok(MAX_FRAME_BYTES)
    );
}

#[test]
fn a_zero_length_is_refused() {
    assert_eq!(declared_len([0; 4]), Err(FrameError::Empty));
    assert_eq!(header_for(0), Err(FrameError::Empty));
}

#[test]
fn a_length_over_the_bound_is_refused_before_allocating() {
    let over = MAX_FRAME_BYTES + 1;
    assert_eq!(
        declared_len((over as u32).to_be_bytes()),
        Err(FrameError::TooLarge(over))
    );
    assert_eq!(
        declared_len(u32::MAX.to_be_bytes()),
        Err(FrameError::TooLarge(u32::MAX as usize))
    );
    assert_eq!(header_for(over), Err(FrameError::TooLarge(over)));
}

#[tokio::test]
async fn frames_round_trip_with_their_boundaries() {
    let (mut a, mut b) = tokio::io::duplex(1024);
    write_frame(&mut a, b"{\"one\":1}").await.unwrap();
    write_frame(&mut a, b"two").await.unwrap();
    drop(a);
    assert_eq!(
        read_frame(&mut b).await.unwrap().as_deref(),
        Some(&b"{\"one\":1}"[..])
    );
    assert_eq!(
        read_frame(&mut b).await.unwrap().as_deref(),
        Some(&b"two"[..])
    );
    assert_eq!(read_frame(&mut b).await.unwrap(), None);
}

#[tokio::test]
async fn a_stream_cut_inside_a_frame_is_an_error_not_an_end() {
    let (mut a, mut b) = tokio::io::duplex(1024);
    a.write_all(&10u32.to_be_bytes()).await.unwrap();
    a.write_all(b"short").await.unwrap();
    drop(a);
    assert_eq!(
        read_frame(&mut b).await.unwrap_err().kind(),
        io::ErrorKind::UnexpectedEof
    );

    let (mut a, mut b) = tokio::io::duplex(1024);
    a.write_all(&[0, 0]).await.unwrap();
    drop(a);
    assert_eq!(
        read_frame(&mut b).await.unwrap_err().kind(),
        io::ErrorKind::UnexpectedEof
    );
}

#[tokio::test]
async fn an_oversized_declaration_fails_the_read() {
    let (mut a, mut b) = tokio::io::duplex(1024);
    a.write_all(&u32::MAX.to_be_bytes()).await.unwrap();
    assert_eq!(
        read_frame(&mut b).await.unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
}
